/**
 * 统一学习会话（Anki × Agent × Live2D 的共享状态）
 * ------------------------------------------------------------------
 * 约束：
 *   - 卡片数据与调度仍然只走 srs.ts（gradeCard / dueCards），这里只做会话编排
 *   - 评分先落库再派发事件：Live2D 动作失败绝不影响复习
 *   - 单一模块级状态：聊天紧凑卡、专注层、Live2D 对话框读同一份进度
 *   - UI 展示模式（compact / focused / live2d）只是状态，不是三套学习系统
 */
import { useSyncExternalStore } from "react";
import { gradeCard, loadCards } from "../srs";
import type { Grade, StudyCard } from "../srs";

export type LearningMode = "compact" | "focused" | "live2d";
export type LearningStatus = "idle" | "active" | "completed";

export interface LearningState {
  status: LearningStatus;
  mode: LearningMode;
  /** 会话标题：科目 · 知识点（或「全部到期卡片」） */
  title: string;
  subjectId?: string;
  nodeId?: string;
  /** 本轮卡片 id 顺序（内容始终从复习卡存储实时读取） */
  cardIds: string[];
  index: number;
  revealed: boolean;
  /** 本轮已评价数量 */
  ratings: number;
  lastGrade?: Grade;
  /** 最近一次角色/文案反馈，下一张卡片上轻量展示 */
  feedback?: string;
  startedAt: number;
}

export type LearningEvent =
  | { type: "started"; card?: StudyCard }
  | { type: "revealed"; card: StudyCard }
  | { type: "rated"; grade: Grade; card: StudyCard; state: LearningState }
  | { type: "advanced"; card?: StudyCard }
  | { type: "completed"; state: LearningState }
  | { type: "paused" }
  | { type: "ended" };

const STORE_KEY = "kimo_learning_session_v1";

const IDLE: LearningState = {
  status: "idle",
  mode: "compact",
  title: "",
  cardIds: [],
  index: 0,
  revealed: false,
  ratings: 0,
  startedAt: 0,
};

let state: LearningState = IDLE;
const listeners = new Set<() => void>();
const eventListeners = new Set<(e: LearningEvent) => void>();
/** 防止同一张卡在快速点击/重复工具调用下被评价两次 */
const ratedKeys = new Set<string>();

function notify(): void {
  listeners.forEach((fn) => fn());
}

function emit(e: LearningEvent): void {
  eventListeners.forEach((fn) => {
    try {
      fn(e);
    } catch {
      /* 订阅方异常不得影响学习流程 */
    }
  });
}

function persist(): void {
  try {
    if (state.status === "idle") localStorage.removeItem(STORE_KEY);
    else
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({
          status: state.status === "completed" ? "completed" : "active",
          mode: state.mode,
          title: state.title,
          subjectId: state.subjectId,
          nodeId: state.nodeId,
          cardIds: state.cardIds,
          index: state.index,
          revealed: state.revealed,
          ratings: state.ratings,
          lastGrade: state.lastGrade,
          feedback: state.feedback,
          startedAt: state.startedAt,
        }),
      );
  } catch {
    /* 忽略配额/隐私模式 */
  }
}

function setState(patch: Partial<LearningState>): void {
  state = { ...state, ...patch };
  notify();
}

function cardById(id: string): StudyCard | undefined {
  return loadCards().find((c) => c.id === id);
}

/** 刷新后恢复：只恢复仍然存在的卡片，缺失的自动剔除 */
function restore(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (!raw || !Array.isArray(raw.cardIds) || !raw.startedAt) return;
    const ids: string[] = raw.cardIds.filter((id: unknown) => typeof id === "string");
    const alive = new Set(loadCards().map((c) => c.id));
    const cardIds = ids.filter((id) => alive.has(id));
    if (!cardIds.length) {
      localStorage.removeItem(STORE_KEY);
      return;
    }
    const index = Math.min(
      Math.max(0, Number(raw.index) || 0),
      cardIds.length,
    );
    state = {
      status: raw.status === "completed" ? "completed" : "active",
      mode: (["compact", "focused", "live2d"] as LearningMode[]).includes(raw.mode)
        ? raw.mode
        : "compact",
      title: String(raw.title || "复习"),
      subjectId: raw.subjectId ? String(raw.subjectId) : undefined,
      nodeId: raw.nodeId ? String(raw.nodeId) : undefined,
      cardIds,
      index,
      revealed: raw.revealed === true && index < cardIds.length,
      ratings: Math.max(0, Number(raw.ratings) || 0),
      lastGrade: raw.lastGrade,
      feedback: typeof raw.feedback === "string" ? raw.feedback : undefined,
      startedAt: Number(raw.startedAt) || Date.now(),
    };
  } catch {
    /* 损坏的存档直接忽略 */
  }
}

if (typeof localStorage !== "undefined") restore();

// ---- 只读订阅 ----

export function getLearningState(): LearningState {
  return state;
}

