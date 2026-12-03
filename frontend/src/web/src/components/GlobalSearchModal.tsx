import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Clock3,
  CornerDownLeft,
  Flame,
  Globe,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Dialog } from "./Dialog.tsx";
import { DEAL_TIER_META } from "../../../shared/deal-tier.ts";
import { KIND_LABEL, categoryLabelForKind, timeAgo } from "../lib/sources.ts";
import { t } from "../lib/i18n.ts";
import type { Item } from "../types.ts";

export interface GlobalRebangHit {
  id: string;
  title: string;
  desc?: string;
  url: string;
  hot?: string;
  boardId: string;
  boardName: string;
  boardColor: string;
  boardCategory: string;
  rank: number;
}

type SearchScope = "all" | "items" | "rebang";

interface QuickChannel {
  key: string;
  label: string;
  type: "preset" | "rebang" | "search";
}

const QUICK_CHANNELS: QuickChannel[] = [
  { key: "verified", label: "真福利", type: "preset" },
  { key: "offline", label: "实物福利", type: "preset" },
  { key: "news", label: "重要新闻", type: "preset" },
  { key: "opensource", label: "开源项目", type: "preset" },
  { key: "deal", label: "黑五/好价", type: "preset" },
  { key: "rebang", label: "全网热榜", type: "rebang" },
  { key: "search", label: "外部检索", type: "search" },
  { key: "all", label: "全部收录", type: "preset" },
];

const HISTORY_KEY_PREFIX = "radar_global_search_history_v1:";
const MAX_HISTORY = 6;

function readHistory(scope: string): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY_PREFIX + scope);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function writeHistory(scope: string, list: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY_PREFIX + scope, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {
    /* ignore */
  }
}

