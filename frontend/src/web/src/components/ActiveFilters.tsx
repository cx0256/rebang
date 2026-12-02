import { X } from "lucide-react";
import type { FeedState } from "../lib/feedQuery.ts";
import { t } from "../lib/i18n.ts";
import { KIND_LABEL, OBTAIN_LABEL } from "../../../shared/taxonomy.ts";

export type FilterKey = "search" | "source" | "category" | "lang" | "price" | "obtain" | "range" | "score" | "kind" | "unread" | "platform" | "channel" | "lowPrice";

type Chip = { key: FilterKey; value?: string; label: string; tone?: "accent" | "plain" };

export function activeFilterChips(
  state: FeedState,
  labels: {
    sourceName: (id: string) => string;
    categoryName: (category: string) => string;
    platformName?: (platform: string) => string;
    channelName?: (channel: string) => string;
  },
  extra?: { platforms?: string[]; channels?: string[]; lowPriceOnly?: boolean },
): Chip[] {
  const chips: Chip[] = [];
  if (state.search.trim()) chips.push({ key: "search", label: t("搜索：{q}", { q: state.search.trim() }), tone: "plain" });
  if (state.source) chips.push({ key: "source", label: t("来源：{name}", { name: labels.sourceName(state.source) }) });
  for (const category of state.categories) chips.push({ key: "category", value: category, label: t("分类：{name}", { name: labels.categoryName(category) }) });
  for (const pl of extra?.platforms ?? []) {
    chips.push({ key: "platform", value: pl, label: t("平台：{name}", { name: labels.platformName ? labels.platformName(pl) : pl }) });
  }
  for (const ch of extra?.channels ?? []) {
    chips.push({ key: "channel", value: ch, label: t("渠道：{name}", { name: labels.channelName ? labels.channelName(ch) : ch }) });
  }
  if (extra?.lowPriceOnly) chips.push({ key: "lowPrice", label: t("📉 破史低/低于均价") });
  if (state.lang !== "all" && state.preset !== "offline") chips.push({ key: "lang", label: t("语言：{v}", { v: state.lang === "zh" ? t("仅看中文") : t("仅看英文") }) });
  if (state.kindFilter !== "auto") {
    const kindText =
      state.kindFilter === "all"
        ? t("全部")
        : state.preset === "offline" && state.kindFilter === "info"
          ? t("活动攻略")
          : t(KIND_LABEL[state.kindFilter] ?? state.kindFilter);
    chips.push({ key: "kind", label: state.preset === "offline" ? t("类型：{v}", { v: kindText }) : t("形态：{v}", { v: kindText }) });
  }
  if (state.obtain !== "auto") chips.push({ key: "obtain", label: t("方式：{v}", { v: state.obtain === "all" ? t("全部") : t(OBTAIN_LABEL[state.obtain] ?? state.obtain) }) });
  if (state.priceCap !== "auto") chips.push({ key: "price", label: t("价格：{v}", { v: state.priceCap === "all" ? t("不限") : state.priceCap === "free" ? t("仅白嫖") : t("≤{v}元", { v: state.priceCap }) }) });
  if (state.range !== "auto") chips.push({ key: "range", label: t("时间：{v}", { v: state.range === "all" ? t("不限") : state.range === "1d" ? t("1 天内") : t("{n} 天内", { n: state.range.replace("d", "") }) }) });
  if (state.minScore !== "all") chips.push({ key: "score", label: t("评分：≥{n}", { n: state.minScore }) });
  if (state.unreadOnly) chips.push({ key: "unread", label: t("仅未读") });
  return chips;
}

/** Active filters as removable chips; the × is a real button so keyboard and screen readers can drop one condition. */
export function ActiveFilters({
  state,
  onRemove,
  onReset,
  sourceName,
  categoryName,
  platforms,
  channels,
  lowPriceOnly,
  platformName,
  channelName,
}: {
  state: FeedState;
  onRemove: (key: FilterKey, value?: string) => void;
  onReset: () => void;
  sourceName: (id: string) => string;
  categoryName: (category: string) => string;
  platforms?: string[];
  channels?: string[];
  lowPriceOnly?: boolean;
  platformName?: (platform: string) => string;
  channelName?: (channel: string) => string;
}) {
  const chips = activeFilterChips(
    state,
    { sourceName, categoryName, platformName, channelName },
    { platforms, channels, lowPriceOnly },
  );
  if (!chips.length) return null;
  return <div className="filter-chips" aria-label={t("当前筛选条件")}>
    <span className="filter-chips-label">{t("当前条件")}</span>
    {chips.map((chip) => <span key={chip.key + (chip.value ?? "")} className={"filter-chip" + (chip.tone === "plain" ? " filter-chip-plain" : "")}>
      <span className="filter-chip-text">{chip.label}</span>
      <button type="button" onClick={() => onRemove(chip.key, chip.value)} aria-label={t("移除筛选：{name}", { name: chip.label })} title={t("移除筛选：{name}", { name: chip.label })}>
        <X size={11} aria-hidden="true" />
      </button>
    </span>)}
    <button type="button" className="filter-chips-reset" onClick={onReset}>{t("全部清除")}</button>
  </div>;
}
