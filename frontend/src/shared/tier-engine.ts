import { isDealTier, type DealTier } from "./deal-tier.ts";

export type TierPrefMatchType =
  | "keyword"
  | "platform"
  | "channel"
  | "category"
  | "price_signal"
  | "product_key";

export const TIER_PREF_MATCH_TYPES: ReadonlyArray<{
  key: TierPrefMatchType;
  label: string;
  placeholder: string;
}> = [
  { key: "keyword", label: "标题/摘要关键词", placeholder: "例如：大闸蟹、罗技、猫粮、牛奶" },
  { key: "platform", label: "购物平台", placeholder: "jd / taobao / pdd / waimai / other" },
  { key: "channel", label: "线报渠道", placeholder: "haodan / weibo / coolapk / zhuanke / xiaodigu / douban" },
  { key: "product_key", label: "同款标品 Key", placeholder: "例如：清风|抽纸|包" },
  { key: "price_signal", label: "历史低价信号", placeholder: "record_low（破史低）或 great_deal（低于均价15%+）" },
  { key: "category", label: "内容分类", placeholder: "offline / goods / tech / game / ai ..." },
];

export const TIER_PREF_MATCH_TYPE_SET = new Set<string>(TIER_PREF_MATCH_TYPES.map((x) => x.key));

export function isTierPrefMatchType(v: unknown): v is TierPrefMatchType {
  return typeof v === "string" && TIER_PREF_MATCH_TYPE_SET.has(v);
}

export type TierSource =
  | "user_item"
  | "user_pref"
  | "admin_item"
  | "admin_policy"
  | "crowd_item"
  | "crowd_product"
  | "ai_default"
  | "blocked_admission";

export const TIER_SOURCE_LABEL: Record<TierSource, string> = {
  user_item: "已自选",
  user_pref: "按你的偏好",
  admin_item: "官方默认",
  admin_policy: "官方策略",
  crowd_item: "大家公认",
  crowd_product: "同类公认",
  ai_default: "智能推荐",
  blocked_admission: "未通过质检",
};

