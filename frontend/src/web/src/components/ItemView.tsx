import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Heart,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  TrendingDown,
  X,
  Zap,
} from "lucide-react";
import { KIND_LABEL, OBTAIN_HINT, OBTAIN_LABEL, categoryLabelForKind, expiresLabel, extractBlockCandidates, timeAgo } from "../lib/sources.ts";
import { DEAL_TIER_META } from "../../../shared/deal-tier.ts";
import { formatDealChannelLabel, formatDealPlatformLabels } from "../../../shared/deal-facets.ts";
import type { TierPrefMatchType } from "../../../shared/tier-engine.ts";
import type { AffiliateConvertResponse } from "../../../shared/affiliate.ts";
import type { AiFeedbackAction, DealTier, Item, ItemPriceComparison } from "../types.ts";
import { ItemClassificationEditor, type ClassificationPatch } from "./ItemClassificationEditor.tsx";
import { t } from "../lib/i18n.ts";
import { useNow } from "../lib/clock.ts";

/** 相对时间：订阅共享时钟，只有这一小块每 30 秒重渲染。 */
export function RelativeTime({ iso, className = "" }: { iso: string | null | undefined; className?: string }) {
  useNow();
  return <span className={className}>{timeAgo(iso)}</span>;
}

/** 记录外链点击行为信号（keepalive 保证页面跳走也能稳定落库；未登录访客由服务端静默忽略）。 */
function trackItemOpen(itemId: number): void {
  fetch("/api/tier/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemId, eventType: "open_url" }),
    keepalive: true,
  }).catch(() => {});
}

function formatDrawerDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.replace("T", " ").slice(0, 19);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const URL_SPLIT_RE = /(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/g;

/** 将纯文本快照中的 http(s) 链接自动渲染为可点击外链，保留原有换行 */
function RichDealText({ text }: { text: string }) {
  const parts = text.split(URL_SPLIT_RE);
  return (
    <>
      {parts.map((part, idx) => {
        if (idx % 2 === 1 && /^https?:\/\//i.test(part)) {
          const clean = part.replace(/[),.;:!?]+$/, "");
          const trail = part.slice(clean.length);
          return (
            <span key={idx}>
              <a
                href={clean}
                target="_blank"
                rel="noreferrer noopener"
                className="break-all font-medium text-accent underline decoration-accent/35 underline-offset-2 transition-colors hover:decoration-accent focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {clean}
              </a>
              {trail}
            </span>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </>
  );
}

export function CodeChip({ code, onCopy }: { code: string; onCopy: (code: string) => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onCopy(code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      className={
        "inline-flex max-w-[46vw] items-center gap-1 truncate rounded px-2 py-1 font-mono text-[11px] font-semibold transition-colors sm:max-w-none sm:py-0.5 " +
        (copied
          ? "bg-deal-subtle text-deal"
          : "bg-code-subtle text-code hover:bg-code-border/70")
      }
      title={t("点击复制兑换码")}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {code}
    </button>
  );
}

function PriceBadge({ item, inline = false }: { item: Item; inline?: boolean }) {
  if (item.is_free === 1 || item.price === 0) {
    return inline ? (
      <span className="shrink-0 text-[12px] font-semibold text-deal">{t("免费")}</span>
    ) : (
      <span className="inline-flex items-center rounded bg-deal-subtle px-1.5 py-0.5 text-[11px] font-semibold text-deal">
        {t("免费")}
      </span>
    );
  }
  if (typeof item.price === "number" && item.price > 0) {
    const label = item.price < 1 ? t("<1 元") : t("{n} 元内", { n: Math.round(item.price) });
    return inline ? (
      <span className="shrink-0 text-[12px] font-semibold text-accent">{label}</span>
    ) : (
      <span className="inline-flex items-center rounded bg-brand-subtle px-1.5 py-0.5 text-[11px] font-semibold text-accent">
        {label}
      </span>
    );
  }
  return null;
}

const OBTAIN_STYLE: Record<string, string> = {
  conditional: "bg-code-subtle text-code",
  lottery: "bg-purple-50 text-purple-700",
  trial: "bg-sky-50 text-sky-700",
  promo: "bg-ink-100 text-ink-600",
  paid: "bg-ink-100 text-ink-600",
};

const OBTAIN_TEXT: Record<string, string> = {
  conditional: "text-code",
  lottery: "text-purple-700",
  trial: "text-sky-700",
  promo: "text-ink-500",
  paid: "text-ink-500",
};

/** 获取方式徽章：非 free 的一律标出来，避免抽奖/试用/推广混进「完全白嫖」。 */
const KIND_STYLE: Record<string, string> = {
  deal: "bg-code-subtle text-code",
  opensource: "bg-deal-subtle text-deal",
  news: "bg-rose-50 text-rose-700",
  info: "bg-sky-50 text-sky-700",
};

function KindBadge({ kind, category, inline = false }: { kind: string | null | undefined; category?: string | null; inline?: boolean }) {
  if (!kind || kind === "freebie" || kind === "noise") return null;
  // 网盘/网课资源本身是「资源分享」，分类标签已经说清内容性质；
  // kind 五类里没有资源形态，AI 只能落 info，再挂「行业资讯」就和「网盘资源」自相矛盾了
  if ((category === "pan" || category === "course") && (kind === "info" || kind === "news")) return null;
  const label = KIND_LABEL[kind];
  if (!label) return null;
  if (inline) {
    return (
      <span className={"shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium " + (KIND_STYLE[kind] ?? "bg-ink-100 text-ink-600")}>
        {t(label)}
      </span>
    );
  }
  return (
    <span className={"inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium " + (KIND_STYLE[kind] ?? "bg-ink-100 text-ink-600")}>
      {t(label)}
    </span>
  );
}

function ObtainBadge({ obtain, inline = false }: { obtain: string | null | undefined; inline?: boolean }) {
  const mode = obtain ?? "free";
  if (mode === "free") return null;
  if (inline) {
    return (
      <span
        className={"shrink-0 text-[12px] font-semibold " + (OBTAIN_TEXT[mode] ?? OBTAIN_TEXT.promo)}
        title={t(OBTAIN_HINT[mode] ?? "")}
      >
        {t(OBTAIN_LABEL[mode] ?? mode)}
      </span>
    );
  }
  return (
    <span
      className={"inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium " + (OBTAIN_STYLE[mode] ?? OBTAIN_STYLE.promo)}
      title={t(OBTAIN_HINT[mode] ?? "")}
    >
      {t(OBTAIN_LABEL[mode] ?? mode)}
    </span>
  );
}

const SOURCE_TONES = [
  "bg-[#4338ca]",
  "bg-[#047857]",
  "bg-[#b45309]",
  "bg-[#be123c]",
  "bg-[#64748b]",
] as const;

/** 同一来源恒定同色，431 条列表靠色块做视觉锚点。 */
function sourceTone(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return SOURCE_TONES[hash % SOURCE_TONES.length]!;
}

function MetaSep({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={"text-ink-300 " + className}>·</span>;
}

function AiQualityBadge({ item }: { item: Item }) {
  if (item.ai?.keep === false) {
    const isHuman = item.ai.humanAction === "override_reject";
    const reason = item.ai.humanReason || item.ai.reason || "";
    return (
      <span
        className={
          "inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.2 text-[10.5px] font-semibold " +
          (isHuman
            ? "border-alert-border bg-alert-subtle text-alert"
            : "border-alert-border/60 bg-alert-subtle/60 text-alert")
        }
        title={reason ? `${isHuman ? "人工误放拦截" : "AI 自动拦截"}：${reason}` : (isHuman ? "人工误放拦截" : "AI 自动拦截")}
      >
        {isHuman ? "🚫 人工拦截" : "🤖 AI 拦截"}
      </span>
    );
  }
  if (item.category !== "offline") return null;
  const q = item.ai?.quality ?? item.ai_quality;
  const tr = item.tierResolution;
  const tier: DealTier | null =
    tr?.effectiveTier ??
    item.deal_tier ??
    item.ai?.tier ??
    (typeof q === "number" ? (q >= 4 ? "high" : q >= 3 ? "daily" : null) : null);
  if (!tier) return null;
  const isPersonal = tr?.source === "user_item" || tr?.source === "user_pref";
  const style =
    tier === "urgent"
      ? "bg-alert-subtle text-alert border-alert-border/80 font-semibold"
      : tier === "high"
        ? "bg-deal-subtle text-deal border-deal-border/70 font-medium"
        : "bg-ink-100 text-ink-600 border-ink-200";
  const label =
    tier === "urgent"
      ? "🚨 紧急神车"
      : tier === "high"
        ? `🔥 高价值${typeof q === "number" && q >= 4 ? ` ${q}★` : ""}`
        : "💙 日常羊毛";
  const meta = DEAL_TIER_META[tier];
  const tip = [
    `${meta.priority} ${meta.label}（${meta.pushHint}）`,
    tr ? `裁决来源：${tr.sourceLabel}${tr.matchedRule ? ` [${tr.matchedRule}]` : ""}` : "",
    item.ai?.reason ? `AI 依据：${item.ai.reason}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      className={"inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.2 text-[10.5px] " + style}
      title={tip}
    >
      {label}
      {isPersonal && <span className="ml-0.5 text-[9.5px] opacity-80">·自选</span>}
    </span>
  );
}

function PriceSignalBadge({ item }: { item: Item }) {
  if (item.ai?.keep === false) return null;
  if (item.price_signal !== "record_low" && item.price_signal !== "great_deal") return null;
  const isLow = item.price_signal === "record_low";
  const unitHint =
    typeof item.unit_price === "number" && item.price_unit
      ? `（折合 ¥${item.unit_price}/${item.price_unit}）`
      : "";
  return (
    <span
      className={
        "inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.2 text-[10.5px] font-semibold " +
        (isLow
          ? "border-code-border bg-code-subtle text-code"
          : "border-deal-border/70 bg-deal-subtle text-deal")
      }
      title={isLow ? `破历史低价${unitHint}` : `低于近 90 天均价 15%+${unitHint}`}
    >
      <TrendingDown size={10} />
      {isLow ? "破史低" : "低于均价"}
    </span>
  );
}

/** 默认的精致紧凑列表行：在纯白面板里用 1px 细线分隔，扫货效率最高。 */
export function CompactRow({
  item,
  sourceName,
  selected,
  onPatch,
  onOpen,
  onQuickBlock,
  onToggleRelated,
  expanded,
  onCopyCode,
  onAffiliateCopy,
  onQuickRestore,
  showSummary = false,
}: {
  item: Item;
  sourceName: (id: string) => string;
  selected?: boolean;
  onPatch: (id: number, body: Record<string, unknown>) => void;
  onOpen: (item: Item) => void;
  onQuickBlock: (item: Item) => void;
  onCopyCode: (code: string) => void;
  onAffiliateCopy?: (item: Item) => void;
  /** 仅管理员在「已拦截」视图可见：一键误杀放行 */
  onQuickRestore?: (item: Item) => void;
  /** 合并组：展开/收起同福利的其他来源 */
  onToggleRelated?: (id: number) => void;
  expanded?: boolean;
  showSummary?: boolean;
}) {
  const exp = expiresLabel(item.expires_at);
  const codes = Array.isArray(item.codes) ? item.codes : [];
  const matched = Array.isArray(item.matched) ? item.matched : [];
  const aiRejected = item.ai?.keep === false;
  const isHumanRejected = aiRejected && item.ai?.humanAction === "override_reject";
  const isOffline = item.category === "offline";
  const showPrice = item.kind !== "news" && item.kind !== "info";
  const topPick = !item.read && !aiRejected && ((item.ai?.quality ?? item.ai_quality ?? 0) >= 5 || item.score >= 88);
  const name = sourceName(item.source_id);
  const displaySourceName = isOffline ? name.replace(/\s*·\s*实物福利$/, "") : name;
  const rawCategoryLabel = categoryLabelForKind(item.category, item.kind);
  const categoryLabel = t(rawCategoryLabel);
  // 「其它 / 其它资讯」是兜底分类，挂在每一行上只会制造噪音；实物福利频道本身即实物，不再重复输出
  const showCategory = !isOffline && rawCategoryLabel !== "其它" && rawCategoryLabel !== "其它资讯";
  const dealPlatforms = isOffline ? formatDealPlatformLabels(item.deal_platform) : [];
  const dealChannel = isOffline ? formatDealChannelLabel(item.deal_channel) : null;
  const aiTip = [
    item.ai?.reason ?? "",
    item.ai?.model ? `模型：${item.ai.model}` : "",
    typeof item.ai?.confidence === "number" ? `信心 ${item.ai.confidence}/5` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      onClick={() => onOpen(item)}
      data-read={item.read}
      className={
        "resource-row group grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 border-b border-ink-100 pr-3 pl-3 transition-colors last:border-b-0 sm:flex sm:items-center sm:gap-x-3 sm:gap-y-0 sm:pr-5 sm:pl-5 " +
        (isOffline ? "py-2 sm:py-2.5 " : "py-3 sm:py-3 ") +
        (selected ? "bg-surface-hover " : "hover:bg-surface-hover ") +
        (aiRejected
          ? "shadow-[inset_3px_0_0_0_var(--color-alert)] bg-alert-subtle/15 "
          : topPick
            ? "shadow-[inset_2px_0_0_0_var(--color-deal)] "
            : "")
      }
    >
      {/* 未读圆点 + 纯数字评分 */}
      <div className="flex shrink-0 items-center gap-2 pt-0.5 sm:pt-0">
        <span
          className={
            "h-[7px] w-[7px] rounded-full " +
            (item.read ? "border border-ink-300 bg-transparent" : "bg-accent-solid")
          }
          title={item.read ? t("已读") : t("未读")}
        />
        <span
          className={
            "w-6 text-right font-mono text-[12px] font-semibold tabular-nums " +
            (item.score >= 70
              ? "text-deal"
              : item.score >= 45
                ? "text-ink-700"
                : "text-ink-400")
          }
          title={t("综合评分")}
        >
          {Math.round(item.score)}
        </span>
      </div>

      {/* 主信息 */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onOpen(item); }}
            className={
              "row-title text-left [overflow-wrap:anywhere] text-[14px] leading-snug font-medium transition-colors group-hover:text-accent " +
              (aiRejected ? "text-ink-700" : "text-ink-950")
            }
          >
            {item.title}
          </button>
          <span className="flex flex-wrap items-center gap-1 sm:contents">
            <AiQualityBadge item={item} />
            <PriceSignalBadge item={item} />
            {!isOffline && <KindBadge kind={item.kind} category={item.category} inline />}
            {showPrice && <PriceBadge item={item} inline />}
            {showPrice && <ObtainBadge obtain={item.obtain} inline />}
          </span>
          {!isOffline && matched.length > 0 && (
            <span className="rounded bg-code-subtle px-1.5 py-0.5 text-[11px] font-medium text-code">
              {t("命中：")}{matched.join("/")}
            </span>
          )}
          {!isOffline && (item.dupCount ?? 1) > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleRelated?.(item.id);
              }}
              title={t("同一福利被多个源报道，点击看全部来源")}
              className="rounded bg-brand-subtle px-1.5 py-0.5 text-[11px] font-medium text-accent hover:bg-ink-200/70"
            >
              {expanded ? t("收起") : t("{n} 个来源", { n: item.dupCount ?? 1 })}
            </button>
          )}
          {item.blockedBy && (
            <span className="rounded bg-alert-subtle px-1.5 py-0.5 text-[11px] text-alert">
              {t("屏蔽：")}{item.blockedBy}
            </span>
          )}
        </div>

        {isOffline && !aiRejected ? (
          /* 实物福利高密度第二行：来源/平台/渠道/多源 与 单行 AI 分析同排融合，桌面端严格压缩到 2 行 */
          <div className="row-meta mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] leading-tight text-ink-500 sm:flex-nowrap">
            <div className="flex shrink-0 items-center gap-1">
              <span className="max-w-[110px] truncate font-medium text-ink-700" title={name}>
                {displaySourceName}
              </span>
              {dealPlatforms.slice(0, 2).map((pl) => (
                <span
                  key={pl}
                  className="shrink-0 rounded border border-ink-200/80 bg-surface px-1 py-0 text-[10.5px] font-medium text-ink-600"
                >
                  {pl}
                </span>
              ))}
              {dealChannel && !displaySourceName.includes(dealChannel) && (
                <span className="hidden shrink-0 rounded bg-ink-100 px-1 py-0 text-[10.5px] text-ink-500 sm:inline-block">
                  {dealChannel}
                </span>
              )}
              {item.kind && item.kind !== "deal" && <KindBadge kind={item.kind} category={item.category} inline />}
              {(item.dupCount ?? 1) > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleRelated?.(item.id);
                  }}
                  title={t("同一福利被多个源报道，点击看全部来源")}
                  className="shrink-0 rounded bg-brand-subtle px-1.5 py-0 text-[10.5px] font-medium text-accent hover:bg-ink-200/70"
                >
                  {expanded ? t("收起") : t("{n} 个来源", { n: item.dupCount ?? 1 })}
                </button>
              )}
              {matched.length > 0 && (
                <span className="hidden shrink-0 rounded bg-code-subtle px-1 py-0 text-[10.5px] font-medium text-code md:inline-block">
                  {matched[0]}
                </span>
              )}
              {exp && (
                <span className={"shrink-0 " + (exp.urgent ? "font-medium text-code" : "text-ink-500")}>
                  · {exp.text}
                </span>
              )}
              <span className="shrink-0 tabular-nums text-ink-400 sm:hidden">
                · <RelativeTime iso={item.published_at ?? item.first_seen_at} />
              </span>
            </div>
            {showSummary && item.ai?.reason && (
              <div
                title={aiTip}
                className="row-summary flex min-w-0 flex-1 items-center gap-1 text-[11.5px] text-ink-500"
              >
                <span className="shrink-0 text-ink-300" aria-hidden="true">·</span>
                <Sparkles size={11} className="shrink-0 text-deal/85" aria-hidden="true" />
                <span className="min-w-0 truncate">{item.ai.reason}</span>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="row-meta mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-ink-500">
              <span className="max-w-[45%] truncate font-medium text-ink-700">{displaySourceName}</span>
              {showCategory && (
                <>
                  <MetaSep />
                  <span className="max-w-[40%] truncate">{categoryLabel}</span>
                </>
              )}
              {exp && (
                <>
                  <MetaSep />
                  <span className={"shrink-0 " + (exp.urgent ? "font-medium text-code" : "text-ink-500")}>
                    {exp.text}
                  </span>
                </>
              )}
              <MetaSep className="sm:hidden" />
              <span className="shrink-0 tabular-nums text-ink-400 sm:hidden">
                <RelativeTime iso={item.published_at ?? item.first_seen_at} />
              </span>
            </div>
            {aiRejected ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] leading-relaxed text-ink-600">
                <span className="inline-flex items-center gap-1 text-alert">
                  <ShieldAlert size={11} className="shrink-0" />
                  <span className="font-medium">
                    {isHumanRejected
                      ? (item.ai?.humanReason ? `拦截理由：${item.ai.humanReason}` : "管理员手动误放拦截")
                      : (item.ai?.reason ? `拦截原因：${item.ai.reason}` : "AI 判定低质 / 非目标福利")}
                  </span>
                </span>
                {isHumanRejected && item.ai?.reason && item.ai.reason !== item.ai.humanReason && (
                  <span className="truncate text-ink-400">· 原 AI：{item.ai.reason}</span>
                )}
                {item.ai?.model && (
                  <span className="rounded bg-ink-100 px-1.5 py-0.2 font-mono text-[10.5px] text-ink-500">
                    {item.ai.model}
                  </span>
                )}
                {typeof item.ai?.confidence === "number" && (
                  <span className="font-mono text-[10.5px] text-ink-400">信心 {item.ai.confidence}/5</span>
                )}
                {(item.ai?.humanReviewedAt || item.ai_reviewed_at) && (
                  <span className="text-[11px] text-ink-400">
                    · 拦截于 <RelativeTime iso={(item.ai?.humanReviewedAt ?? item.ai_reviewed_at)!} />
                  </span>
                )}
              </div>
            ) : showSummary && item.ai?.reason ? (
              <p title={aiTip} className="row-summary mt-1 flex items-center gap-1 text-[12px] leading-relaxed text-ink-500">
                <Sparkles size={11} className="shrink-0 text-accent/80" />
                <span className="min-w-0 truncate">{item.ai.reason}</span>
              </p>
            ) : null}
          </>
        )}
      </div>

      {/* 右端：兑换码 & 快捷操作 & 相对时间 */}
      <div
        className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1 sm:w-auto sm:shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {codes.slice(0, 2).map((code) => (
            <CodeChip key={code} code={code} onCopy={onCopyCode} />
          ))}
        </div>
        <div className="row-actions ml-auto flex shrink-0 items-center gap-0.5 sm:ml-1">
          {aiRejected && onQuickRestore && (
            <button
              type="button"
              onClick={() => onQuickRestore(item)}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-deal-border bg-deal-subtle px-2 py-1 text-[11px] font-medium text-deal transition-opacity hover:opacity-90"
              title={t("误杀放行并恢复到列表（同时教给 AI）")}
            >
              <ThumbsUp size={11} />
              {t("放行")}
            </button>
          )}
          <span className="flex items-center gap-0.5 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:focus-within:opacity-100">
          {onAffiliateCopy && (
            <button
              type="button"
              onClick={() => onAffiliateCopy(item)}
              className="rounded-md p-2 text-ink-400 transition-colors hover:bg-brand-subtle hover:text-accent sm:p-1.5"
              title={t("一键转链并复制发单文案")}
            >
              <Link2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onQuickBlock(item)}
            className="rounded-md p-2 text-ink-400 transition-colors hover:bg-alert-subtle hover:text-alert sm:p-1.5"
            title={t("加入屏蔽词 / 屏蔽")}
          >
            <Ban size={14} />
          </button>
          <button
            type="button"
            onClick={() => onPatch(item.id, { status: item.status === "ignored" ? "active" : "ignored" })}
            className="rounded-md p-2 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-800 sm:p-1.5"
            title={item.status === "ignored" ? t("恢复到列表") : t("不想看，从列表移除（可在「已关闭」找回）")}
          >
            {item.status === "ignored" ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          </span>
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer noopener"
            onClick={() => {
              trackItemOpen(item.id);
              if (!item.read) onPatch(item.id, { read: true });
            }}
            className="rounded-md p-2 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-950 sm:p-1.5"
            title={t("新标签打开原帖")}
          >
            <ArrowUpRight size={15} />
          </a>
        </div>
        <span className="hidden w-[72px] shrink-0 whitespace-nowrap text-right font-mono text-[12px] tabular-nums text-ink-400 sm:inline-block">
          <RelativeTime iso={item.published_at ?? item.first_seen_at} />
        </span>
      </div>
    </div>
  );
}

function CoverImage({
  src,
  className = "",
  children,
}: {
  src: string | null | undefined;
  className?: string;
  children?: React.ReactNode;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src || broken) return null;
  return (
    <div className={"relative overflow-hidden bg-ink-100 " + className}>
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
      />
      {children}
    </div>
  );
}

/** 网格卡片视图（支持 2列 / 3列与封面图，无图条目保持紧凑纯文字卡片） */
export function ItemCard({
  item,
  sourceName,
  onPatch,
  onOpen,
  onQuickBlock,
  onCopyCode,
  onAffiliateCopy,
  onQuickRestore,
  onToggleRelated,
  expanded,
  relatedItems,
}: {
  item: Item;
  sourceName: (id: string) => string;
  onPatch: (id: number, body: Record<string, unknown>) => void;
  onOpen: (item: Item) => void;
  onQuickBlock: (item: Item) => void;
  onCopyCode: (code: string) => void;
  onAffiliateCopy?: (item: Item) => void;
  onQuickRestore?: (item: Item) => void;
  onToggleRelated?: (id: number) => void;
  expanded?: boolean;
  relatedItems?: (Item & { sourceName?: string })[];
}) {
  const isOffline = item.category === "offline";
  const exp = expiresLabel(item.expires_at);
  const codes = Array.isArray(item.codes) ? item.codes : [];
  const matched = Array.isArray(item.matched) ? item.matched : [];
  const aiRejected = item.ai?.keep === false;
  const isHumanRejected = aiRejected && item.ai?.humanAction === "override_reject";
  const [imgBroken, setImgBroken] = useState(false);
  useEffect(() => {
    setImgBroken(false);
  }, [item.image_url]);
  const hasImage = Boolean(item.image_url && !imgBroken);

  return (
    <article
      onClick={() => onOpen(item)}
      className={
        "panel group flex h-full cursor-pointer flex-col overflow-hidden transition-all hover:border-ink-300 hover:shadow-sm " +
        (aiRejected ? "border-alert-border/60 bg-alert-subtle/10 " : "") +
        (item.read ? "opacity-65 hover:opacity-100" : "")
      }
    >
      {hasImage && (
        <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-ink-100 bg-ink-100">
          <img
            src={item.image_url!}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgBroken(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <span
            className={
              "absolute top-2.5 right-2.5 rounded-md px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums backdrop-blur-sm " +
              (item.score >= 70 ? "bg-deal-solid text-on-solid" : "bg-overlay text-white")
            }
          >
            {Math.round(item.score)}
          </span>
        </div>
      )}

      <div className="flex flex-1 flex-col p-3.5 sm:p-4">
        <div className="mb-1.5 flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-ink-500">
            <span
              className={
                "h-[6px] w-[6px] shrink-0 rounded-full " +
                (item.read ? "border border-ink-300 bg-transparent" : "bg-accent-solid")
              }
              title={item.read ? t("已读") : t("未读")}
            />
            <span className="truncate font-medium text-ink-700">{sourceName(item.source_id)}</span>
            {item.category && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t(categoryLabelForKind(item.category, item.kind))}</span>
              </>
            )}
            <AiQualityBadge item={item} />
            {item.category === "offline" &&
              formatDealPlatformLabels(item.deal_platform).map((pl) => (
                <span
                  key={pl}
                  className="inline-flex items-center rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-ink-600"
                >
                  {pl}
                </span>
              ))}
            {item.category === "offline" && formatDealChannelLabel(item.deal_channel) && (
              <span className="inline-flex items-center rounded bg-ink-100 px-1.5 py-0.5 text-[10.5px] text-ink-500">
                {formatDealChannelLabel(item.deal_channel)}
              </span>
            )}
            <KindBadge kind={item.kind} category={item.category} />
            {item.kind !== "news" && item.kind !== "info" && <PriceBadge item={item} />}
            {item.kind !== "news" && item.kind !== "info" && <ObtainBadge obtain={item.obtain} />}
          </div>
          {!hasImage && (
            <span
              className={
                "shrink-0 rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[12px] font-semibold tabular-nums " +
                (item.score >= 70 ? "text-deal" : "text-ink-600")
              }
            >
              {Math.round(item.score)}
            </span>
          )}
        </div>

        <h3
          className={
            "line-clamp-2 text-[14px] leading-snug font-semibold transition-colors group-hover:text-accent " +
            (aiRejected ? "text-ink-700" : "text-ink-950")
          }
        >
          {item.title}
        </h3>

        {isOffline && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-ink-500">
            <span
              className="inline-flex items-center gap-1 font-mono text-ink-700 tabular-nums"
              title={`${t("发布时间")}: ${formatDrawerDateTime(item.published_at ?? item.first_seen_at)}`}
            >
              <Clock3 size={11} className="text-accent" aria-hidden="true" />
              {formatDrawerDateTime(item.published_at ?? item.first_seen_at).slice(5)}
            </span>
            <RelativeTime
              iso={item.published_at ?? item.first_seen_at}
              className="rounded bg-brand-subtle px-1.5 py-0.2 text-[10.5px] font-medium text-accent tabular-nums"
            />
            {exp && (
              <span className={"inline-flex items-center gap-1 truncate " + (exp.urgent ? "font-medium text-code" : "text-ink-500")}>
                · {exp.text}
              </span>
            )}
          </div>
        )}

        {aiRejected && (
          <div className={(isOffline ? "mt-2" : "mt-1.5") + " rounded-md border border-alert-border/40 bg-alert-subtle/40 px-2 py-1.5 text-[11.5px] leading-relaxed text-ink-700"}>
            <div className="flex items-start gap-1 text-alert">
              <ShieldAlert size={12} className="mt-0.5 shrink-0" />
              <span className="line-clamp-2 font-medium">
                {isHumanRejected
                  ? (item.ai?.humanReason ? `拦截理由：${item.ai.humanReason}` : "管理员手动误放拦截")
                  : (item.ai?.reason ? `拦截原因：${item.ai.reason}` : "AI 判定低质 / 非目标福利")}
              </span>
            </div>
            {(item.ai?.model || item.ai?.humanReviewedAt || item.ai_reviewed_at) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-500">
                {item.ai?.model && <span className="font-mono">{item.ai.model}</span>}
                {(item.ai?.humanReviewedAt || item.ai_reviewed_at) && (
                  <span>
                    · 拦截于 <RelativeTime iso={(item.ai?.humanReviewedAt ?? item.ai_reviewed_at)!} />
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {item.summary && (
          <p className={(isOffline ? "mt-2" : "mt-1.5") + " line-clamp-2 text-[13px] leading-relaxed text-ink-600"}>{item.summary}</p>
        )}

        {(matched.length > 0 || codes.length > 0 || item.ai?.reason || (item.dupCount ?? 1) > 1) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]" onClick={(e) => e.stopPropagation()}>
            {matched.length > 0 && (
              <span className="rounded bg-code-subtle px-1.5 py-0.5 font-medium text-code">
                {t("命中：")}{matched.join("/")}
              </span>
            )}
            {codes.slice(0, 2).map((code) => (
              <CodeChip key={code} code={code} onCopy={onCopyCode} />
            ))}
            {(item.dupCount ?? 1) > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleRelated?.(item.id);
                }}
                title={t("同一福利被多个源报道，点击看全部来源")}
                className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent hover:bg-ink-200/70"
              >
                {expanded ? t("收起") : t("{n} 个来源", { n: item.dupCount ?? 1 })}
              </button>
            )}
            {item.ai?.reason && (
              <span className={"line-clamp-1 " + (item.ai.keep === false ? "text-ink-400" : "text-deal")}>
                {item.ai.reason}
              </span>
            )}
          </div>
        )}

        <div
          className={"mt-auto flex items-center gap-2 border-t border-ink-100 pt-2.5 text-[12px] text-ink-400 " + (isOffline ? "justify-end" : "justify-between")}
          onClick={(e) => e.stopPropagation()}
        >
          {!isOffline && (
            <div className="flex min-w-0 items-center gap-2">
              <span className="tabular-nums"><RelativeTime iso={item.published_at ?? item.first_seen_at} /></span>
              {exp && (
                <span className={"inline-flex items-center gap-1 truncate " + (exp.urgent ? "font-medium text-code" : "")}>
                  <Clock3 size={11} /> {exp.text}
                </span>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            {aiRejected && onQuickRestore && (
              <button
                type="button"
                onClick={() => onQuickRestore(item)}
                className="mr-1 inline-flex items-center gap-1 rounded-md border border-deal-border bg-deal-subtle px-2 py-1 text-[11px] font-medium text-deal hover:opacity-90"
                title={t("误杀放行并恢复到列表")}
              >
                <ThumbsUp size={11} />
                {t("放行")}
              </button>
            )}
            {onAffiliateCopy && (
              <button
                type="button"
                onClick={() => onAffiliateCopy(item)}
                className="rounded-md p-1.5 text-ink-400 hover:bg-brand-subtle hover:text-accent"
                title={t("一键转链并复制发单文案")}
              >
                <Link2 size={14} />
              </button>
            )}
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
              onClick={() => {
                trackItemOpen(item.id);
                if (!item.read) onPatch(item.id, { read: true });
              }}
              className="rounded-md p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-950"
              title={t("打开原文")}
            >
              <ArrowUpRight size={14} />
            </a>
            <button
              type="button"
              onClick={() => onPatch(item.id, { starred: !item.starred })}
              className={
                "rounded-md p-1.5 hover:bg-ink-100 " +
                (item.starred ? "text-code" : "text-ink-400 hover:text-ink-800")
              }
              title={item.starred ? t("取消收藏") : t("收藏")}
            >
              <Star size={14} fill={item.starred ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              onClick={() => onQuickBlock(item)}
              className="rounded-md p-1.5 text-ink-400 hover:bg-alert-subtle hover:text-alert"
              title={t("屏蔽")}
            >
              <Ban size={14} />
            </button>
            <button
              type="button"
              onClick={() => onPatch(item.id, { status: item.status === "ignored" ? "active" : "ignored" })}
              className="rounded-md p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-800"
              title={item.status === "ignored" ? t("恢复到列表") : t("不想看，从列表移除（可在「已关闭」找回）")}
            >
              <EyeOff size={14} />
            </button>
          </div>
        </div>

        {expanded && relatedItems && relatedItems.length > 0 && (
          <div
            className="pop-enter mt-2.5 rounded-lg border border-ink-100 bg-surface-hover p-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 text-[11px] font-medium text-ink-500">
              {t("其他 {n} 条来源报道", { n: relatedItems.length })}
            </div>
            <ul className="space-y-1">
              {relatedItems.map((r) => (
                <li key={r.id} className="flex items-center gap-2 text-[12px]">
                  <span className="w-20 shrink-0 truncate text-ink-500">{r.sourceName ?? r.source_id}</span>
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate text-ink-700 hover:text-accent hover:underline"
                  >
                    {r.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </article>
  );
}

/** 右侧滑出详情抽屉（按 Esc 关闭，↑/↓ 可在列表上下切换） */
export function ItemDetailDrawer({
  item,
  sourceName,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onPatch,
  onQuickBlock,
  onCopyCode,
  loading = false,
  error = null,
  onRetry,
  onClassificationSave,
  onAiFeedback,
  onOpenAffiliateConfig,
  onUserTierSet,
  onUserTierClear,
  onSaveTierPref,
  onAdminTierSet,
  onAdminTierClear,
  onOpenTierPreferences,
}: {
  item: Item;
  sourceName: (id: string) => string;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onPatch: (id: number, body: Record<string, unknown>) => void;
  onQuickBlock: (item: Item) => void;
  onCopyCode: (code: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onClassificationSave?: (id: number, patch: ClassificationPatch) => Promise<void>;
  onAiFeedback?: (payload: {
    itemId: number;
    action: AiFeedbackAction;
    reason?: string;
    category?: string;
    kind?: string;
    quality?: number;
    tier?: DealTier;
  }) => Promise<void>;
  onOpenAffiliateConfig?: () => void;
  onUserTierSet?: (itemId: number, tier: DealTier) => Promise<void>;
  onUserTierClear?: (itemId: number) => Promise<void>;
  onSaveTierPref?: (payload: { matchType: TierPrefMatchType; matchValue: string; targetTier: DealTier }) => Promise<void>;
  onAdminTierSet?: (itemId: number, tier: DealTier) => Promise<void>;
  onAdminTierClear?: (itemId: number) => Promise<void>;
  onOpenTierPreferences?: () => void;
}) {
  const isOffline = item.category === "offline";
  const exp = expiresLabel(item.expires_at);
  const codes = Array.isArray(item.codes) ? item.codes : [];
  const dialogRef = useRef<HTMLElement | null>(null);
  const hasAdminTier = Boolean(onAdminTierSet);
  const [fbReason, setFbReason] = useState("");
  const [fbBusy, setFbBusy] = useState<AiFeedbackAction | null>(null);
  const [tierBusy, setTierBusy] = useState(false);
  // 管理员默认直接选中「全站」，普通用户固定「仅自己」
  const [tierTargetScope, setTierTargetScope] = useState<"mine" | "site">(() => (hasAdminTier ? "site" : "mine"));
  const [prefOpen, setPrefOpen] = useState(false);
  const [prefType, setPrefType] = useState<TierPrefMatchType>("keyword");
  const [prefValue, setPrefValue] = useState("");
  const [prefTier, setPrefTier] = useState<DealTier>("high");
  const [priceCmp, setPriceCmp] = useState<ItemPriceComparison | null>(null);
  const [priceBusyId, setPriceBusyId] = useState<number | null>(null);
  const [affLoading, setAffLoading] = useState(false);
  const [affError, setAffError] = useState<string | null>(null);
  const [affResult, setAffResult] = useState<AffiliateConvertResponse | null>(null);
  const [affCopied, setAffCopied] = useState(false);
  const [contentCopied, setContentCopied] = useState(false);
  const runAffiliateConvert = async (bypassCache = false) => {
    setAffLoading(true);
    setAffError(null);
    try {
      const res = await fetch("/api/affiliate/convert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemId: item.id, bypassCache }),
      });
      const data = (await res.json().catch(() => ({}))) as AffiliateConvertResponse & { error?: string };
      if (!res.ok) {
        setAffError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setAffResult(data);
    } catch (err) {
      setAffError(err instanceof Error ? err.message : String(err));
    } finally {
      setAffLoading(false);
    }
  };
  const loadPriceHistory = () => {
    fetch(`/api/items/${item.id}/price-history`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ItemPriceComparison | null) => setPriceCmp(j))
      .catch(() => setPriceCmp(null));
  };
  useEffect(() => {
    setFbReason("");
    setFbBusy(null);
    setTierBusy(false);
    setTierTargetScope(hasAdminTier ? "site" : "mine");
    setPrefOpen(false);
    const candidates = extractBlockCandidates(item.title);
    if (item.product_key) {
      setPrefType("product_key");
      setPrefValue(item.product_key);
    } else if (candidates[0]) {
      setPrefType("keyword");
      setPrefValue(candidates[0]);
    } else {
      setPrefType("keyword");
      setPrefValue("");
    }
    setPrefTier((item.tierResolution?.effectiveTier ?? item.deal_tier ?? "high") as DealTier);
    setPriceCmp(null);
    setAffResult(null);
    setAffError(null);
    setAffCopied(false);
    setContentCopied(false);
    let alive = true;
    fetch(`/api/items/${item.id}/price-history`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ItemPriceComparison | null) => {
        if (alive) setPriceCmp(j);
      })
      .catch(() => {
        if (alive) setPriceCmp(null);
      });
    return () => {
      alive = false;
    };
  }, [item.id, hasAdminTier]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key === "Tab" && dialogRef.current) {
        const controls = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input, select, textarea, [tabindex='0']"));
        const first = controls[0], last = controls[controls.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowUp" && hasPrev) {
        e.preventDefault();
        onPrev();
      }
      if (e.key === "ArrowDown" && hasNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, hasPrev, hasNext, onPrev, onNext]);

  const aiMetaParts = item.ai
    ? [
        item.ai.model ?? "",
        typeof item.ai.confidence === "number" ? `${t("信心")} ${item.ai.confidence}/5` : "",
        item.ai.humanReviewed ? t("已人工复核学习") : "",
      ].filter(Boolean)
    : [];
  const aiMetaTitle = aiMetaParts.join(" · ");
  const aiVerdictBanner = item.ai?.reason ? (
    <div
      className={
        "flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[12px] " +
        (item.ai.keep === false
          ? "border-ink-200 bg-ink-100/70 text-ink-600"
          : "border-deal-border bg-deal-subtle/70 text-deal")
      }
    >
      <span
        tabIndex={aiMetaParts.length > 0 ? 0 : undefined}
        title={aiMetaTitle || undefined}
        aria-label={aiMetaTitle || undefined}
        className={
          "group/aimeta relative inline-flex shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent " +
          (aiMetaParts.length > 0 ? "cursor-help" : "")
        }
      >
        <Sparkles size={14} className={item.ai.keep === false ? "text-ink-500" : "text-deal"} aria-hidden="true" />
        {aiMetaParts.length > 0 && (
          <span
            role="tooltip"
            className="pointer-events-none invisible absolute top-full left-0 z-20 mt-1.5 flex w-max max-w-[260px] flex-wrap items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[11px] font-normal text-ink-800 opacity-0 shadow-md transition-opacity duration-150 group-hover/aimeta:visible group-hover/aimeta:opacity-100 group-focus-within/aimeta:visible group-focus-within/aimeta:opacity-100"
          >
            {item.ai.model && (
              <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-ink-700">{item.ai.model}</span>
            )}
            {typeof item.ai.confidence === "number" && (
              <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-ink-700">
                {t("信心")} {item.ai.confidence}/5
              </span>
            )}
            {item.ai.humanReviewed && (
              <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">
                {t("已人工复核学习")}
              </span>
            )}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1 leading-relaxed">
        <strong>{item.manualClassification ? t("原 AI 说明：") : t("AI 判定：")}</strong>
        {!item.manualClassification &&
          (item.ai.keep === false
            ? t("低价值/水帖 · ")
            : item.kind === "news"
              ? t("重要新闻 · ")
              : item.kind === "info"
                ? t("行业资讯 · ")
                : item.kind === "opensource"
                  ? t("开源项目 · ")
                  : item.kind === "deal"
                    ? t("特价好价 · ")
                    : t("可领取福利 · "))}
        {item.ai.reason}
      </span>
    </div>
  ) : null;

  return (
    <div className="backdrop-enter fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-[1px]" onClick={onClose}>
      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("资源详情")}
        tabIndex={-1}
        className={
          "drawer-enter drawer-shadow outline-none flex h-full w-full flex-col border-ink-200 bg-surface sm:border-l " +
          (isOffline ? "sm:max-w-[520px]" : "sm:max-w-[500px]")
        }
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        {isOffline ? (
          <div className="flex items-center justify-between gap-2 border-b border-ink-200/80 bg-surface px-4 py-2.5 sm:px-5 sm:py-3">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex shrink-0 items-center rounded-lg border border-ink-200 bg-surface-hover/70">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={onPrev}
                  className="-mr-px cursor-pointer rounded-l-lg p-1.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-transparent"
                  title={t("上一条 (↑)")}
                  aria-label={t("上一条")}
                >
                  <ChevronUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={onNext}
                  className="cursor-pointer rounded-r-lg border-l border-ink-200 p-1.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-transparent"
                  title={t("下一条 (↓)")}
                  aria-label={t("下一条")}
                >
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              </div>
              <span className="truncate text-[12px] font-medium text-ink-700">{sourceName(item.source_id)}</span>
              {formatDealPlatformLabels(item.deal_platform).map((pl) => (
                <span
                  key={pl}
                  className="hidden shrink-0 rounded-md border border-ink-200 bg-surface-hover px-1.5 py-0.5 text-[10.5px] font-medium text-ink-600 sm:inline-flex"
                >
                  {pl}
                </span>
              ))}
              {formatDealChannelLabel(item.deal_channel) && (
                <span className="hidden shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 text-[10.5px] text-ink-500 sm:inline-flex">
                  {formatDealChannelLabel(item.deal_channel)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 cursor-pointer rounded-lg p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              title={t("关闭 (Esc)")}
              aria-label={t("关闭")}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3 sm:px-5 sm:py-3.5">
            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-lg border border-ink-200 bg-surface">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={onPrev}
                  className="-mr-px rounded-l-lg p-1.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300 disabled:hover:bg-transparent"
                  title={t("上一条 (↑)")}
                  aria-label={t("上一条")}
                >
                  <ChevronUp size={16} />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={onNext}
                  className="rounded-r-lg border-l border-ink-200 p-1.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300 disabled:hover:bg-transparent"
                  title={t("下一条 (↓)")}
                  aria-label={t("下一条")}
                >
                  <ChevronDown size={16} />
                </button>
              </div>
              <span className="ml-2 text-[12px] text-ink-500">{sourceName(item.source_id)}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
              title={t("关闭 (Esc)")}
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* 内容区 */}
        <div
          className={
            "flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5 " +
            (isOffline ? "scroll-pb-4" : "")
          }
        >
          {loading && <p role="status" className="text-[12px] text-ink-500">{t("正在加载完整正文…")}</p>}
          {error && <div role="alert" className={(isOffline ? "rounded-xl" : "rounded-lg") + " border border-alert-border bg-alert-subtle p-3 text-[12px] text-alert"}>{error} <button type="button" onClick={onRetry} className="ml-2 underline">{t("重试")}</button></div>}

          {isOffline ? (
            <>
              <CoverImage src={item.image_url} className="aspect-[16/9] max-h-[205px] w-full rounded-xl border border-ink-200/80" />

              {/* 头部区：价值信号 + 标题 + Bento 时间卡片 + #关联标签 */}
              <div>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  {item.kind !== "news" && item.kind !== "info" && <PriceBadge item={item} />}
                  <KindBadge kind={item.kind} category={item.category} />
                  {item.category && (
                    <span className="whitespace-nowrap rounded-md bg-brand-subtle px-2 py-0.5 text-[11px] font-medium text-accent">
                      {t(categoryLabelForKind(item.category, item.kind))}
                    </span>
                  )}
                  {item.kind !== "news" && item.kind !== "info" && <ObtainBadge obtain={item.obtain} />}
                  <span
                    className={
                      "ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums " +
                      (item.score >= 70
                        ? "border-deal-border/80 bg-deal-subtle/60 text-deal"
                        : "border-ink-200 bg-surface-hover text-ink-600")
                    }
                    title={t("综合评分")}
                  >
                    {t("评分")} {Math.round(item.score)}
                  </span>
                </div>

                <h2 className="mt-2.5 text-[19px] leading-[1.35] font-bold tracking-[-0.015em] text-ink-950 [text-wrap:balance] sm:text-[20px]">
                  {item.title}
                </h2>

                {/* Swiss Bento 元信息卡：发布/截止突出显示，收录与来源 ID 紧凑归档 */}
                <dl className="mt-3.5 overflow-hidden rounded-xl border border-ink-200 bg-surface-hover/70 text-[12px]">
                  <div className="grid grid-cols-1 divide-y divide-ink-200/70 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                    <div className="px-3.5 py-2.5">
                      <dt className="flex items-center gap-1.5 text-[11px] font-medium text-ink-500">
                        <Clock3 size={12} className="text-accent" aria-hidden="true" />
                        <span>{t("发布时间")}</span>
                      </dt>
                      <dd className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[13px] font-semibold text-ink-950 tabular-nums">
                          {formatDrawerDateTime(item.published_at)}
                        </span>
                        {(item.published_at || item.first_seen_at) && (
                          <RelativeTime
                            iso={item.published_at ?? item.first_seen_at}
                            className="whitespace-nowrap rounded-md border border-brand-border/60 bg-brand-subtle px-1.5 py-0.5 text-[10.5px] font-semibold text-accent"
                          />
                        )}
                      </dd>
                    </div>
                    <div className="px-3.5 py-2.5">
                      <dt className="flex items-center justify-between gap-2 text-[11px] font-medium text-ink-500">
                        <span>{t("截止时间")}</span>
                        {exp && (
                          <span className={"whitespace-nowrap text-[10.5px] font-semibold " + (exp.urgent ? "text-code" : "text-ink-500")}>
                            {exp.text}
                          </span>
                        )}
                      </dt>
                      <dd className={"mt-1 font-mono text-[12.5px] tabular-nums " + (exp?.urgent ? "font-semibold text-code" : "font-medium text-ink-800")}>
                        {formatDrawerDateTime(item.expires_at)}
                      </dd>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-ink-200/70 bg-surface-muted/60 px-3.5 py-2 text-[11px] text-ink-500">
                    {item.tags.length > 0 ? (
                      <>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <div className="inline-flex items-center gap-1">
                            <dt>{t("收录")}</dt>
                            <dd className="font-mono text-ink-700 tabular-nums">{formatDrawerDateTime(item.first_seen_at)}</dd>
                          </div>
                          <span aria-hidden="true" className="text-ink-300">·</span>
                          <dd className="truncate font-mono text-ink-600" title={`${t("来源 ID")}: ${item.source_id}`}>
                            {item.source_id}
                          </dd>
                        </div>
                        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center whitespace-nowrap rounded-md border border-ink-200/80 bg-surface px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-ink-600"
                            >
                              <span className="mr-0.5 text-ink-400" aria-hidden="true">#</span>
                              {tag}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5">
                          <dt>{t("收录时间")}</dt>
                          <dd className="font-mono text-ink-700 tabular-nums">{formatDrawerDateTime(item.first_seen_at)}</dd>
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <dt className="shrink-0">{t("来源 ID")}</dt>
                          <dd className="truncate font-mono text-ink-700">{item.source_id}</dd>
                        </div>
                      </>
                    )}
                  </div>
                </dl>
              </div>

              {/* AI 判定与正文区：简洁单行 AI 判定置顶于正文前，模型与信心悬浮星星展示 */}
              {(aiVerdictBanner || item.summary || (item.content && item.content !== item.summary) || codes.length > 0) && (
                <div className="space-y-4 empty:hidden">
                  {aiVerdictBanner}
                  {item.summary && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
                        {t("摘要")}
                      </div>
                      <p className="border-l-2 border-accent/35 pl-3.5 text-[13.5px] leading-[1.7] whitespace-pre-wrap text-ink-900 [text-wrap:pretty]">
                        <RichDealText text={item.summary} />
                      </p>
                    </div>
                  )}

                  {item.content && item.content !== item.summary && (
                    <div className="overflow-hidden rounded-xl border border-ink-200/90 bg-surface-hover/50">
                      <div className="flex items-center justify-between gap-2 border-b border-ink-200/70 bg-surface-muted/50 px-3.5 py-2">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink-600">
                          <FileText size={12} className="text-ink-400" aria-hidden="true" />
                          {t("正文快照（原帖被删也能留档）")}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(item.content ?? "");
                              setContentCopied(true);
                              window.setTimeout(() => setContentCopied(false), 1600);
                            } catch {
                              /* ignore */
                            }
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ink-200 bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-700 transition-colors hover:bg-ink-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          {contentCopied ? <Check size={11} className="text-deal" aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                          {contentCopied ? t("已复制") : t("复制正文")}
                        </button>
                      </div>
                      <p className="max-h-[260px] overflow-auto px-3.5 py-3 text-[13px] leading-[1.7] whitespace-pre-wrap text-ink-800 [text-wrap:pretty]">
                        <RichDealText text={item.content} />
                      </p>
                    </div>
                  )}

                  {codes.length > 0 && (
                    <div className="rounded-xl border border-code-border bg-code-subtle/60 p-3.5">
                      <div className="mb-2 text-[11.5px] font-semibold text-code">{t("提取到的兑换码（点击复制）")}</div>
                      <div className="flex flex-wrap gap-2">
                        {codes.map((code) => (
                          <CodeChip key={code} code={code} onCopy={onCopyCode} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <CoverImage src={item.image_url} className="aspect-[16/9] w-full rounded-lg border border-ink-100" />
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <KindBadge kind={item.kind} category={item.category} />
                {item.category && (
                  <span className="rounded bg-brand-subtle px-2 py-0.5 font-medium text-accent">
                    {t(categoryLabelForKind(item.category, item.kind))}
                  </span>
                )}
                {item.kind !== "news" && item.kind !== "info" && <PriceBadge item={item} />}
                {item.kind !== "news" && item.kind !== "info" && <ObtainBadge obtain={item.obtain} />}
                <span className="rounded bg-ink-100 px-2 py-0.5 font-mono text-ink-700">
                  {t("评分")} {Math.round(item.score)}
                </span>
                {exp && (
                  <span className={"inline-flex items-center gap-1 " + (exp.urgent ? "font-medium text-code" : "text-ink-500")}>
                    <Clock3 size={11} /> {exp.text}
                  </span>
                )}
              </div>

              <h2 className="text-[17px] leading-snug font-semibold text-ink-950">{item.title}</h2>
              {aiVerdictBanner}
            </>
          )}

          <div className={isOffline ? "space-y-3.5 border-t border-ink-200/70 pt-4 empty:hidden" : "space-y-4 empty:hidden"}>

          {/* M1 · 管理员全站内容质检与 AI 纠偏（附理由纠偏、AI 确认与频道分类锁定，仅管理员可见） */}
          {(onAiFeedback || onClassificationSave) && !loading && !error && (
            <details
              className="rounded-lg border border-ink-200 bg-surface-hover p-3 text-[12px]"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink-900">
                <span className="flex items-center gap-1.5">
                  <ShieldAlert size={13} className="text-accent" />
                  {t("管理员质检与 AI 纠偏（全站准入 / 频道分类）")}
                  {item.manualClassification && (
                    <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-[10.5px] text-accent">
                      {t("分类已锁")}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-normal text-ink-500">{t("仅管真假福利与频道，不干涉个人偏好")}</span>
              </summary>

              <div className="mt-3 space-y-3 border-t border-ink-200/70 pt-3">
                {onAiFeedback && (
                  <div className="space-y-2">
                    <input
                      value={fbReason}
                      onChange={(e) => setFbReason(e.target.value)}
                      placeholder={t("可选：一句话教给 AI（如「虚假返现广告」「纯水帖非福利」）")}
                      className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      {item.ai?.keep !== false ? (
                        <button
                          type="button"
                          disabled={fbBusy !== null}
                          onClick={async () => {
                            setFbBusy("override_reject");
                            try {
                              await onAiFeedback({
                                itemId: item.id,
                                action: "override_reject",
                                reason: fbReason.trim() || undefined,
                              });
                              setFbReason("");
                            } finally {
                              setFbBusy(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-alert-border bg-alert-subtle px-2.5 py-1 text-[12px] font-medium text-alert hover:opacity-90 disabled:opacity-50"
                        >
                          <ThumbsDown size={12} />
                          {fbBusy === "override_reject" ? t("记录中…") : t("误放 → 全站拦截并学习")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={fbBusy !== null}
                          onClick={async () => {
                            setFbBusy("override_keep");
                            try {
                              await onAiFeedback({
                                itemId: item.id,
                                action: "override_keep",
                                reason: fbReason.trim() || undefined,
                              });
                              setFbReason("");
                            } finally {
                              setFbBusy(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-deal-border bg-deal-subtle px-2.5 py-1 text-[12px] font-medium text-deal hover:opacity-90 disabled:opacity-50"
                        >
                          <ThumbsUp size={12} />
                          {fbBusy === "override_keep" ? t("记录中…") : t("误杀 → 全站放行并学习")}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={fbBusy !== null}
                        onClick={async () => {
                          setFbBusy("confirm_ok");
                          try {
                            await onAiFeedback({
                              itemId: item.id,
                              action: "confirm_ok",
                              reason: fbReason.trim() || undefined,
                            });
                            setFbReason("");
                          } finally {
                            setFbBusy(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
                      >
                        <Check size={12} />
                        {fbBusy === "confirm_ok" ? t("确认中…") : t("AI 判得对")}
                      </button>
                    </div>
                  </div>
                )}

                {onClassificationSave && item.manualClassification !== undefined && (
                  <ItemClassificationEditor key={item.id} item={item} onSave={onClassificationSave} />
                )}
              </div>
            </details>
          )}

          {priceCmp?.tracked && (
            <div className="space-y-2.5 rounded-lg border border-ink-200 bg-surface-hover p-3 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium text-ink-900">
                  <TrendingDown size={13} className="text-accent" />
                  <span>{t("历史低价与跨平台比价")}</span>
                  <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-ink-600">
                    {priceCmp.canonicalName} · 元/{priceCmp.unit}
                  </span>
                </div>
                {priceCmp.current.vsAvgPct !== null && (
                  <span
                    className={
                      "rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold " +
                      (priceCmp.current.vsAvgPct <= -15
                        ? "bg-deal-subtle text-deal"
                        : priceCmp.current.vsAvgPct >= 8
                          ? "bg-alert-subtle text-alert"
                          : "bg-ink-100 text-ink-600")
                    }
                  >
                    {priceCmp.current.vsAvgPct < 0
                      ? `比90天均价低 ${Math.abs(priceCmp.current.vsAvgPct)}%`
                      : priceCmp.current.vsAvgPct > 0
                        ? `比90天均价高 ${priceCmp.current.vsAvgPct}%`
                        : "持平90天均价"}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded border border-ink-200/80 bg-surface p-2">
                  <div className="text-[10.5px] text-ink-500">{t("本次折合单价")}</div>
                  <div className="mt-0.5 font-mono text-[13px] font-semibold text-ink-950">
                    {priceCmp.current.unitPrice !== null ? `¥${priceCmp.current.unitPrice}/${priceCmp.unit}` : "—"}
                  </div>
                  <div className="text-[10px] text-ink-400">{priceCmp.current.platformLabel ?? "—"}</div>
                </div>
                <div className="rounded border border-ink-200/80 bg-surface p-2">
                  <div className="text-[10.5px] text-ink-500">{t("历史最低单价")}</div>
                  <div className="mt-0.5 font-mono text-[13px] font-semibold text-deal">
                    {priceCmp.stats.histLowUnitPrice !== null ? `¥${priceCmp.stats.histLowUnitPrice}/${priceCmp.unit}` : "—"}
                  </div>
                  <div className="text-[10px] text-ink-400">
                    {priceCmp.stats.bestPlatformLabel ?? "—"} · {priceCmp.stats.sampleCount}次记录
                  </div>
                </div>
                <div className="rounded border border-ink-200/80 bg-surface p-2">
                  <div className="text-[10.5px] text-ink-500">{t("近90天中位均价")}</div>
                  <div className="mt-0.5 font-mono text-[13px] font-semibold text-ink-900">
                    {priceCmp.stats.avg90dUnitPrice !== null ? `¥${priceCmp.stats.avg90dUnitPrice}/${priceCmp.unit}` : "—"}
                  </div>
                  <div className="text-[10px] text-ink-400">
                    {priceCmp.stats.avg30dUnitPrice !== null ? `30天均 ¥${priceCmp.stats.avg30dUnitPrice}` : "样本积累中"}
                  </div>
                </div>
              </div>

              {priceCmp.byPlatform.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-ink-500">{t("跨平台最低：")}</span>
                  {priceCmp.byPlatform.map((pl) => (
                    <span
                      key={pl.platform}
                      className="rounded border border-ink-200 bg-surface px-2 py-0.5 font-mono text-ink-700"
                    >
                      {pl.label} ¥{pl.minUnitPrice}
                      <span className="ml-1 text-ink-400">({pl.count}条)</span>
                    </span>
                  ))}
                </div>
              )}

              {priceCmp.observations.length > 0 && (
                <div className="space-y-1 border-t border-ink-200/70 pt-2">
                  <div className="text-[11px] text-ink-500">{t("近期价格观测（防定金/小样脏价污染，可标记异常）：")}</div>
                  <div className="max-h-[150px] space-y-1 overflow-auto">
                    {priceCmp.observations.slice(0, 8).map((o) => (
                      <div
                        key={o.id}
                        className={
                          "flex items-center justify-between gap-2 rounded border px-2 py-1 text-[11px] " +
                          (o.isOutlier
                            ? "border-alert-border/50 bg-alert-subtle/30 text-ink-400 line-through"
                            : "border-ink-100 bg-surface text-ink-700")
                        }
                      >
                        <div className="min-w-0 flex-1 truncate">
                          <span className="font-mono font-medium text-ink-900">¥{o.unitPrice}/{o.unit}</span>
                          <span className="mx-1 text-ink-400">·</span>
                          <span>{o.platformLabel}</span>
                          <span className="mx-1 text-ink-400">·</span>
                          <span>{o.promoLabel}</span>
                          <span className="mx-1 text-ink-400">·</span>
                          <span className="font-mono text-ink-400">{o.observedAt.slice(5, 10)}</span>
                        </div>
                        {onAiFeedback && (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={priceBusyId === o.id}
                              onClick={async () => {
                                setPriceBusyId(o.id);
                                try {
                                  await fetch(`/api/prices/observations/${o.id}`, {
                                    method: "PATCH",
                                    headers: { "content-type": "application/json" },
                                    body: JSON.stringify({ isOutlier: !o.isOutlier }),
                                  });
                                  loadPriceHistory();
                                } finally {
                                  setPriceBusyId(null);
                                }
                              }}
                              className="rounded border border-ink-200 px-1.5 py-0.5 text-[10px] text-ink-600 no-underline hover:bg-ink-100"
                            >
                              {o.isOutlier ? t("恢复") : t("标异常")}
                            </button>
                            <button
                              type="button"
                              disabled={priceBusyId === o.id}
                              onClick={async () => {
                                setPriceBusyId(o.id);
                                try {
                                  await fetch(`/api/prices/observations/${o.id}`, { method: "DELETE" });
                                  loadPriceHistory();
                                } finally {
                                  setPriceBusyId(null);
                                }
                              }}
                              title={t("删除此条价格记录")}
                              className="rounded p-0.5 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isOffline && codes.length > 0 && (
            <div className="rounded-lg border border-code-border bg-code-subtle/70 p-3.5">
              <div className="mb-2 text-[12px] font-medium text-code">{t("提取到的兑换码（点击复制）")}</div>
              <div className="flex flex-wrap gap-2">
                {codes.map((code) => (
                  <CodeChip key={code} code={code} onCopy={onCopyCode} />
                ))}
              </div>
            </div>
          )}

          {onOpenAffiliateConfig && !loading && !error && (
            <div className="space-y-2.5 rounded-lg border border-ink-200 bg-surface-hover p-3 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium text-ink-900">
                  <Link2 size={13} className="text-accent" />
                  <span>{t("返利自动转链 & 发单文案")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {onOpenAffiliateConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAffiliateConfig();
                      }}
                      className="rounded border border-ink-200 bg-surface px-2 py-0.5 text-[11px] text-ink-600 hover:bg-ink-100"
                    >
                      {t("折淘客参数")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={affLoading}
                    onClick={() => void runAffiliateConvert(Boolean(affResult))}
                    className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[11.5px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
                  >
                    {affLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                    {affLoading
                      ? t("自动识别转链中…")
                      : affResult
                        ? t("重新转链")
                        : t("一键转成我的返利链接")}
                  </button>
                </div>
              </div>

              {affError && (
                <div className="rounded border border-alert-border bg-alert-subtle px-2.5 py-1.5 text-[11.5px] text-alert">
                  {affError}
                </div>
              )}

              {affResult && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                    <span>
                      {t("识别 {total} 条链接/口令 · 成功 {ok} · 跳过 {skip} · 失败 {fail}", {
                        total: affResult.stats.total,
                        ok: affResult.stats.converted,
                        skip: affResult.stats.skipped,
                        fail: affResult.stats.failed,
                      })}
                    </span>
                    <span className="font-mono">({affResult.elapsedMs}ms)</span>
                  </div>

                  {affResult.links.length > 0 && (
                    <div className="space-y-1.5">
                      {affResult.links.map((l, idx) => (
                        <div key={idx} className="rounded border border-ink-200/80 bg-surface p-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">
                              {l.platformLabel}
                            </span>
                            <span
                              className={
                                "rounded px-1.5 py-0.5 font-medium " +
                                (l.status === "converted"
                                  ? "bg-deal-subtle text-deal"
                                  : l.status === "failed"
                                    ? "bg-alert-subtle text-alert"
                                    : "bg-ink-100 text-ink-600")
                              }
                            >
                              {l.status === "converted"
                                ? l.fromCache
                                  ? t("已转链(缓存)")
                                  : t("已转链")
                                : l.status === "failed"
                                  ? t("失败")
                                  : l.status === "skipped_unconfigured"
                                    ? t("未配置参数")
                                    : t("保留原链")}
                            </span>
                            {l.commission && (
                              <span className="rounded bg-code-subtle px-1.5 py-0.5 font-mono text-code">
                                {t("佣金")} {l.commission}
                              </span>
                            )}
                          </div>
                          {l.convertedUrl && (
                            <div className="mt-1 break-all font-mono font-medium text-deal">{l.convertedUrl}</div>
                          )}
                          {l.convertedTkl && (
                            <div className="mt-0.5 break-all font-mono font-medium text-accent">{l.convertedTkl}</div>
                          )}
                          {l.error && <div className="mt-0.5 text-ink-500">{l.error}</div>}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-ink-700">{t("可直接转发的完整文案")}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(affResult.shareCopy);
                            setAffCopied(true);
                            window.setTimeout(() => setAffCopied(false), 1600);
                          } catch {
                            /* ignore */
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-800 hover:bg-ink-100"
                      >
                        {affCopied ? <Check size={11} className="text-deal" /> : <Copy size={11} />}
                        {affCopied ? t("已复制") : t("一键复制发单文案")}
                      </button>
                    </div>
                    <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap break-all rounded border border-ink-200 bg-surface p-2 font-mono text-[11.5px] text-ink-800">
                      {affResult.shareCopy}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>

          {!isOffline && (
            <>
              {item.summary && (
                <div>
                  <div className="mb-1 text-[12px] font-medium text-ink-500">{t("摘要")}</div>
                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-700">{item.summary}</p>
                </div>
              )}

              {item.content && item.content !== item.summary && (
                <div className="rounded-lg border border-ink-200 bg-surface-hover p-3.5">
                  <div className="mb-1.5 text-[12px] font-medium text-ink-500">{t("正文快照（原帖被删也能留档）")}</div>
                  <p className="max-h-[260px] overflow-auto text-[13px] leading-relaxed whitespace-pre-wrap text-ink-700">
                    {item.content}
                  </p>
                </div>
              )}

              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-ink-200 bg-surface-hover p-3.5 text-[12px]">
                <div>
                  <dt className="text-ink-500">{t("发布时间")}</dt>
                  <dd className="mt-0.5 font-mono text-ink-900">
                    {item.published_at ? item.published_at.replace("T", " ").slice(0, 19) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-500">{t("截止时间")}</dt>
                  <dd className="mt-0.5 font-mono text-ink-900">
                    {item.expires_at ? item.expires_at.replace("T", " ").slice(0, 19) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-500">{t("收录时间")}</dt>
                  <dd className="mt-0.5 font-mono text-ink-900">{item.first_seen_at.replace("T", " ").slice(0, 19)}</dd>
                </div>
                <div>
                  <dt className="text-ink-500">{t("来源 ID")}</dt>
                  <dd className="mt-0.5 truncate font-mono text-ink-700">{item.source_id}</dd>
                </div>
              </dl>

              {item.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <span key={tag} className="rounded-md bg-ink-100 px-2 py-0.5 font-mono text-[11px] text-ink-600">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* 底部统一决策与操作吸底区（仅实物福利：统一容器 + 分段档位条 + 主次分明动作行） */}
        {isOffline ? (
          <div
            className={
              "shrink-0 border-t px-4 py-3 backdrop-blur-md sm:px-5 " +
              (item.ai?.keep === false || item.kind === "noise"
                ? "border-alert-border/60 bg-alert-subtle/25"
                : "border-ink-200/80 bg-surface/95 shadow-[0_-4px_16px_rgba(17,19,24,0.04)]")
            }
          >
            {!loading && !error && (onUserTierSet || onAdminTierSet) && (() => {
              const tr = item.tierResolution;
              const rejectedByAdmission = item.ai?.keep === false || item.kind === "noise";
              const isHumanRejected = rejectedByAdmission && item.ai?.humanAction === "override_reject";
              const effTier = tr?.effectiveTier ?? item.deal_tier ?? item.ai?.tier ?? null;
              const isAdminControls = Boolean(onAdminTierSet);
              const siteMode = Boolean(onAdminTierSet && (rejectedByAdmission || tierTargetScope === "site" || !onUserTierSet));
              const activeTier = rejectedByAdmission
                ? null
                : siteMode
                  ? (tr?.adminOverrideTier ?? tr?.defaultTier ?? effTier)
                  : effTier;
              const canIntercept = Boolean(isAdminControls && onAiFeedback && (siteMode || rejectedByAdmission));
              const tierOpts = [
                {
                  key: "urgent" as const,
                  label: t("紧急神车"),
                  Icon: Zap,
                  activeCls: "bg-alert-solid text-on-solid shadow-xs",
                  idleCls: "text-ink-600 hover:bg-surface/80 hover:text-alert",
                },
                {
                  key: "high" as const,
                  label: t("高价值"),
                  Icon: Flame,
                  activeCls: "bg-accent-solid text-on-solid shadow-xs",
                  idleCls: "text-ink-600 hover:bg-surface/80 hover:text-deal",
                },
                {
                  key: "daily" as const,
                  label: t("日常羊毛"),
                  Icon: Heart,
                  activeCls: "bg-surface text-ink-950 shadow-xs ring-1 ring-ink-200/80",
                  idleCls: "text-ink-600 hover:bg-surface/80 hover:text-ink-900",
                },
              ] as const;
              const firstPlatform = (item.deal_platform ?? "").split(",")[0]?.trim();
              const kwCandidates = extractBlockCandidates(item.title).slice(0, 4);
              const hintText = rejectedByAdmission
                ? ""
                : siteMode
                  ? t("正在修改全站默认，不会覆盖用户已选")
                  : tr?.divergedFromDefault && tr.defaultTier
                    ? t("默认是「{def}」，当前按你的选择显示", {
                        def: DEAL_TIER_META[tr.defaultTier].shortLabel,
                      })
                    : tr?.matchedRule
                      ? t("已自动套用规则：{rule}", { rule: tr.matchedRule })
                      : "";
              const statusTip = [
                tr?.sourceLabel,
                hintText,
                !rejectedByAdmission && tr?.crowdSummary && tr.crowdSummary.votes >= 2
                  ? `${tr.crowdSummary.votes}人投过`
                  : "",
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <div className="mb-2.5 space-y-2 border-b border-ink-200/60 pb-2.5 text-[12px]">
                  {/* 按需向上展开：拦截依据或同类自动归类规则，不位移下方按钮 */}
                  {rejectedByAdmission && isAdminControls && (
                    <div className="space-y-1 rounded-xl border border-alert-border/40 bg-surface/90 px-3 py-2 text-[11px] text-ink-600">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold text-alert">
                          <Ban size={11} aria-hidden="true" />
                          {isHumanRejected ? t("人工误放拦截：") : t("AI 自动拦截：")}
                        </span>
                        <span>
                          {(isHumanRejected ? item.ai?.humanReason : item.ai?.reason) ||
                            item.ai?.reason ||
                            t("判定为低质 / 非目标福利")}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-ink-500">
                        {item.ai?.model && <span className="font-mono">{item.ai.model}</span>}
                        {(item.ai?.humanReviewedAt || item.ai_reviewed_at) && (
                          <span>
                            {t("拦截时间：")}
                            <RelativeTime iso={(item.ai?.humanReviewedAt ?? item.ai_reviewed_at)!} />
                          </span>
                        )}
                        <span>· {t("点击下方任意档位即可直接放行并教给 AI")}</span>
                      </div>
                    </div>
                  )}

                  {!rejectedByAdmission && !siteMode && prefOpen && onSaveTierPref && (
                    <div className="space-y-2 rounded-lg border border-ink-200 bg-surface p-2.5 text-[11.5px]">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-ink-500">{t("同类条件：")}</span>
                          {item.product_key && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrefType("product_key");
                                setPrefValue(item.product_key!);
                              }}
                              className="cursor-pointer rounded border border-ink-200 px-1.5 py-0.5 text-[10.5px] hover:bg-surface-hover"
                            >
                              {t("同款商品")}
                            </button>
                          )}
                          {firstPlatform && firstPlatform !== "other" && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrefType("platform");
                                setPrefValue(firstPlatform);
                              }}
                              className="cursor-pointer rounded border border-ink-200 px-1.5 py-0.5 text-[10.5px] hover:bg-surface-hover"
                            >
                              {formatDealPlatformLabels(firstPlatform)[0] ?? firstPlatform}
                            </button>
                          )}
                          {item.deal_channel && item.deal_channel !== "other" && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrefType("channel");
                                setPrefValue(item.deal_channel!);
                              }}
                              className="cursor-pointer rounded border border-ink-200 px-1.5 py-0.5 text-[10.5px] hover:bg-surface-hover"
                            >
                              {formatDealChannelLabel(item.deal_channel) ?? item.deal_channel}
                            </button>
                          )}
                          {kwCandidates.map((kw) => (
                            <button
                              key={kw}
                              type="button"
                              onClick={() => {
                                setPrefType("keyword");
                                setPrefValue(kw);
                              }}
                              className="cursor-pointer rounded border border-ink-200 px-1.5 py-0.5 text-[10.5px] hover:bg-surface-hover"
                            >
                              {kw}
                            </button>
                          ))}
                        </div>
                        {onOpenTierPreferences && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenTierPreferences();
                            }}
                            className="cursor-pointer text-[11px] text-accent hover:underline"
                          >
                            {t("管理全部 →")}
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-12 gap-1.5">
                        <input
                          value={prefValue}
                          onChange={(e) => setPrefValue(e.target.value)}
                          placeholder={t("关键词，如：大闸蟹、猫粮")}
                          className="col-span-6 h-7 rounded border border-ink-200 bg-surface px-2 text-[11.5px] text-ink-900 outline-none focus:border-accent"
                        />
                        <select
                          value={prefTier}
                          onChange={(e) => setPrefTier(e.target.value as DealTier)}
                          className="col-span-3 h-7 rounded border border-ink-200 bg-surface px-1.5 text-[11px] text-ink-900"
                        >
                          <option value="urgent">紧急神车</option>
                          <option value="high">高价值</option>
                          <option value="daily">日常羊毛</option>
                        </select>
                        <button
                          type="button"
                          disabled={tierBusy || !prefValue.trim()}
                          onClick={async () => {
                            setTierBusy(true);
                            try {
                              await onSaveTierPref({
                                matchType: prefType,
                                matchValue: prefValue.trim(),
                                targetTier: prefTier,
                              });
                              setPrefOpen(false);
                            } finally {
                              setTierBusy(false);
                            }
                          }}
                          className="col-span-3 h-7 cursor-pointer rounded bg-solid text-[11px] font-medium text-on-solid hover:opacity-90 disabled:opacity-40"
                        >
                          {t("保存")}
                        </button>
                      </div>
                    </div>
                  )}

                  {rejectedByAdmission && !isAdminControls ? (
                    <p className="text-[11.5px] text-ink-500">
                      {t("该条目未通过全站质检。")}
                    </p>
                  ) : (
                    <>
                    {/* 一体化单行：左侧统一分段档位控制器 + 误放拦截；右侧归类与作用域切换 */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <div
                          role="group"
                          aria-label={t("档位")}
                          title={statusTip || undefined}
                          className="inline-flex h-8 items-center rounded-xl border border-ink-200/90 bg-surface-muted/80 p-0.5"
                        >
                          {tierOpts.map((opt) => {
                            const active = !rejectedByAdmission && activeTier === opt.key;
                            const TierIcon = opt.Icon;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                aria-pressed={active}
                                disabled={
                                  tierBusy ||
                                  (rejectedByAdmission
                                    ? !onAiFeedback
                                    : (!siteMode && !onUserTierSet) || (siteMode && !onAdminTierSet))
                                }
                                onClick={async () => {
                                  setTierBusy(true);
                                  try {
                                    if (rejectedByAdmission && onAiFeedback) {
                                      await onAiFeedback({
                                        itemId: item.id,
                                        action: "override_keep",
                                        tier: opt.key,
                                        reason: fbReason.trim() || undefined,
                                      });
                                      setFbReason("");
                                    } else if (siteMode && onAdminTierSet) {
                                      await onAdminTierSet(item.id, opt.key);
                                    } else if (onUserTierSet) {
                                      setPrefTier(opt.key);
                                      await onUserTierSet(item.id, opt.key);
                                    }
                                  } finally {
                                    setTierBusy(false);
                                  }
                                }}
                                title={rejectedByAdmission ? t("点击直接误杀放行并归入「{tier}」", { tier: opt.label }) : statusTip || opt.label}
                                className={
                                  "inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 " +
                                  (active
                                    ? siteMode
                                      ? "bg-code-subtle text-code shadow-xs ring-1 ring-code-border"
                                      : opt.activeCls
                                    : opt.idleCls)
                                }
                              >
                                <TierIcon size={12} aria-hidden="true" />
                                <span>{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {canIntercept && (
                          <button
                            type="button"
                            disabled={tierBusy || rejectedByAdmission}
                            onClick={async () => {
                              if (!onAiFeedback || rejectedByAdmission) return;
                              setTierBusy(true);
                              try {
                                await onAiFeedback({
                                  itemId: item.id,
                                  action: "override_reject",
                                  reason: fbReason.trim() || undefined,
                                });
                                setFbReason("");
                              } finally {
                                setTierBusy(false);
                              }
                            }}
                            title={
                              rejectedByAdmission
                                ? t("当前已拦截；点击左侧任意档位可直接放行")
                                : t("仅管理员：全站拦截此误放条目并教给 AI，移入「已拦截」Tab")
                            }
                            aria-label={rejectedByAdmission ? t("已拦截") : t("误放拦截")}
                            className={
                              "inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent " +
                              (rejectedByAdmission
                                ? "border-alert bg-alert-solid text-on-solid"
                                : "border-alert-border/80 bg-surface text-alert hover:bg-alert-subtle disabled:cursor-not-allowed disabled:opacity-50")
                            }
                          >
                            <Ban size={12} aria-hidden="true" />
                            <span>{rejectedByAdmission ? t("已拦截") : t("拦截")}</span>
                          </button>
                        )}

                        {!rejectedByAdmission && !siteMode && tr?.userOverrideTier && onUserTierClear && (
                          <button
                            type="button"
                            disabled={tierBusy}
                            onClick={async () => {
                              setTierBusy(true);
                              try {
                                await onUserTierClear(item.id);
                              } finally {
                                setTierBusy(false);
                              }
                            }}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-ink-200 bg-surface text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            title={t("撤销你的手动选择，恢复跟随默认")}
                            aria-label={t("恢复默认")}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                          </button>
                        )}
                        {!rejectedByAdmission && siteMode && tr?.adminOverrideTier && onAdminTierClear && (
                          <button
                            type="button"
                            disabled={tierBusy}
                            onClick={async () => {
                              setTierBusy(true);
                              try {
                                await onAdminTierClear(item.id);
                              } finally {
                                setTierBusy(false);
                              }
                            }}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-ink-200 bg-surface text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            title={t("撤销全站定调")}
                            aria-label={t("撤销全站定调")}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {!rejectedByAdmission &&
                        !(canIntercept && onAdminTierSet && onUserTierSet) &&
                        !(siteMode ? tr?.adminOverrideTier : tr?.userOverrideTier) && (
                        <div
                          className="hidden min-w-0 flex-1 items-center justify-center px-1 sm:flex"
                          title={t("点击左侧档位可立即校准你的推送优先级；多用户持续点选与收藏还会汇入群体趋势，让智能分级越用越准")}
                        >
                          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-surface-muted/70 px-2 py-0.5 text-[11px] text-ink-500">
                            <Sparkles size={11} className="shrink-0 text-accent" aria-hidden="true" />
                            <span>{t("点选 · 越用越准")}</span>
                          </span>
                        </div>
                      )}

                      {!rejectedByAdmission && (
                        <div className="ml-auto flex shrink-0 items-center gap-1.5">
                          {!siteMode && onSaveTierPref && (
                            <button
                              type="button"
                              aria-expanded={prefOpen}
                              onClick={() => {
                                if (!prefOpen && effTier) setPrefTier(effTier);
                                setPrefOpen((v) => !v);
                              }}
                              className={
                                "inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent " +
                                (prefOpen
                                  ? "border-brand-border bg-brand-subtle text-accent"
                                  : "border-ink-200 bg-surface text-ink-600 hover:bg-ink-100 hover:text-ink-900")
                              }
                              title={t("将同类商品存为自动归类规则")}
                            >
                              <SlidersHorizontal size={11.5} aria-hidden="true" />
                              <span>{prefOpen ? t("收起") : t("同类归类")}</span>
                            </button>
                          )}
                          {onAdminTierSet && onUserTierSet && (
                            <div
                              className="inline-flex h-8 items-center rounded-xl border border-ink-200 bg-surface-muted/80 p-0.5 text-[10.5px]"
                              title={t("「全站」修改全站默认值（不覆盖用户已选）；「仅自己」只改你自己的分类")}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setTierTargetScope("site");
                                  setPrefOpen(false);
                                }}
                                className={
                                  "h-7 cursor-pointer rounded-[9px] px-2 font-medium transition-colors " +
                                  (siteMode ? "bg-code-subtle text-code" : "text-ink-500 hover:text-ink-800")
                                }
                              >
                                {t("全站")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setTierTargetScope("mine")}
                                className={
                                  "h-7 cursor-pointer rounded-[9px] px-2 font-medium transition-colors " +
                                  (!siteMode ? "bg-brand-subtle text-accent" : "text-ink-500 hover:text-ink-800")
                                }
                              >
                                {t("仅自己")}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {!rejectedByAdmission && canIntercept && onAdminTierSet && onUserTierSet && (
                      <div
                        className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-ink-500"
                        title={t("点击左侧档位可立即校准你的推送优先级；多用户持续点选与收藏还会汇入群体趋势，让智能分级越用越准")}
                      >
                        <span className="inline-flex items-center gap-1">
                          <Sparkles size={11} className="shrink-0 text-accent" aria-hidden="true" />
                          <span>{t("点选校准推送 · 越点越准（自动汇入趋势分析）")}</span>
                        </span>
                      </div>
                    )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* 动作行：宽主按钮 + 统一高度次级操作组 */}
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer noopener"
                onClick={() => {
                  trackItemOpen(item.id);
                  if (!item.read) onPatch(item.id, { read: true });
                }}
                className="inline-flex h-9 min-w-[160px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-solid px-4 text-[13px] font-semibold text-on-solid transition-colors hover:bg-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
              >
                {item.kind === "news" || item.kind === "info" ? t("查看原文详情") : t("打开原帖领取")}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onPatch(item.id, { starred: !item.starred })}
                  className={
                    "inline-flex h-9 cursor-pointer items-center justify-center gap-1 rounded-xl border px-3 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent " +
                    (item.starred
                      ? "border-code-border bg-code-subtle text-code"
                      : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  <Star size={14} fill={item.starred ? "currentColor" : "none"} aria-hidden="true" />
                  <span>{item.starred ? t("已收藏") : t("收藏")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPatch(item.id, { read: !item.read })}
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title={item.read ? t("标未读") : t("标已读")}
                  aria-label={item.read ? t("标未读") : t("标已读")}
                >
                  <Eye size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onQuickBlock(item);
                  }}
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-alert-border/80 bg-alert-subtle/70 text-alert transition-colors hover:bg-alert-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title={t("加入关键词硬屏蔽")}
                  aria-label={t("屏蔽")}
                >
                  <ShieldAlert size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onPatch(item.id, { status: "ignored" });
                    onClose();
                  }}
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title={t("不想看，从列表关闭（不进屏蔽词）")}
                  aria-label={t("关闭")}
                >
                  <EyeOff size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 bg-surface-hover px-4 py-3 sm:px-5 sm:py-3.5">
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
              onClick={() => {
                trackItemOpen(item.id);
                if (!item.read) onPatch(item.id, { read: true });
              }}
              className="inline-flex min-w-full flex-1 items-center justify-center gap-1.5 rounded-lg bg-solid px-4 py-2.5 text-[13px] font-medium text-on-solid transition-colors hover:bg-solid-hover sm:min-w-0 sm:py-2"
            >
              {item.kind === "news" || item.kind === "info" ? t("查看原文详情") : t("打开原帖领取")} <ArrowUpRight size={14} />
            </a>
            <button
              type="button"
              onClick={() => onPatch(item.id, { starred: !item.starred })}
              className={
                "inline-flex grow basis-[calc(50%-0.25rem)] items-center justify-center gap-1 rounded-lg border px-3 py-2.5 text-[13px] transition-colors sm:grow-0 sm:basis-auto sm:py-2 " +
                (item.starred
                  ? "border-code-border bg-code-subtle text-code"
                  : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
              }
            >
              <Star size={14} fill={item.starred ? "currentColor" : "none"} /> {item.starred ? t("已收藏") : t("收藏")}
            </button>
            <button
              type="button"
              onClick={() => onPatch(item.id, { read: !item.read })}
              className="inline-flex grow basis-[calc(50%-0.25rem)] items-center justify-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-2.5 text-[13px] text-ink-700 hover:bg-ink-100 sm:grow-0 sm:basis-auto sm:py-2"
            >
              <Eye size={14} /> {item.read ? t("标未读") : t("标已读")}
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onQuickBlock(item);
              }}
              className="inline-flex grow basis-[calc(50%-0.25rem)] items-center justify-center gap-1 rounded-lg border border-alert-border bg-alert-subtle px-3 py-2.5 text-[13px] text-alert hover:bg-alert-subtle/80 sm:grow-0 sm:basis-auto sm:py-2"
            >
              <ShieldAlert size={14} /> {t("屏蔽")}
            </button>
            <button
              type="button"
              onClick={() => {
                onPatch(item.id, { status: "ignored" });
                onClose();
              }}
              className="inline-flex grow basis-[calc(50%-0.25rem)] items-center justify-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-2.5 text-[13px] text-ink-700 hover:bg-ink-100 sm:grow-0 sm:basis-auto sm:py-2"
              title={t("单纯不想看，不进屏蔽词")}
            >
              <EyeOff size={14} /> {t("关闭")}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

/** 快捷屏蔽弹窗（纯关键词硬屏蔽，不污染 AI 学习，单条隐藏由详情底部「关闭」负责） */
export function QuickBlockModal({
  item,
  sourceName,
  onClose,
  onAddRule,
}: {
  item: Item;
  sourceName: (id: string) => string;
  onClose: () => void;
  onAddRule: (pattern: string, scope: string) => Promise<void>;
}) {
  const candidates = extractBlockCandidates(item.title);
  const [pattern, setPattern] = useState(candidates[0] ?? "");
  const [scope, setScope] = useState("all");
  const [busy, setBusy] = useState(false);

  return (
    <div
      className="backdrop-enter fixed inset-0 z-50 flex items-end justify-center bg-overlay backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="sheet-enter sm:pop-enter panel max-h-[90vh] w-full max-w-md overflow-y-auto rounded-b-none rounded-t-xl p-4 sm:rounded-xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
            <ShieldAlert size={16} className="text-alert" /> {t("关键词硬屏蔽规则")}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-ink-500 hover:bg-ink-100">
            <X size={15} />
          </button>
        </div>

        <p className="mb-1.5 text-[11.5px] text-ink-500">
          {t("硬过滤防火墙：仅按关键词屏蔽匹配内容，绝不污染 AI 纠偏记忆；若只想隐藏单条请直接点详情底部「关闭」。")}
        </p>
        <p className="mb-3 line-clamp-2 rounded-lg border border-ink-200 bg-surface-hover p-2.5 text-[13px] text-ink-700">
          {item.title}
        </p>

        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-[12px] text-ink-500">{t("点选标题关键词快速加入屏蔽：")}</div>
            <div className="flex flex-wrap gap-1.5">
              {candidates.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setPattern(c)}
                  className={
                    "rounded-lg border px-2 py-1 text-[12px] transition-colors " +
                    (pattern === c
                      ? "border-alert-border bg-alert-subtle font-medium text-alert"
                      : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] text-ink-500">
              {t("屏蔽关键词（命中该词的新老条目都会隐藏，且不推 Telegram）")}
            </label>
            <input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder={t("输入要屏蔽的关键词…")}
              className="w-full rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[13px] text-ink-950 outline-none focus:border-brand"
            />
          </div>

          <div className="flex flex-col gap-2 text-[12px] sm:flex-row">
            {[
              { key: "all", label: t("全部来源屏蔽") },
              { key: item.source_id, label: t("仅对「{name}」生效", { name: sourceName(item.source_id) }) },
            ].map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setScope(o.key)}
                className={
                  "flex-1 truncate rounded-lg border px-2.5 py-2.5 text-left transition-colors sm:py-2 " +
                  (scope === o.key
                    ? "border-alert-border bg-alert-subtle font-medium text-alert"
                    : "border-ink-200 text-ink-600 hover:bg-ink-100")
                }
              >
                {o.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 pb-[env(safe-area-inset-bottom)]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-ink-200 px-3 py-2 text-[12px] text-ink-600 hover:bg-ink-100"
            >
              {t("取消")}
            </button>
            <button
              type="button"
              disabled={!pattern.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onAddRule(pattern.trim(), scope);
                  onClose();
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg bg-alert-solid px-4 py-2 text-[12px] font-medium text-on-solid transition-colors hover:bg-alert-solid disabled:opacity-40"
            >
              {t("加入屏蔽规则")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
