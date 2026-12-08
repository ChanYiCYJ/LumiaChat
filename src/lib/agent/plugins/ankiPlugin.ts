/**
 * Anki 式复习插件
 * ------------------------------------------------------------------
 * 到期队列、建卡，以及学习会话的编排工具：
 *   - 数据与调度仍然只由 srs.ts 负责（评分映射、间隔计算都在那里）
 *   - anki_start_session / anki_review_action 只操作用户可见的学习会话
 *   - Agent 不自行计算复习时间，普通聊天也不会自动评分
 */
import type { AgentPlugin, ToolContext } from "./types";
import { fail, ok } from "./shared";
import {
  cardsForNode,
  dueCards,
  addCards,
  srsStats,
} from "../../srs";
import { resolveNode, resolveSubject, updateNode } from "../../study";
import {
  currentLearningCard,
  endLearning,
  FEEDBACK_TEXT,
  learningBrief,
  pauseLearning,
  rateCurrent,
  revealAnswer,
  skipCurrent,
  startLearning,
} from "../../learning/session";

function requireSubject(key: string) {
  const s = resolveSubject(key);
  if (!s) fail(`没有找到科目：${key || "(空)"}`);
  return s as NonNullable<typeof s>;
}

const plugin: AgentPlugin = {
  id: "anki",
  name: "间隔重复复习",
  priority: 38,

  ui: {
    anki_due: { type: "复习" },
    anki_add_cards: { type: "复习" },
    anki_start_session: { type: "复习" },
    anki_review_action: { type: "复习" },
  },

  promptLines: () =>
    `- 【复习】用户问「今天要复习什么」：anki_due。到期卡片会直接在对话里显示，用户点评分即可完成复习。
- 普通练习优先 study_practice（会自动出题建卡）；只有用户明确要求补卡/整理记忆卡时才用 anki_add_cards：front 是具体问题（≤60 字），back 是可判断的答案（≤80 字），一次最多 10 张。
- 【背诵】用户说「陪我背这组 / 开始背诵」：先 anki_due 了解数量，再 anki_start_session（可带 subject/node），界面会进入专注背诵并弹出卡片。之后用户说「显示答案」→ anki_review_action(action=reveal)；说「忘了/模糊/认识/记住了/熟练」→ again/hard/good/easy；「下一张」→ next；「先不背了」→ pause；「结束」→ end。
- 只有在学习会话进行中、且用户明确表达评价时才能评分；解释单词、举例句时绝对不要调用评分，也不要自行计算复习时间。
- 不要凭空说“已经复习 / 已经记住”：真实评分只发生在 anki_review_action 或卡片按钮里，工具结果会返回当前进度。
`,

  tools: (ctx: ToolContext) => {
    // 背诵会话严格绑定触发它的聊天会话：后台任务写回原会话，不污染当前页面
    const conversationId = ctx?.sessionId;
    return [
    {
      name: "anki_due",
      label: "查看待复习",
      description: "列出到期复习卡数量与最近几张卡的题目。可按科目过滤。",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string", description: "科目名或 id（可选）" },
        },
        additionalProperties: false,
      },
      execute: async (_id, raw) => {
        const p = raw as { subject?: string };
        let sid: string | undefined;
        if (p.subject) {
          sid = requireSubject(String(p.subject)).id;
        }
        const stats = srsStats(sid);
        const due = dueCards(sid);
        if (!stats.total) {
          return ok("还没有复习卡。先说要学什么，课件卡里可以直接出题。");
        }
        const sample = due
          .slice(0, 5)
          .map((c) => `- ${c.front}`)
          .join("\n");
        return ok(
          `共 ${stats.total} 张卡：${stats.due} 张到期、${stats.fresh} 张新卡、${stats.mature} 张长期卡。${
            sample ? `\n到期示例：\n${sample}` : "\n今天没有到期卡片。"
          }`,
          { total: stats.total, due: stats.due, card: { kind: "review", subjectId: sid } },
        );
      },
    },
    {
      name: "anki_add_cards",
      label: "添加复习卡",
      description:
        "给某科目/知识点添加问答复习卡。front 是问题，back 是简明答案；同题干自动去重。",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string", description: "科目名或 id" },
          node: { type: "string", description: "知识点标题或 id" },
          cards: {
            type: "array",
            items: {
              type: "object",
              properties: {
                front: { type: "string", description: "问题" },
                back: { type: "string", description: "答案" },
              },
              required: ["front", "back"],
            },
            description: "最多 10 张",
          },
        },
        required: ["subject", "node", "cards"],
        additionalProperties: false,
      },
      execute: async (_id, raw) => {
        const p = raw as {
          subject?: string;
          node?: string;
          cards?: { front?: string; back?: string }[];
        };
        const subject = requireSubject(String(p.subject || ""));
        const n = resolveNode(subject, String(p.node || ""));
        if (!n) fail(`「${subject.name}」里没有知识点：${p.node}`);
        const node = n as NonNullable<typeof n>;
        const pairs = (p.cards || [])
          .map((c) => ({
            front: String(c.front || "").trim(),
            back: String(c.back || "").trim(),
          }))
          .filter((c) => c.front.length >= 2 && c.back.length >= 1)
          .slice(0, 10);
        if (!pairs.length) fail("cards 不能为空（front/back 都要写）");
        const added = addCards(subject.id, node.id, pairs);
        if (!added) fail("这些题目都已存在，没有新增");
        if (node.status === "todo") {
          updateNode(subject.id, node.id, { status: "doing" });
        }
        const total = cardsForNode(node.id).length;
        return ok(
          `已添加 ${added} 张复习卡到「${subject.name} / ${node.title}」（共 ${total} 张），在卡片里直接评分。`,
          {
            card: { kind: "practice", subjectId: subject.id, nodeId: node.id },
            added,
          },
        );
      },
    },
    {
      name: "anki_start_session",
      label: "开始背诵",
      description:
        "用户明确要开始背诵/复习卡片时调用：按科目或知识点创建学习会话并进入专注背诵。之后才能用 anki_review_action。",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string", description: "科目名或 id（可选）" },
          node: { type: "string", description: "知识点标题或 id（可选）" },
          limit: { type: "number", description: "本轮最多几张，默认 10" },
        },
        additionalProperties: false,
      },
      execute: async (_id, raw) => {
        const p = raw as { subject?: string; node?: string; limit?: number };
        const subject = p.subject
          ? requireSubject(String(p.subject))
          : undefined;
        const node =
          subject && p.node ? resolveNode(subject, String(p.node)) : undefined;
        if (p.node && !node)
          fail(`「${subject?.name || ""}」里没有知识点：${p.node}`);
        const pool = node ? cardsForNode(node.id) : dueCards(subject?.id);
        if (!pool.length) {
          fail(
            node
              ? `「${node.title}」还没有复习卡，先 study_practice 出题`
              : "今天没有到期卡片，可以先用 study_practice 出题",
          );
        }
        const limit = Math.min(
          20,
          Math.max(1, Math.round(Number(p.limit) || 10)),
        );
        const cards = pool.slice(0, limit);
        const title = subject
          ? `${subject.name}${node ? ` · ${node.title}` : ""}`
          : "全部到期卡片";
        if (
          !startLearning({
            cards,
            title,
            subjectId: subject?.id,
            nodeId: node?.id,
            conversationId,
          })
        )
          fail("没有可背诵的卡片");
        return ok(
          `开始背诵「${title}」，共 ${cards.length} 张。第 1 张：${cards[0].front}\n请用户先回忆，需要时再显示答案。`,
          { count: cards.length, subjectId: subject?.id, nodeId: node?.id },
        );
      },
    },
    {
      name: "anki_review_action",
      label: "背诵操作",
      description:
        "学习会话进行中：reveal 显示答案；again/hard/good/easy 提交评价；next 跳过；pause 暂停；end 结束。只能在背诵会话中使用，普通聊天禁止评分。",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "reveal",
              "again",
              "hard",
              "good",
              "easy",
              "next",
              "pause",
              "end",
            ],
            description: "要执行的学习动作",
          },
        },
        required: ["action"],
        additionalProperties: false,
      },
      execute: async (_id, raw) => {
        const p = raw as { action?: string };
        const action = String(p.action || "");
        if (
          ![
            "reveal",
            "again",
            "hard",
            "good",
            "easy",
            "next",
            "pause",
            "end",
          ].includes(action)
        )
          fail(`未知的学习动作：${action || "(空)"}`);
        if (action === "reveal") {
          if (!revealAnswer(conversationId)) fail("当前没有可显示答案的卡片");
          const c = currentLearningCard(conversationId);
          return ok(`答案：${c?.back || ""}\n${learningBrief(conversationId)}`, {
            revealed: true,
          });
        }
        if (action === "next") {
          const r = skipCurrent(conversationId);
          if (!r.ok) fail(r.error || "无法切换下一张");
          return ok(
            r.completed
              ? `本轮已完成。${learningBrief(conversationId)}`
              : `下一张：${r.next?.front || ""}\n${learningBrief(conversationId)}`,
            { completed: !!r.completed },
          );
        }
        if (action === "pause") {
          pauseLearning(conversationId);
          return ok(`已暂停，进度保留。${learningBrief(conversationId)}`, {
            paused: true,
          });
        }
        if (action === "end") {
          endLearning(conversationId);
          return ok("已结束本轮学习，复习记录已保存。", { ended: true });
        }
        const grade = action as "again" | "hard" | "good" | "easy";
        const r = rateCurrent(grade, conversationId);
        if (!r.ok) fail(r.error || "评分失败");
        return ok(
          `${FEEDBACK_TEXT[grade]}${
            r.completed ? "本轮已完成。" : `下一张：${r.next?.front || ""}`
          }\n${learningBrief(conversationId)}`,
          { grade, completed: !!r.completed },
        );
      },
    },
    ];
  },
};

export default plugin;
