import { useEffect, useMemo, useState } from "react";
import type { Artifact, ArtifactKind } from "../lib/artifacts";
import { artifactKindLabel, artifactSummary } from "../lib/artifacts";
import { ArtifactKindIcon } from "./ArtifactDetail";

function formatTime(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const diff = Math.max(0, Date.now() - ts);
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
    return d.toLocaleDateString(
      "zh-CN",
      d.getFullYear() === now.getFullYear()
        ? { month: "numeric", day: "numeric" }
        : { year: "numeric", month: "numeric", day: "numeric" },
    );
  } catch {
    return "";
  }
}

/** 分类：文档=较完整的长内容，笔记=简短记录；搜索/图片等只在「全部」中展示 */
type Category = "all" | "doc" | "note";

function categoryOf(kind: ArtifactKind): "doc" | "note" | "other" {
  if (kind === "note") return "note";
  if (kind === "doc" || kind === "article" || kind === "web" || kind === "kb") {
    return "doc";
  }
  return "other";
}

const CATEGORY_LABELS: Record<Category, string> = {
  all: "全部",
  doc: "文档",
  note: "笔记",
};

function menuPosition(rect: DOMRect, width = 132): { left: number; top: number } {
  const left = Math.max(
    8,
    Math.min(rect.right - width, window.innerWidth - width - 8),
  );
  const top =
    rect.bottom + 4 + 44 > window.innerHeight
      ? Math.max(8, rect.top - 48)
      : rect.bottom + 4;
  return { left, top };
}

/**
 * 产物列表（会话产物面板）
 * ------------------------------------------------------------------
 * 轻量纵向列表：顶部一行标题/搜索，分类只保留 全部 / 文档 / 笔记，
 * 条目以分隔线区分，删除等管理操作收进 ⋯ 菜单。
 * 状态仍由 AIChat 持有，这里只做展示与回调。
 */