export type UserTierPreference = {
  id: number;
  userId: number;
  matchType: TierPrefMatchType;
  matchValue: string;
  targetTier: DealTier;
  priority: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AdminTierPolicyRule = {
  id: string;
  matchType: TierPrefMatchType;
  matchValue: string;
  targetTier: DealTier;
  enabled: boolean;
};

export type AdminTierPolicy = {
  /** 是否允许大数据/群体共识覆盖 AI 初始判定（仍低于管理员策略与用户个人选择） */
  enableCrowdConsensus: boolean;
  /** 群体共识生效最小独立用户样本数 */
  crowdMinVotes: number;
  /** 群体共识生效最小一致率（0.5 ~ 0.95） */
  crowdMinRatio: number;
  /** 全站默认推送包含的档位 */
  defaultPushTiers: DealTier[];
  /** 管理员一键全局规则（仅影响未设置个人偏好的默认视图与推送） */
  rules: AdminTierPolicyRule[];
};

export const DEFAULT_ADMIN_TIER_POLICY: AdminTierPolicy = {
  enableCrowdConsensus: true,
  crowdMinVotes: 3,
  crowdMinRatio: 0.6,
  defaultPushTiers: ["urgent", "high"],
  rules: [],
};

export type CrowdConsensusRecord = {
  targetKey: string;
  targetType: "item" | "product" | "pref";
  tier: DealTier;
  votes: number;
  confidence: number;
  distribution: Partial<Record<DealTier, number>>;
  updatedAt: string;
};

export type TierResolution = {
  /** 最终生效档位（严格遵守 M1准入 > P1用户单条 > P2用户偏好 > P3管理员默认 > P4大数据共识 > P5 AI初始） */
  effectiveTier: DealTier | null;
  source: TierSource;
  sourceLabel: string;
  matchedRule?: string;
  /** 全站默认档位（仅 P3 > P4 > P5，不含用户个人层） */
  defaultTier: DealTier | null;
  defaultSource: TierSource;
  defaultSourceLabel: string;
  /** 用户单条手动调级值（P1） */
  userOverrideTier: DealTier | null;
  /** 管理员单条全站默认覆盖值（P3） */
  adminOverrideTier: DealTier | null;
  /** 大数据/群体共识投票分布 */
  crowdSummary: {
    tier: DealTier;
    votes: number;
    confidence: number;
    distribution: Partial<Record<DealTier, number>>;
  } | null;
  /** 用户个人选择（P1/P2）是否与当前全站默认（P3/P4/P5）不一致 */
  divergedFromDefault: boolean;
};

export type TierMatchTarget = {
  title: string;
  summary?: string | null;
  category?: string | null;
  dealPlatform?: string | null;
  dealChannel?: string | null;
  productKey?: string | null;
  priceSignal?: string | null;
};

export function matchesTierRule(
  item: TierMatchTarget,
  rule: { matchType: TierPrefMatchType; matchValue: string },
): boolean {
  const val = rule.matchValue.trim().toLowerCase();
  if (!val) return false;
  switch (rule.matchType) {
    case "keyword": {
      const hay = `${item.title} ${item.summary ?? ""}`.toLowerCase();
      return hay.includes(val);
    }
    case "platform": {
      const plats = (item.dealPlatform ?? "other")
        .toLowerCase()
        .split(",")
        .map((x) => x.trim());
      return plats.includes(val);
    }
    case "channel":
      return (item.dealChannel ?? "other").toLowerCase() === val;
    case "category":
      return (item.category ?? "other").toLowerCase() === val;
    case "price_signal":
      return (item.priceSignal ?? "").toLowerCase() === val;
    case "product_key":
      return Boolean(item.productKey && item.productKey.toLowerCase() === val);
    default:
      return false;
  }
}

function formatRuleDesc(rule: { matchType: TierPrefMatchType; matchValue: string }): string {
  const meta = TIER_PREF_MATCH_TYPES.find((x) => x.key === rule.matchType);
  return `${meta?.label ?? rule.matchType}: ${rule.matchValue}`;
}

/**
 * 5 级分层调级核心裁决器（纯函数，前后端与单测共用）：
 * M1 全站准入红线 > P1 用户单条手动调级 > P2 用户个人偏好 > P3 管理员全站默认 > P4 大数据共识 > P5 AI 初始判定
 */
export function resolveLayeredTier(params: {
  item: TierMatchTarget & {
    aiKeep: boolean | null;
    kind?: string | null;
    aiTier: DealTier | null;
  };
  userItemTier?: DealTier | null;
  userPreferences?: ReadonlyArray<Pick<UserTierPreference, "matchType" | "matchValue" | "targetTier" | "priority" | "enabled">>;
  adminItemTier?: DealTier | null;
  adminPolicy?: AdminTierPolicy;
  crowdItem?: CrowdConsensusRecord | null;
  crowdProduct?: CrowdConsensusRecord | null;
}): TierResolution {
  const { item } = params;
  const policy = params.adminPolicy ?? DEFAULT_ADMIN_TIER_POLICY;
  const userOverrideTier = isDealTier(params.userItemTier) ? params.userItemTier : null;
  const adminOverrideTier = isDealTier(params.adminItemTier) ? params.adminItemTier : null;

  const activeCrowd =
    params.crowdItem && params.crowdItem.votes > 0
      ? params.crowdItem
      : params.crowdProduct && params.crowdProduct.votes > 0
        ? params.crowdProduct
        : null;
  const crowdSummary = activeCrowd
    ? {
        tier: activeCrowd.tier,
        votes: activeCrowd.votes,
        confidence: activeCrowd.confidence,
        distribution: activeCrowd.distribution,
      }
    : null;

  // M1 准入红线：全站判定为噪音/广告的条目不进入调级体系（不会因个人或大数据调级被“复活”）
  if (item.aiKeep === false || item.kind === "noise") {
    return {
      effectiveTier: null,
      source: "blocked_admission",
      sourceLabel: TIER_SOURCE_LABEL.blocked_admission,
      defaultTier: null,
      defaultSource: "blocked_admission",
      defaultSourceLabel: TIER_SOURCE_LABEL.blocked_admission,
      userOverrideTier,
      adminOverrideTier,
      crowdSummary,
      divergedFromDefault: false,
    };
  }

  // ---- 计算全站默认层：P3 管理员默认 > P4 大数据群体共识 > P5 AI 初始判定 ----
  let defaultTier: DealTier | null = isDealTier(item.aiTier) ? item.aiTier : null;
  let defaultSource: TierSource = "ai_default";
  let defaultRule: string | undefined;

  if (adminOverrideTier) {
    defaultTier = adminOverrideTier;
    defaultSource = "admin_item";
  } else {
    const matchedAdminRule = (policy.rules ?? []).find((r) => r.enabled && matchesTierRule(item, r));
    if (matchedAdminRule) {
      defaultTier = matchedAdminRule.targetTier;
      defaultSource = "admin_policy";
      defaultRule = formatRuleDesc(matchedAdminRule);
    } else if (policy.enableCrowdConsensus) {
      if (
        params.crowdItem &&
        params.crowdItem.votes >= policy.crowdMinVotes &&
        params.crowdItem.confidence >= policy.crowdMinRatio
      ) {
        defaultTier = params.crowdItem.tier;
        defaultSource = "crowd_item";
      } else if (
        params.crowdProduct &&
        params.crowdProduct.votes >= policy.crowdMinVotes &&
        params.crowdProduct.confidence >= policy.crowdMinRatio
      ) {
        defaultTier = params.crowdProduct.tier;
        defaultSource = "crowd_product";
      }
    }
  }

  // ---- 计算用户生效层：P1 用户单条手动调级 > P2 用户个人偏好 > 全站默认层 ----
  if (userOverrideTier) {
    return {
      effectiveTier: userOverrideTier,
      source: "user_item",
      sourceLabel: TIER_SOURCE_LABEL.user_item,
      defaultTier,
      defaultSource,
      defaultSourceLabel: TIER_SOURCE_LABEL[defaultSource],
      userOverrideTier,
      adminOverrideTier,
      crowdSummary,
      divergedFromDefault: Boolean(defaultTier && defaultTier !== userOverrideTier),
    };
  }

  const enabledPrefs = [...(params.userPreferences ?? [])]
    .filter((p) => p.enabled)
    .sort((a, b) => b.priority - a.priority);
  const matchedUserPref = enabledPrefs.find((p) => matchesTierRule(item, p));
  if (matchedUserPref) {
    return {
      effectiveTier: matchedUserPref.targetTier,
      source: "user_pref",
      sourceLabel: TIER_SOURCE_LABEL.user_pref,
      matchedRule: formatRuleDesc(matchedUserPref),
      defaultTier,
      defaultSource,
      defaultSourceLabel: TIER_SOURCE_LABEL[defaultSource],
      userOverrideTier: null,
      adminOverrideTier,
      crowdSummary,
      divergedFromDefault: Boolean(defaultTier && defaultTier !== matchedUserPref.targetTier),
    };
  }

  return {
    effectiveTier: defaultTier,
    source: defaultSource,
    sourceLabel: TIER_SOURCE_LABEL[defaultSource],
    matchedRule: defaultRule,
    defaultTier,
    defaultSource,
    defaultSourceLabel: TIER_SOURCE_LABEL[defaultSource],
    userOverrideTier: null,
    adminOverrideTier,
    crowdSummary,
    divergedFromDefault: false,
  };
}