export function subscribeLearning(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function subscribeLearningEvent(
  fn: (e: LearningEvent) => void,
): () => void {
  eventListeners.add(fn);
  return () => eventListeners.delete(fn);
}

export function useLearningState(): LearningState {
  return useSyncExternalStore(subscribeLearning, getLearningState, getLearningState);
}

export function currentLearningCard(): StudyCard | undefined {
  return state.cardIds[state.index]
    ? cardById(state.cardIds[state.index])
    : undefined;
}

// ---- 会话操作 ----

export interface StartLearningInput {
  cards: StudyCard[];
  title?: string;
  subjectId?: string;
  nodeId?: string;
  mode?: LearningMode;
}

/** 创建学习会话；没有有效卡片时返回 false（不产生空会话） */
export function startLearning(input: StartLearningInput): boolean {
  const seen = new Set<string>();
  const cardIds: string[] = [];
  for (const c of input.cards) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    cardIds.push(c.id);
  }
  if (!cardIds.length) return false;
  ratedKeys.clear();
  state = {
    status: "active",
    // 学习卡片默认直接进入 AI 消息流（compact），不再自动弹出专注层
    mode: input.mode || "compact",
    title: input.title?.trim() || "复习",
    subjectId: input.subjectId,
    nodeId: input.nodeId,
    cardIds,
    index: 0,
    revealed: false,
    ratings: 0,
    startedAt: Date.now(),
  };
  persist();
  notify();
  emit({ type: "started", card: cardById(cardIds[0]) });
  return true;
}

export function revealAnswer(): boolean {
  if (state.status !== "active" || state.revealed) return false;
  const card = currentLearningCard();
  if (!card) return false;
  setState({ revealed: true });
  persist();
  emit({ type: "revealed", card });
  return true;
}

export interface RateResult {
  ok: boolean;
  error?: string;
  completed?: boolean;
  next?: StudyCard;
}

/** 评分：先写入 SRS，再推进会话并派发事件 */
export function rateCurrent(grade: Grade): RateResult {
  if (state.status !== "active") return { ok: false, error: "当前没有进行中的学习会话" };
  if (!state.revealed) return { ok: false, error: "请先显示答案，再评价这张卡片" };
  const card = currentLearningCard();
  if (!card) return { ok: false, error: "当前卡片已不存在" };
  const key = `${state.startedAt}:${card.id}`;
  if (ratedKeys.has(key))
    return { ok: false, error: "这张卡片已经评价过了，不需要重复提交" };
  const updated = gradeCard(card.id, grade);
  if (!updated) return { ok: false, error: "卡片已从复习库删除" };
  ratedKeys.add(key);
  const index = state.index + 1;
  const completed = index >= state.cardIds.length;
  const feedback = FEEDBACK_TEXT[grade];
  setState({
    index,
    revealed: false,
    ratings: state.ratings + 1,
    lastGrade: grade,
    feedback,
    status: completed ? "completed" : "active",
  });
  persist();
  emit({ type: "rated", grade, card: updated, state });
  if (completed) {
    emit({ type: "completed", state });
    return { ok: true, completed: true };
  }
  const next = currentLearningCard();
  emit({ type: "advanced", card: next });
  return { ok: true, completed: false, next };
}

/** 「下一张」：不评分直接跳过（用于用户主动要求换卡） */
export function skipCurrent(): RateResult {
  if (state.status !== "active") return { ok: false, error: "当前没有进行中的学习会话" };
  const index = state.index + 1;
  const completed = index >= state.cardIds.length;
  setState({
    index,
    revealed: false,
    status: completed ? "completed" : "active",
    feedback: completed ? "这一轮完成了。" : undefined,
  });
  persist();
  if (completed) {
    emit({ type: "completed", state });
    return { ok: true, completed: true };
  }
  const next = currentLearningCard();
  emit({ type: "advanced", card: next });
  return { ok: true, completed: false, next };
}

export function setLearningMode(mode: LearningMode): void {
  if (state.status === "idle" || state.mode === mode) return;
  setState({ mode });
  persist();
}

/** 暂停：保留进度，回到聊天紧凑态 */
export function pauseLearning(): void {
  if (state.status !== "active") return;
  setState({ mode: "compact" });
  persist();
  emit({ type: "paused" });
}

export function resumeLearning(): void {
  if (state.status === "idle") return;
  setState({ mode: "focused" });
  persist();
}

/** 结束并清空会话（复习记录已落库，不丢失） */
export function endLearning(): void {
  if (state.status === "idle") return;
  ratedKeys.clear();
  state = IDLE;
  persist();
  notify();
  emit({ type: "ended" });
}

export const FEEDBACK_TEXT: Record<Grade, string> = {
  again: "没关系，我们再记一次。",
  hard: "已经有印象了，再巩固一下。",
  good: "不错，这次记住了！",
  easy: "太棒了，这个单词已经很熟悉了！",
};

/** 给 Agent 工具返回的简短上下文（不把整库塞进提示词） */
export function learningBrief(): string {
  if (state.status === "idle") return "当前没有学习会话";
  const card = currentLearningCard();
  const pos = Math.min(state.index + 1, state.cardIds.length);
  if (state.status === "completed")
    return `学习会话「${state.title}」已完成：${state.ratings}/${state.cardIds.length} 张`;
  return [
    `学习会话「${state.title}」进行中：${pos}/${state.cardIds.length}`,
    card ? `当前卡片正面：${card.front}` : "当前卡片不可用",
    state.revealed ? "答案已显示，等待用户评价" : "答案未显示",
  ].join("；");
}
