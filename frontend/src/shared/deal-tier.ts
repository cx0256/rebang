/**
 * 三级羊毛价值与紧迫度分级（唯一数据源，前后端与推送层共用）。
 *
 * 保留条目分为 3 个清晰等级（广告/水帖/伪优惠由 ai_keep=0 / kind='noise' 直接拦截，不占级别）：
 * - urgent（P0 紧急神车 / BUG 价）：时效极短、随时可能修复或秒空的 BUG 价、超低折神价、0 元高货值实物/无门槛大毛、限量高价值兑换码
 * - high  （P1 高价值大毛）      ：知名品牌刚需史低（约 3~5 折）、0 元免费领实用物品/软件、实用大额生活红包、黑五神价 VPS
 * - daily （P2 日常羊毛）        ：普通日常优惠（约 5~7.5 折常规满减、每日常规小额红包、轻度凑单或有条件优惠）
 */

export type DealTier = "urgent" | "high" | "daily";

export const DEAL_TIER_ORDER: DealTier[] = ["urgent", "high", "daily"];

export const DEAL_TIER_META: Record<
  DealTier,
  {
    label: string;
    shortLabel: string;
    priority: "P0" | "P1" | "P2";
    pushHint: string;
    desc: string;
  }
> = {
  urgent: {
    label: "紧急神车 / BUG 价",
    shortLabel: "紧急神车",
    priority: "P0",
    pushHint: "极速直推（可穿透夜间免打扰）",
    desc: "时效极短、随时黄掉的 BUG 价、≤3 折神价、0 元高货值大毛或限量高价值兑换码",
  },
  high: {
    label: "高价值大毛",
    shortLabel: "高价值",
    priority: "P1",
    pushHint: "实时单条推送（遵守免打扰）",
    desc: "大牌刚需史低（3~5 折）、0 元实用实物/软件、大额生活红包或超高性价比神价",
  },
  daily: {
    label: "日常羊毛",
    shortLabel: "日常羊毛",
    priority: "P2",
    pushHint: "定时攒批汇总（低打扰）",
    desc: "常规满减叠券、日常小额红包或有一定门槛的普通优惠",
  },
};

export function isDealTier(v: unknown): v is DealTier {
  return v === "urgent" || v === "high" || v === "daily";
}

const TIER_ALIASES: Record<string, DealTier> = {
  urgent: "urgent",
  s: "urgent",
  p0: "urgent",
  bug: "urgent",
  神车: "urgent",
  神价: "urgent",
  紧急: "urgent",
  紧急神车: "urgent",
  bug价: "urgent",
  high: "high",
  a: "high",
  p1: "high",
  大毛: "high",
  高价值: "high",
  高价值大毛: "high",
  史低: "high",
  精选: "high",
  daily: "daily",
  normal: "daily",
  low: "daily",
  b: "daily",
  c: "daily",
  p2: "daily",
  日常: "daily",
  普通: "daily",
  日常羊毛: "daily",
  常规: "daily",
};

/** 兼容不同大模型可能返回的 S/A/B、中文或英文别名。 */
export function parseDealTier(raw: unknown): DealTier | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase().replace(/[\s_-]+/g, "");
  if (isDealTier(lower)) return lower;
  return TIER_ALIASES[lower] ?? TIER_ALIASES[trimmed];
}

const BUG_OR_URGENT_SIGNAL =
  /\b(bug|glitch|price\s*error)\b|bug价|漏洞价|神价|神车|标错价|0元撸|0元领|零元购|白嫖实物|无门槛.*红包|秒杀|秒空|随时黄|手慢无|限量抢|前\d+名免单|全额免单|一分购|0\.01元/i;

const LOW_CREDIBILITY_SIGNAL = /疑似|听说|不确定|玄学|看运气|自测|可能黄|已黄|已失效|已售罄|无货了/i;

/**
 * 确定性跨模型三级校准（防止弱模型乱标 urgent 误炸通知，也确保省略 tier 字段的模型仍能稳定产出三级）。
 */
export function resolveDealTier(params: {
  keep: boolean;
  kind?: string | null;
  aiTier?: DealTier;
  quality?: number | null;
  confidence?: number | null;
  obtain?: string | null;
  title?: string;
  reason?: string;
  codeCount?: number;
  dupCount?: number;
}): DealTier | null {
  if (!params.keep || params.kind === "noise") return null;

  const q = typeof params.quality === "number" && Number.isFinite(params.quality) ? Math.round(params.quality) : 3;
  const conf = typeof params.confidence === "number" && Number.isFinite(params.confidence) ? Math.round(params.confidence) : 4;
  const text = `${params.title ?? ""} ${params.reason ?? ""}`;
  const hasUrgentSignal = BUG_OR_URGENT_SIGNAL.test(text) || (params.codeCount ?? 0) > 0;
  const hasLowCredibility = LOW_CREDIBILITY_SIGNAL.test(text) && (params.dupCount ?? 1) < 2;

  // 1) 硬门槛封顶：抽奖 / 到期扣费试用 / 纯推广绝不进入紧急或高价值档
  if (params.obtain === "lottery" || params.obtain === "trial" || params.obtain === "promo") {
    return "daily";
  }

  // 2) 基础档位：优先信任模型给出的 tier，缺失时由 quality + 紧迫信号推断
  let tier: DealTier;
  if (params.aiTier) {
    tier = params.aiTier;
  } else if (q >= 5 && hasUrgentSignal) {
    tier = "urgent";
  } else if (q >= 4) {
    tier = "high";
  } else {
    tier = "daily";
  }

  // 3) 反向校准：5★ 高信心且命中明确 BUG/神价/兑换码证据 -> 升级为 urgent
  if (tier === "high" && q >= 5 && conf >= 4 && hasUrgentSignal && !hasLowCredibility) {
    tier = "urgent";
  }

  // 4) 可信度护栏：低信心、低评分(<4)或疑似/未核验信息，禁止评 urgent（降为 high 防误炸）
  if (tier === "urgent") {
    if (q < 4 || conf <= 2 || hasLowCredibility) {
      tier = q >= 4 ? "high" : "daily";
    }
  }

  // 5) 低分护栏：quality <= 2 不得评 high/urgent
  if (q <= 2 && tier !== "daily") {
    tier = "daily";
  }

  return tier;
}