function extractPositiveTerms(q: string): string[] {
  return q
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !tok.startsWith("-"))
    .slice(0, 6);
}

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length || !text) return <>{text}</>;
  const escaped = terms.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(re);
  if (parts.length <= 1) return <>{text}</>;
  const lowerSet = new Set(terms.map((w) => w.toLowerCase()));
  return (
    <>
      {parts.map((part, idx) =>
        lowerSet.has(part.toLowerCase()) ? (
          <mark
            key={idx}
            className="rounded-xs bg-brand-subtle px-0.5 font-semibold text-accent"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

type FlatRow =
  | { type: "item"; key: string; item: Item }
  | { type: "rebang"; key: string; hit: GlobalRebangHit };

export function GlobalSearchModal({
  storageScope,
  sourceName,
  onClose,
  onSelectItem,
  onViewAllItems,
  onViewAllRebang,
  onExternalSearch,
  onJumpChannel,
}: {
  storageScope: string;
  sourceName: (sourceId: string) => string;
  onClose: () => void;
  onSelectItem: (item: Item) => void;
  onViewAllItems: (query: string) => void;
  onViewAllRebang: (query: string) => void;
  onExternalSearch?: (query: string) => void;
  onJumpChannel: (channel: QuickChannel) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [history, setHistory] = useState<string[]>(() => readHistory(storageScope));
  const [activeIndex, setActiveIndex] = useState(-1);

  const [itemLoading, setItemLoading] = useState(false);
  const [itemTotal, setItemTotal] = useState(0);
  const [itemHits, setItemHits] = useState<Item[]>([]);
  const [itemError, setItemError] = useState<string | null>(null);

  const [rebangLoading, setRebangLoading] = useState(false);
  const [rebangTotal, setRebangTotal] = useState(0);
  const [rebangHits, setRebangHits] = useState<GlobalRebangHit[]>([]);
  const [rebangWarming, setRebangWarming] = useState(false);
  const [rebangRetryTick, setRebangRetryTick] = useState(0);

  useEffect(() => {
    setHistory(readHistory(storageScope));
  }, [storageScope]);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebounced("");
      setItemHits([]);
      setItemTotal(0);
      setItemError(null);
      setRebangHits([]);
      setRebangTotal(0);
      setRebangWarming(false);
      setActiveIndex(-1);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(trimmed), 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 并行查询全站资源库（preset=all，不受当前 Tab/频道/筛选条件限制）
  useEffect(() => {
    if (!debounced) return;
    const ctrl = new AbortController();
    setItemLoading(true);
    setItemError(null);
    const params = new URLSearchParams({
      preset: "all",
      sort: "newest",
      limit: "8",
      search: debounced,
    });
    fetch(`/api/items?${params.toString()}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as { total: number; items: Item[] };
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setItemHits(data.items ?? []);
        setItemTotal(data.total ?? 0);
        setActiveIndex(-1);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setItemError(err instanceof Error ? err.message : String(err));
        setItemHits([]);
        setItemTotal(0);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setItemLoading(false);
      });
    return () => ctrl.abort();
  }, [debounced]);

  // 并行查询全网热榜（服务端内存缓存检索，冷启动自动预热）
  useEffect(() => {
    if (!debounced) return;
    const ctrl = new AbortController();
    setRebangLoading(true);
    const params = new URLSearchParams({
      q: debounced,
      limit: "6",
      warm: "1",
    });
    fetch(`/api/rebang/search?${params.toString()}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as {
          total: number;
          items: GlobalRebangHit[];
          warming?: boolean;
          cachedBoards?: number;
        };
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setRebangHits(data.items ?? []);
        setRebangTotal(data.total ?? 0);
        setRebangWarming(Boolean(data.warming));
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setRebangHits([]);
        setRebangTotal(0);
        setRebangWarming(false);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setRebangLoading(false);
      });
    return () => ctrl.abort();
  }, [debounced, rebangRetryTick]);

  // 冷启动热榜预热完成后自动补刷一次
  useEffect(() => {
    if (!debounced || !rebangWarming || rebangRetryTick >= 2) return;
    const timer = window.setTimeout(() => setRebangRetryTick((v) => v + 1), 1800);
    return () => window.clearTimeout(timer);
  }, [debounced, rebangWarming, rebangRetryTick]);

  const recordHistory = useCallback(
    (q: string) => {
      const cleaned = q.trim();
      if (!cleaned) return;
      setHistory((prev) => {
        const next = [cleaned, ...prev.filter((x) => x !== cleaned)].slice(0, MAX_HISTORY);
        writeHistory(storageScope, next);
        return next;
      });
    },
    [storageScope],
  );

  const removeHistoryItem = useCallback(
    (term: string) => {
      setHistory((prev) => {
        const next = prev.filter((x) => x !== term);
        writeHistory(storageScope, next);
        return next;
      });
    },
    [storageScope],
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    writeHistory(storageScope, []);
  }, [storageScope]);

  const terms = useMemo(() => extractPositiveTerms(debounced || query), [debounced, query]);

  const showItemsSection = scope === "all" || scope === "items";
  const showRebangSection = scope === "all" || scope === "rebang";

  const flatRows = useMemo<FlatRow[]>(() => {
    const rows: FlatRow[] = [];
    if (showItemsSection) {
      for (const item of itemHits) rows.push({ type: "item", key: `i:${item.id}`, item });
    }
    if (showRebangSection) {
      for (const hit of rebangHits) rows.push({ type: "rebang", key: `r:${hit.boardId}:${hit.id}`, hit });
    }
    return rows;
  }, [showItemsSection, showRebangSection, itemHits, rebangHits]);

  const openItemRow = useCallback(
    (item: Item) => {
      recordHistory(query || debounced);
      onClose();
      onSelectItem(item);
    },
    [recordHistory, query, debounced, onClose, onSelectItem],
  );

  const openRebangRow = useCallback(
    (hit: GlobalRebangHit) => {
      recordHistory(query || debounced);
      if (hit.url) {
        window.open(hit.url, "_blank", "noopener,noreferrer");
      }
    },
    [recordHistory, query, debounced],
  );

  const triggerViewAllItems = useCallback(() => {
    const q = query.trim();
    if (!q) return;
    recordHistory(q);
    onClose();
    onViewAllItems(q);
  }, [query, recordHistory, onClose, onViewAllItems]);

  const triggerViewAllRebang = useCallback(() => {
    const q = query.trim();
    if (!q) return;
    recordHistory(q);
    onClose();
    onViewAllRebang(q);
  }, [query, recordHistory, onClose, onViewAllRebang]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (flatRows.length === 0) return;
      e.preventDefault();
      setActiveIndex((cur) => (cur + 1) % flatRows.length);
      return;
    }
    if (e.key === "ArrowUp") {
      if (flatRows.length === 0) return;
      e.preventDefault();
      setActiveIndex((cur) => (cur <= 0 ? flatRows.length - 1 : cur - 1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < flatRows.length) {
        const picked = flatRows[activeIndex]!;
        if (picked.type === "item") openItemRow(picked.item);
        else openRebangRow(picked.hit);
        return;
      }
      if (query.trim()) {
        if (scope === "rebang") triggerViewAllRebang();
        else triggerViewAllItems();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        setQuery("");
      } else {
        onClose();
      }
    }
  };

  const isLoadingAny = itemLoading || rebangLoading;
  const totalAll = itemTotal + rebangTotal;

  return (
    <Dialog label={t("全站搜索")} onClose={onClose} className="global-search-dialog">
      <div className="flex max-h-[min(78dvh,640px)] flex-col overflow-hidden rounded-xl border border-ink-200 bg-surface shadow-2xl">
        {/* 顶部搜索输入行 */}
        <div className="flex items-center gap-2.5 border-b border-ink-100 px-4 py-3">
          {isLoadingAny ? (
            <Loader2 size={16} className="shrink-0 animate-spin text-accent" />
          ) : (
            <Search size={16} className="shrink-0 text-ink-400" />
          )}
          <input
            ref={inputRef}
            type="text"
            maxLength={300}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setRebangRetryTick(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("全站搜索资源、福利、新闻、热榜（空格多词，-词排除）…")}
            aria-label={t("全站搜索")}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink-950 outline-none placeholder:text-ink-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="rounded-md p-1 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
              title={t("清空输入")}
              aria-label={t("清空输入")}
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-ink-200 bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-800"
            title={t("关闭 (Esc)")}
          >
            ESC
          </button>
        </div>

        {/* 范围切换条（有输入时展示命中数量） */}
        {debounced && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-canvas/50 px-4 py-2 text-[12px]">
            <div className="flex items-center gap-1.5" role="tablist" aria-label={t("全站搜索范围")}>
              {(
                [
                  { key: "all", label: t("全部"), count: totalAll },
                  { key: "items", label: t("全站资源"), count: itemTotal },
                  { key: "rebang", label: t("全网热榜"), count: rebangTotal },
                ] as const
              ).map((tab) => {
                const active = scope === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setScope(tab.key);
                      setActiveIndex(-1);
                    }}
                    className={
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                      (active
                        ? "bg-solid text-on-solid"
                        : "bg-surface text-ink-600 hover:bg-ink-100 hover:text-ink-900")
                    }
                  >
                    <span>{tab.label}</span>
                    <span className={"font-mono text-[10px] tabular-nums " + (active ? "opacity-85" : "text-ink-400")}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="hidden text-[11px] text-ink-400 sm:inline">
              {t("跨全部频道检索，不影响当前页面筛选")}
            </span>
          </div>
        )}

        {/* 主体结果区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {!debounced ? (
            <div className="space-y-4 px-2 py-2">
              {history.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-400">
                      <Clock3 size={12} />
                      {t("最近全站搜索")}
                    </span>
                    <button
                      type="button"
                      onClick={clearHistory}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                    >
                      <Trash2 size={11} />
                      {t("清空")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {history.map((term) => (
                      <span
                        key={term}
                        className="inline-flex items-center rounded-full border border-ink-200 bg-canvas text-[12px] text-ink-700 transition-colors hover:border-brand-border hover:bg-brand-subtle"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(term);
                            setDebounced(term);
                            inputRef.current?.focus();
                          }}
                          className="px-2.5 py-1 hover:text-accent"
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeHistoryItem(term)}
                          className="pr-2 text-ink-400 hover:text-ink-700"
                          aria-label={t("删除记录")}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-2 text-[11px] font-medium text-ink-400">
                  {t("快捷跳转频道")}
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {QUICK_CHANNELS.map((ch) => (
                    <button
                      key={ch.key}
                      type="button"
                      onClick={() => {
                        onClose();
                        onJumpChannel(ch);
                      }}
                      className="flex items-center justify-between rounded-lg border border-ink-100 bg-canvas/70 px-3 py-2 text-left text-[12px] font-medium text-ink-700 transition-colors hover:border-brand-border hover:bg-brand-subtle hover:text-accent"
                    >
                      <span className="truncate">{t(ch.label)}</span>
                      <ArrowRight size={12} className="shrink-0 opacity-50" />
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-ink-100 bg-canvas/50 px-3 py-2.5 text-[12px] leading-relaxed text-ink-500">
                <p>
                  <strong className="font-medium text-ink-700">{t("全站搜索")}</strong>
                  {t("会同时检索所有频道（真福利、实物福利、重要新闻、开源、好价、资讯、网盘）与全网热榜；若只想过滤当前列表，请使用主内容区筛选栏右侧的「筛当前频道」。")}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 1. 全站资源库分组 */}
              {showItemsSection && (
                <div>
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-500">
                      <Sparkles size={12} className="text-accent" />
                      {t("全站资源")}
                      <span className="font-mono font-normal text-ink-400 tabular-nums">({itemTotal})</span>
                    </span>
                    {itemTotal > 0 && (
                      <button
                        type="button"
                        onClick={triggerViewAllItems}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-brand-subtle"
                      >
                        {t("在「全部收录」查看全部 {n} 条", { n: itemTotal })}
                        <ArrowRight size={11} />
                      </button>
                    )}
                  </div>

                  {itemError ? (
                    <div className="px-3 py-3 text-[12px] text-alert">
                      {t("资源库搜索失败：{err}", { err: itemError })}
                    </div>
                  ) : itemLoading && itemHits.length === 0 ? (
                    <div className="flex items-center gap-2 px-3 py-4 text-[12px] text-ink-400">
                      <Loader2 size={13} className="animate-spin" />
                      {t("正在检索全站资源…")}
                    </div>
                  ) : itemHits.length === 0 ? (
                    <div className="px-3 py-3 text-[12px] text-ink-400">
                      {t("全站资源库中未找到匹配「{q}」的条目", { q: debounced })}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {itemHits.map((item) => {
                        const rowIdx = flatRows.findIndex((r) => r.key === `i:${item.id}`);
                        const isActive = rowIdx === activeIndex;
                        const kindLabel = item.kind ? KIND_LABEL[item.kind] : null;
                        const catLabel = item.category ? categoryLabelForKind(item.category, item.kind) : null;
                        const tierMeta = item.deal_tier === "urgent" || item.deal_tier === "high" ? DEAL_TIER_META[item.deal_tier] : null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onMouseEnter={() => setActiveIndex(rowIdx)}
                            onClick={() => openItemRow(item)}
                            className={
                              "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors " +
                              (isActive ? "bg-brand-subtle/80" : "hover:bg-canvas")
                            }
                          >
                            <div className="min-w-0 flex-1">
                              <div className="line-clamp-1 text-[13px] font-medium text-ink-950">
                                <HighlightText text={item.title} terms={terms} />
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-500">
                                {tierMeta && (
                                  <span
                                    className={
                                      "rounded px-1.5 py-0 text-[10px] font-medium " +
                                      (item.deal_tier === "urgent"
                                        ? "bg-alert-subtle text-alert"
                                        : "bg-amber-500/12 text-amber-700 dark:text-amber-300")
                                    }
                                  >
                                    {item.deal_tier === "urgent" ? "🚨" : "🔥"} {tierMeta.shortLabel}
                                  </span>
                                )}
                                {kindLabel && (
                                  <span className="rounded bg-ink-100 px-1.5 py-0 text-[10px] font-medium text-ink-700">
                                    {t(kindLabel)}
                                  </span>
                                )}
                                {catLabel && catLabel !== kindLabel && (
                                  <span className="rounded bg-canvas-subtle px-1.5 py-0 text-[10px] text-ink-600">
                                    {t(catLabel)}
                                  </span>
                                )}
                                <span className="truncate">{sourceName(item.source_id)}</span>
                                <span aria-hidden="true">·</span>
                                <span className="shrink-0 tabular-nums">{timeAgo(item.published_at || item.first_seen_at)}</span>
                              </div>
                            </div>
                            <span className="mt-0.5 shrink-0 font-mono text-[11px] font-semibold text-ink-400 tabular-nums">
                              {item.score}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 2. 全网热榜分组 */}
              {showRebangSection && (
                <div className={showItemsSection ? "border-t border-ink-100 pt-2" : ""}>
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-500">
                      <Flame size={12} className="text-orange-500" />
                      {t("全网热榜")}
                      <span className="font-mono font-normal text-ink-400 tabular-nums">({rebangTotal})</span>
                    </span>
                    {rebangTotal > 0 && (
                      <button
                        type="button"
                        onClick={triggerViewAllRebang}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-brand-subtle"
                      >
                        {t("在「热榜」中筛选查看")}
                        <ArrowRight size={11} />
                      </button>
                    )}
                  </div>

                  {rebangLoading && rebangHits.length === 0 ? (
                    <div className="flex items-center gap-2 px-3 py-3 text-[12px] text-ink-400">
                      <Loader2 size={13} className="animate-spin" />
                      {t("正在检索全网热榜…")}
                    </div>
                  ) : rebangHits.length === 0 ? (
                    <div className="flex items-center justify-between px-3 py-3 text-[12px] text-ink-400">
                      <span>
                        {rebangWarming
                          ? t("热榜缓存预热中，稍后自动补充结果…")
                          : t("全网热榜中未找到匹配「{q}」的条目", { q: debounced })}
                      </span>
                      <button
                        type="button"
                        onClick={triggerViewAllRebang}
                        className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                      >
                        {t("前往热榜 →")}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {rebangHits.map((hit) => {
                        const rowKey = `r:${hit.boardId}:${hit.id}`;
                        const rowIdx = flatRows.findIndex((r) => r.key === rowKey);
                        const isActive = rowIdx === activeIndex;
                        return (
                          <button
                            key={rowKey}
                            type="button"
                            onMouseEnter={() => setActiveIndex(rowIdx)}
                            onClick={() => openRebangRow(hit)}
                            className={
                              "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors " +
                              (isActive ? "bg-brand-subtle/80" : "hover:bg-canvas")
                            }
                          >
                            <span
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-700"
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: hit.boardColor || "#6366f1" }}
                                aria-hidden="true"
                              />
                              {hit.boardName}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="line-clamp-1 text-[13px] font-medium text-ink-950">
                                <HighlightText text={hit.title} terms={terms} />
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-ink-400 tabular-nums">
                              #{hit.rank}
                              {hit.hot ? ` · ${hit.hot}` : ""}
                            </span>
                            <ArrowUpRight size={13} className="shrink-0 text-ink-400" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部快捷键提示条 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 bg-canvas/60 px-4 py-2 text-[11px] text-ink-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-ink-200 bg-surface px-1 py-0 font-mono text-[10px] text-ink-600">↑↓</kbd>
              {t("选择")}
            </span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft size={11} />
              {activeIndex >= 0 ? t("打开详情") : t("跳转全部收录")}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-ink-200 bg-surface px-1 py-0 font-mono text-[10px] text-ink-600">Esc</kbd>
              {t("关闭")}
            </span>
          </div>
          {debounced && (
            <div className="flex flex-wrap items-center gap-3">
              {onExternalSearch && (
                <button
                  type="button"
                  onClick={() => {
                    recordHistory(debounced);
                    onClose();
                    onExternalSearch(debounced);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-ink-600 hover:text-accent"
                  title={t("外部资源检索（第三方来源，未经验证）")}
                >
                  <Globe size={11} />
                  {t("外部检索")}
                </button>
              )}
              <button
                type="button"
                onClick={triggerViewAllItems}
                className="font-medium text-accent hover:underline"
              >
                {t("以「{q}」进入全部收录 →", { q: debounced })}
              </button>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