export function ArtifactList({
  items,
  activeId,
  onSelect,
  onDelete,
  onClose,
}: {
  items: Artifact[];
  activeId?: string;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  /** 关闭产物面板（沿用 AIChat 的现有导航逻辑） */
  onClose?: () => void;
}) {
  const [kind, setKind] = useState<Category>("all");
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState<{
    id: string;
    left: number;
    top: number;
  } | null>(null);

  const counts = useMemo(() => {
    let doc = 0;
    let note = 0;
    for (const a of items) {
      const c = categoryOf(a.kind);
      if (c === "doc") doc += 1;
      else if (c === "note") note += 1;
    }
    return { all: items.length, doc, note };
  }, [items]);

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return items.filter((a) => {
      if (kind !== "all" && categoryOf(a.kind) !== kind) return false;
      return (
        !kw ||
        a.title.toLowerCase().includes(kw) ||
        (a.topic || "").toLowerCase().includes(kw) ||
        a.content.toLowerCase().includes(kw)
      );
    });
  }, [items, kind, q]);

  // 关闭搜索即清空关键词，避免收起后仍处于隐形筛选状态
  useEffect(() => {
    if (!searchOpen) setQ("");
  }, [searchOpen]);

  // 当前分类被删空时回到「全部」，避免出现无激活项的空列表
  useEffect(() => {
    if (kind !== "all" && counts[kind] === 0) setKind("all");
  }, [kind, counts]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);

  const hasCategories = counts.doc > 0 || counts.note > 0;
  const showFilter = items.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 顶部导航：关闭 / 产物 / 搜索 */}
      <header className="shrink-0 px-2.5 pb-1 pt-2">
        <div className="flex h-8 items-center">
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              title="关闭产物面板"
              aria-label="关闭产物面板"
              className="grid h-8 w-8 shrink-0 cursor-pointer place-content-center rounded-md text-fg-muted transition hover:bg-sunken hover:text-fg"
            >
              <svg
                className="h-[17px] w-[17px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          ) : (
            <span className="w-8 shrink-0" />
          )}
          <h2 className="min-w-0 flex-1 text-center text-[14px] font-semibold tracking-[-0.01em] text-fg">
            产物
          </h2>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            title={searchOpen ? "关闭搜索" : "搜索产物"}
            aria-label={searchOpen ? "关闭搜索" : "搜索产物"}
            aria-expanded={searchOpen}
            className={
              "grid h-8 w-8 shrink-0 cursor-pointer place-content-center rounded-md transition " +
              (searchOpen
                ? "bg-sunken text-fg"
                : "text-fg-muted hover:bg-sunken hover:text-fg")
            }
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {searchOpen && (
          <div className="mt-1 flex h-8 items-center gap-2 rounded-control bg-sunken px-2.5">
            <svg
              className="h-3.5 w-3.5 shrink-0 text-fg-muted"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
            </svg>
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索标题或正文"
              className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-muted"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="清空搜索"
                className="shrink-0 cursor-pointer text-[11px] leading-none text-fg-muted transition hover:text-fg"
              >
                ✕
              </button>
            )}
          </div>
        )}
      </header>

      {/* 分类：仅当存在文档/笔记时出现，计数来自实际数据 */}
      {showFilter && hasCategories && (
        <nav className="mt-1 flex shrink-0 items-center gap-5 border-b border-line/50 px-3.5">
          {(["all", "doc", "note"] as Category[])
            .filter((c) => c === "all" || counts[c] > 0)
            .map((c) => {
              const active = kind === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setKind(c)}
                  aria-pressed={active}
                  className={
                    "relative cursor-pointer pb-2 pt-1 text-[12px] transition " +
                    (active
                      ? "font-medium text-fg"
                      : "text-fg-muted hover:text-fg")
                  }
                >
                  {CATEGORY_LABELS[c]}
                  <span className="ml-1 text-[10px] font-normal tabular-nums text-fg-muted/80">
                    {counts[c]}
                  </span>
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-fg" />
                  )}
                </button>
              );
            })}
        </nav>
      )}

      {/* 空态 / 无结果 */}
      {!items.length ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-10 text-center">
          <p className="text-[13px] font-medium text-fg">还没有产物</p>
          <p className="mt-1.5 max-w-[220px] text-[11.5px] leading-relaxed text-fg-muted">
            在对话里生成的文章、文档或笔记，保存后会出现在这里。
          </p>
        </div>
      ) : shown.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center px-8 pt-14 text-center">
          <p className="text-[12.5px] text-fg">没有找到相关产物</p>
          <p className="mt-1 text-[11px] text-fg-muted">换个关键词试试</p>
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              className="mt-3 cursor-pointer text-[11.5px] text-accent transition hover:opacity-80"
            >
              清空搜索
            </button>
          )}
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-line/40 overflow-y-auto overscroll-contain">
          {shown.map((a) => {
            const active = a.id === activeId;
            return (
              <li
                key={a.id}
                className={
                  "group relative transition-colors " +
                  (active ? "bg-sunken/60" : "hover:bg-sunken/40")
                }
              >
                <button
                  type="button"
                  onClick={() => onSelect(a.id)}
                  className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 pr-11 text-left"
                >
                  <ArtifactKindIcon
                    kind={a.kind}
                    className="mt-[3px] h-[15px] w-[15px] shrink-0 text-fg-muted"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-snug text-fg">
                      {a.title || "未命名产物"}
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.55] text-fg-muted">
                      {artifactSummary(a)}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 text-[10px] text-fg-muted/80">
                      <span>{artifactKindLabel(a.kind)}</span>
                      <span aria-hidden>·</span>
                      <span>{formatTime(a.updatedAt)}</span>
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: a.id, ...menuPosition(rect) });
                  }}
                  title="更多操作"
                  aria-label="更多操作"
                  aria-haspopup="menu"
                  className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 cursor-pointer place-content-center rounded-md text-fg-muted/70 transition hover:bg-sunken hover:text-fg focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                >
                  <svg
                    className="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                  >
                    <path
                      strokeLinecap="round"
                      d="M6 12h.01M12 12h.01M18 12h.01"
                    />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* 更多菜单：固定定位，避免被列表滚动容器裁切 */}
      {menu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onMouseDown={() => setMenu(null)}
            aria-hidden
          />
          <div
            role="menu"
            className="fixed z-50 min-w-[132px] rounded-lg border border-line bg-surface p-1 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.22)]"
            style={{ left: menu.left, top: menu.top }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDelete(menu.id);
                setMenu(null);
              }}
              className="flex w-full cursor-pointer items-center rounded-control px-2.5 py-1.5 text-left text-[12px] text-danger transition hover:bg-danger/10"
            >
              删除产物
            </button>
          </div>
        </>
      )}
    </div>
  );
}
