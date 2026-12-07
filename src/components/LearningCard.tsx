/**
 * 学习卡片（Anki 面）在三个展示位置复用同一份会话状态：
 *   - dock  ：Live2D 对话框 / 沉浸模式里的紧凑内容
 *   - panel ：Agent 面板 Live2D tab 下方
 *   - focus ：聊天页专注背诵弹层
 * 数据与调度全部来自 srs.ts / learning/session.ts，这里只负责呈现与操作。
 */
import { useMemo } from "react";
import { intervalLabel } from "../lib/srs";
import type { Grade } from "../lib/srs";
import { RATING_FEEDBACK } from "../lib/learning/feedback";
import {
  currentLearningCard,
  endLearning,
  rateCurrent,
  revealAnswer,
  skipCurrent,
  useLearningState,
} from "../lib/learning/session";

const GRADES: { grade: Grade; label: string; cls: string }[] = [
  { grade: "again", label: "忘记", cls: "text-danger border-danger/25 hover:bg-danger/10" },
  {
    grade: "hard",
    label: "模糊",
    cls: "text-amber-600 border-amber-500/25 hover:bg-amber-500/10 dark:text-amber-400",
  },
  {
    grade: "good",
    label: "记住",
    cls: "text-emerald-600 border-emerald-500/25 hover:bg-emerald-500/10 dark:text-emerald-400",
  },
  {
    grade: "easy",
    label: "简单",
    cls: "text-sky-600 border-sky-500/25 hover:bg-sky-500/10 dark:text-sky-400",
  },
];

export function LearningCard({
  variant = "dock",
  onEnterLive2D,
}: {
  variant?: "dock" | "panel" | "focus";
  onEnterLive2D?: () => void;
}) {
  const s = useLearningState();
  const card = useMemo(
    () => currentLearningCard(),
    // 会话推进/揭晓时重新读取实时卡片
    [s.index, s.revealed, s.status, s.startedAt, s.cardIds.length],
  );

  if (s.status === "idle") return null;

  const total = s.cardIds.length;
  const pos = Math.min(s.index + 1, total);
  const done = s.status === "completed";
  const big = variant === "focus";

  const header = (
    <div className="flex items-center gap-2 text-[10px] text-fg-muted">
      <span className="min-w-0 flex-1 truncate font-medium text-fg/90">
        {s.title}
      </span>
      <span className="shrink-0 tabular-nums">
        {done ? `${s.ratings}/${total}` : `${pos}/${total}`}
      </span>
      <button
        onClick={() => endLearning()}
        className="shrink-0 rounded-md px-1 py-0.5 text-[10px] text-fg-muted/70 transition hover:bg-sunken hover:text-fg"
        title="结束本轮学习"
      >
        结束
      </button>
    </div>
  );

  if (done) {
    return (
      <div className={variant === "focus" ? "p-4" : "px-1 py-0.5"}>
        {header}
        <p className="mt-2 text-[13px] leading-relaxed text-fg">
          本轮完成 {s.ratings} 张卡片，复习记录已保存。
        </p>
        <p className="mt-1 text-[11px] text-fg-muted">
          可以继续向 Agent 提问，或结束本轮学习。
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={() => endLearning()}
            className="rounded-control bg-brand px-3 py-1.5 text-[12px] font-medium text-on-brand transition hover:opacity-90"
          >
            完成
          </button>
          {variant === "focus" && (
            <span className="text-[11px] text-fg-muted">
              角色会回到待机状态
            </span>
          )}
        </div>
      </div>
    );
  }

  if (!card) {
    return (
      <div className={variant === "focus" ? "p-4" : "px-1 py-0.5"}>
        {header}
        <p className="mt-2 text-[11px] text-fg-muted">
          当前卡片已不在复习库中，请结束本轮后重新开始。
        </p>
      </div>
    );
  }

  return (
    <div className={variant === "focus" ? "p-4" : "px-0.5 py-0.5"}>
      {header}

      {/* 正面：单词/题目是视觉主体 */}
      <div
        className={
          variant === "focus"
            ? "mt-3 flex min-h-[120px] flex-col items-center justify-center rounded-card border border-line/70 bg-surface px-5 py-6 text-center"
            : "mt-1.5 rounded-control border border-line/60 bg-surface px-3 py-2.5"
        }
      >
        <p
          className={
            (big
              ? "text-[26px] leading-snug "
              : "text-[15px] leading-relaxed ") +
            "font-semibold tracking-tight whitespace-pre-wrap text-fg"
          }
        >
          {card.front}
        </p>
        {s.revealed && (
          <p
            className={
              (big ? "mt-4 text-[14px] leading-7" : "mt-2 text-[12px] leading-relaxed") +
              " w-full border-t border-line/60 pt-3 text-left whitespace-pre-wrap text-fg-muted"
            }
          >
            {card.back}
          </p>
        )}
      </div>

      {/* 操作区：显示答案 / 四档评价 */}
      {!s.revealed ? (
        <button
          onClick={() => revealAnswer()}
          className={
            "cursor-pointer rounded-control border border-line bg-sunken/50 font-medium text-fg transition duration-150 hover:bg-sunken hover:text-fg " +
            (big
              ? "mt-3 w-full py-2.5 text-[13px]"
              : "mt-1.5 w-full py-1.5 text-[11.5px]")
          }
        >
          显示答案
        </button>
      ) : (
        <>
          <div className={"grid grid-cols-4 gap-1 " + (big ? "mt-3" : "mt-1.5")}>
            {GRADES.map((g) => (
              <button
                key={g.grade}
                onClick={() => rateCurrent(g.grade)}
                className={
                  "cursor-pointer rounded-control border bg-surface text-center transition duration-150 active:scale-[0.98] " +
                  g.cls +
                  (big ? " px-1 py-2" : " px-0.5 py-1.5")
                }
              >
                <span
                  className={
                    "block font-medium " + (big ? "text-[12px]" : "text-[11px]")
                  }
                >
                  {g.label}
                </span>
                <span className="block text-[9px] tabular-nums opacity-70">
                  {intervalLabel(card, g.grade)}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-fg-muted/70">
            <span className="truncate pr-2">
              {s.feedback || "按实际回忆程度选择"}
            </span>
            <button
              onClick={() => skipCurrent()}
              className="shrink-0 underline-offset-2 transition hover:text-fg hover:underline"
            >
              跳过
            </button>
          </div>
        </>
      )}

      {variant === "focus" && (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
          <p className="min-w-0 flex-1 truncate text-[10.5px] text-fg-muted/70">
            {s.lastGrade ? RATING_FEEDBACK[s.lastGrade].text : "可以随时向 Agent 提问这个词"}
          </p>
          {onEnterLive2D && (
            <button
              onClick={onEnterLive2D}
              className="shrink-0 rounded-control px-2 py-1 text-[11px] text-fg-muted transition hover:bg-sunken hover:text-fg"
            >
              在 Live2D 中陪我
            </button>
          )}
        </div>
      )}
    </div>
  );
}
