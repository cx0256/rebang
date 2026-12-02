import crypto from "node:crypto";
import { all, get, run, tx } from "./db.ts";
import { isDealTier, type DealTier } from "../shared/deal-tier.ts";
import {
  DEFAULT_ADMIN_TIER_POLICY,
  isTierPrefMatchType,
  resolveLayeredTier,
  type AdminTierPolicy,
  type AdminTierPolicyRule,
  type CrowdConsensusRecord,
  type TierPrefMatchType,
  type TierResolution,
  type UserTierPreference,
} from "../shared/tier-engine.ts";

const ADMIN_POLICY_KEY = "admin_tier_policy";

/** 规范化执行者 userId：公开站登录用户为正整数，自建站单人默认归属 owner(0)，公开站未登录访客为 null。 */
export function resolveTierActorId(identity: {
  siteMode: "selfhost" | "public";
  user: { id: number } | null;
}): number | null {
  if (identity.user) return identity.user.id;
  return identity.siteMode === "selfhost" ? 0 : null;
}

/* ------------------------------------------------------------------ *
 * P3: 管理员全局调级策略（仅影响默认层，绝不覆盖用户 P1/P2）
 * ------------------------------------------------------------------ */

function normalizeAdminRules(raw: unknown): AdminTierPolicyRule[] {
  if (!Array.isArray(raw)) return [];
  const out: AdminTierPolicyRule[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Partial<AdminTierPolicyRule>;
    if (!isTierPrefMatchType(r.matchType) || !isDealTier(r.targetTier)) continue;
    const val = typeof r.matchValue === "string" ? r.matchValue.trim().slice(0, 80) : "";
    if (!val) continue;
    const dedupKey = `${r.matchType}:${val.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : crypto.randomUUID().slice(0, 8),
      matchType: r.matchType,
      matchValue: val,
      targetTier: r.targetTier,
      enabled: typeof r.enabled === "boolean" ? r.enabled : true,
    });
  }
  return out.slice(0, 100);
}

export function getAdminTierPolicy(): AdminTierPolicy {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", ADMIN_POLICY_KEY);
  if (!row?.value) return { ...DEFAULT_ADMIN_TIER_POLICY, rules: [] };
  try {
    const p = JSON.parse(row.value) as Partial<AdminTierPolicy>;
    const minVotes =
      typeof p.crowdMinVotes === "number" && Number.isFinite(p.crowdMinVotes)
        ? Math.min(Math.max(Math.round(p.crowdMinVotes), 1), 1000)
        : DEFAULT_ADMIN_TIER_POLICY.crowdMinVotes;
    const minRatio =
      typeof p.crowdMinRatio === "number" && Number.isFinite(p.crowdMinRatio)
        ? Math.min(Math.max(Number(p.crowdMinRatio), 0.5), 0.95)
        : DEFAULT_ADMIN_TIER_POLICY.crowdMinRatio;
    const defaultPushTiers = Array.isArray(p.defaultPushTiers)
      ? p.defaultPushTiers.filter((x): x is DealTier => isDealTier(x))
      : DEFAULT_ADMIN_TIER_POLICY.defaultPushTiers;
    return {
      enableCrowdConsensus:
        typeof p.enableCrowdConsensus === "boolean"
          ? p.enableCrowdConsensus
          : DEFAULT_ADMIN_TIER_POLICY.enableCrowdConsensus,
      crowdMinVotes: minVotes,
      crowdMinRatio: Number(minRatio.toFixed(2)),
      defaultPushTiers: defaultPushTiers.length ? [...new Set(defaultPushTiers)] : ["urgent", "high"],
      rules: normalizeAdminRules(p.rules),
    };
  } catch {
    return { ...DEFAULT_ADMIN_TIER_POLICY, rules: [] };
  }
}

export function saveAdminTierPolicy(patch: Partial<AdminTierPolicy>): AdminTierPolicy {
  const prev = getAdminTierPolicy();
  const next: AdminTierPolicy = {
    enableCrowdConsensus:
      typeof patch.enableCrowdConsensus === "boolean" ? patch.enableCrowdConsensus : prev.enableCrowdConsensus,
    crowdMinVotes:
      typeof patch.crowdMinVotes === "number" && Number.isFinite(patch.crowdMinVotes)
        ? Math.min(Math.max(Math.round(patch.crowdMinVotes), 1), 1000)
        : prev.crowdMinVotes,
    crowdMinRatio:
      typeof patch.crowdMinRatio === "number" && Number.isFinite(patch.crowdMinRatio)
        ? Number(Math.min(Math.max(patch.crowdMinRatio, 0.5), 0.95).toFixed(2))
        : prev.crowdMinRatio,
    defaultPushTiers: Array.isArray(patch.defaultPushTiers)
      ? [...new Set(patch.defaultPushTiers.filter((x): x is DealTier => isDealTier(x)))]
      : prev.defaultPushTiers,
    rules: patch.rules !== undefined ? normalizeAdminRules(patch.rules) : prev.rules,
  };
  if (!next.defaultPushTiers.length) next.defaultPushTiers = ["urgent", "high"];
  run(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    ADMIN_POLICY_KEY,
    JSON.stringify(next),
    new Date().toISOString(),
  );
  return next;
}

/* ------------------------------------------------------------------ *
 * P1: 用户单条手动调级（最高优先级，仅影响本人，并匿名汇入大数据共识）
 * ------------------------------------------------------------------ */

export function setUserItemTier(
  userId: number,
  itemId: number,
  tier: DealTier,
  note?: string,
): { ok: boolean; error?: string; resolution?: TierResolution } {
  const exists = get<{ id: number; ai_keep: number | null; kind: string | null }>(
    "SELECT id, ai_keep, kind FROM items WHERE id = ?",
    itemId,
  );
  if (!exists) return { ok: false, error: "条目不存在" };
  if (exists.ai_keep === 0 || exists.kind === "noise") {
    return { ok: false, error: "该条目已被全站质检拦截为噪音/广告，需管理员先放行后才能调级" };
  }

  const now = new Date().toISOString();
  const cleanNote = note ? note.replace(/[\r\n]+/g, " ").trim().slice(0, 120) : null;
  run(
    `INSERT INTO user_tier_overrides (user_id, item_id, tier, note, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, item_id) DO UPDATE SET
       tier = excluded.tier,
       note = COALESCE(excluded.note, user_tier_overrides.note),
       updated_at = excluded.updated_at`,
    userId,
    itemId,
    tier,
    cleanNote,
    now,
  );
  recomputeCrowdForItem(itemId);
  return { ok: true, resolution: resolveSingleItemTier(itemId, userId) ?? undefined };
}

export function clearUserItemTier(userId: number, itemId: number): { ok: boolean; resolution?: TierResolution } {
  run("DELETE FROM user_tier_overrides WHERE user_id = ? AND item_id = ?", userId, itemId);
  recomputeCrowdForItem(itemId);
  return { ok: true, resolution: resolveSingleItemTier(itemId, userId) ?? undefined };
}

/* ------------------------------------------------------------------ *
 * P2: 用户个人调级偏好规则（仅影响本人，优先于管理员/大数据默认）
 * ------------------------------------------------------------------ */

export function listUserTierPreferences(userId: number): UserTierPreference[] {
  const rows = all<{
    id: number;
    user_id: number;
    match_type: string;
    match_value: string;
    target_tier: string;
    priority: number;
    enabled: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, user_id, match_type, match_value, target_tier, priority, enabled, created_at, updated_at
       FROM user_tier_preferences
      WHERE user_id = ?
      ORDER BY priority DESC, id DESC`,
    userId,
  );
  return rows
    .filter((r) => isTierPrefMatchType(r.match_type) && isDealTier(r.target_tier))
    .map((r) => ({
      id: r.id,
      userId: r.user_id,
      matchType: r.match_type as TierPrefMatchType,
      matchValue: r.match_value,
      targetTier: r.target_tier as DealTier,
      priority: Number(r.priority ?? 10),
      enabled: r.enabled === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
}

export function upsertUserTierPreference(
  userId: number,
  input: {
    matchType: TierPrefMatchType;
    matchValue: string;
    targetTier: DealTier;
    priority?: number;
    enabled?: boolean;
  },
): { ok: boolean; error?: string; preference?: UserTierPreference } {
  if (!isTierPrefMatchType(input.matchType)) return { ok: false, error: "匹配维度无效" };
  if (!isDealTier(input.targetTier)) return { ok: false, error: "目标档位必须是 urgent / high / daily" };
  const val = input.matchValue.trim().slice(0, 80);
  if (!val) return { ok: false, error: "匹配内容不能为空" };

  const count =
    get<{ n: number }>("SELECT COUNT(*) AS n FROM user_tier_preferences WHERE user_id = ?", userId)?.n ?? 0;
  const existing = get<{ id: number }>(
    "SELECT id FROM user_tier_preferences WHERE user_id = ? AND match_type = ? AND match_value = ?",
    userId,
    input.matchType,
    val,
  );
  if (!existing && count >= 80) {
    return { ok: false, error: "个人调级偏好最多保存 80 条规则" };
  }

  const priority =
    typeof input.priority === "number" && Number.isFinite(input.priority)
      ? Math.min(Math.max(Math.round(input.priority), 1), 100)
      : input.matchType === "product_key"
        ? 30
        : input.matchType === "keyword"
          ? 20
          : 10;
  const enabled = input.enabled === false ? 0 : 1;
  const now = new Date().toISOString();

  run(
    `INSERT INTO user_tier_preferences (user_id, match_type, match_value, target_tier, priority, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, match_type, match_value) DO UPDATE SET
       target_tier = excluded.target_tier,
       priority = excluded.priority,
       enabled = excluded.enabled,
       updated_at = excluded.updated_at`,
    userId,
    input.matchType,
    val,
    input.targetTier,
    priority,
    enabled,
    now,
    now,
  );
  recomputeCrowdPreferenceTrends();
  const saved = listUserTierPreferences(userId).find(
    (p) => p.matchType === input.matchType && p.matchValue === val,
  );
  return { ok: true, preference: saved };
}

export function toggleUserTierPreference(userId: number, id: number, enabled: boolean): boolean {
  const res = run(
    "UPDATE user_tier_preferences SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?",
    enabled ? 1 : 0,
    new Date().toISOString(),
    id,
    userId,
  );
  recomputeCrowdPreferenceTrends();
  return Number(res.changes ?? 0) > 0;
}

export function deleteUserTierPreference(userId: number, id: number): boolean {
  const res = run("DELETE FROM user_tier_preferences WHERE id = ? AND user_id = ?", id, userId);
  recomputeCrowdPreferenceTrends();
  return Number(res.changes ?? 0) > 0;
}

/* ------------------------------------------------------------------ *
 * P3: 管理员单条全站默认定调（仅影响未设个人调级的默认视图与默认推送）
 * ------------------------------------------------------------------ */

export function setAdminItemTier(
  itemId: number,
  tier: DealTier,
  note?: string,
  actorUserId: number | null = 0,
): { ok: boolean; error?: string; resolution?: TierResolution } {
  const exists = get<{ id: number; ai_keep: number | null; kind: string | null }>(
    "SELECT id, ai_keep, kind FROM items WHERE id = ?",
    itemId,
  );
  if (!exists) return { ok: false, error: "条目不存在" };
  if (exists.ai_keep === 0 || exists.kind === "noise") {
    return { ok: false, error: "该条目已被拦截为噪音/广告，请先在「管理员质检」中放行后再设置默认档位" };
  }
  const now = new Date().toISOString();
  const cleanNote = note ? note.replace(/[\r\n]+/g, " ").trim().slice(0, 120) : null;
  run(
    `INSERT INTO admin_tier_overrides (item_id, tier, note, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET
       tier = excluded.tier,
       note = COALESCE(excluded.note, admin_tier_overrides.note),
       updated_at = excluded.updated_at`,
    itemId,
    tier,
    cleanNote,
    now,
  );
  return { ok: true, resolution: resolveSingleItemTier(itemId, actorUserId) ?? undefined };
}

export function clearAdminItemTier(
  itemId: number,
  actorUserId: number | null = 0,
): { ok: boolean; resolution?: TierResolution } {
  run("DELETE FROM admin_tier_overrides WHERE item_id = ?", itemId);
  return { ok: true, resolution: resolveSingleItemTier(itemId, actorUserId) ?? undefined };
}

/* ------------------------------------------------------------------ *
 * P4: 大数据 / 群体共识聚合引擎（匿名汇总多用户调级与偏好）
 * ------------------------------------------------------------------ */

function aggregateVotes(counts: Partial<Record<DealTier, number>>): {
  tier: DealTier;
  votes: number;
  confidence: number;
} | null {
  const entries = (["urgent", "high", "daily"] as DealTier[])
    .map((tier) => ({ tier, n: Number(counts[tier] ?? 0) }))
    .filter((x) => x.n > 0);
  if (!entries.length) return null;
  const total = entries.reduce((sum, x) => sum + x.n, 0);
  // 同票时取偏保守/稳定档（high > daily > urgent），避免少数票抖动导致误发紧急神车
  const tieBreak: Record<DealTier, number> = { high: 3, daily: 2, urgent: 1 };
  entries.sort((a, b) => b.n - a.n || tieBreak[b.tier] - tieBreak[a.tier]);
  const winner = entries[0]!;
  return {
    tier: winner.tier,
    votes: total,
    confidence: Number((winner.n / total).toFixed(3)),
  };
}

function upsertCrowdRow(
  targetKey: string,
  targetType: "item" | "product" | "pref",
  dist: Partial<Record<DealTier, number>>,
): void {
  const agg = aggregateVotes(dist);
  if (!agg) {
    run("DELETE FROM crowd_tier_consensus WHERE target_key = ?", targetKey);
    return;
  }
  run(
    `INSERT INTO crowd_tier_consensus (target_key, target_type, tier, vote_count, confidence, distribution, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(target_key) DO UPDATE SET
       tier = excluded.tier,
       vote_count = excluded.vote_count,
       confidence = excluded.confidence,
       distribution = excluded.distribution,
       updated_at = excluded.updated_at`,
    targetKey,
    targetType,
    agg.tier,
    agg.votes,
    agg.confidence,
    JSON.stringify(dist),
    new Date().toISOString(),
  );
}

/** 单条增量重算：用户对某条手动调级后毫秒级更新该条目及其同标品的群体共识。 */
export function recomputeCrowdForItem(itemId: number): void {
  const itemRows = all<{ tier: string; n: number }>(
    `SELECT tier, COUNT(DISTINCT user_id) AS n
       FROM user_tier_overrides
      WHERE item_id = ?
      GROUP BY tier`,
    itemId,
  );
  const itemDist: Partial<Record<DealTier, number>> = {};
  for (const r of itemRows) {
    if (isDealTier(r.tier)) itemDist[r.tier] = Number(r.n ?? 0);
  }
  upsertCrowdRow(`item:${itemId}`, "item", itemDist);

  const meta = get<{ product_key: string | null }>("SELECT product_key FROM items WHERE id = ?", itemId);
  if (meta?.product_key) {
    // 同一用户在同标品下只计最新一票，防单人刷票
    const prodRows = all<{ user_id: number; tier: string }>(
      `SELECT u.user_id, u.tier
         FROM user_tier_overrides u
         JOIN items i ON i.id = u.item_id
        WHERE i.product_key = ?
        ORDER BY u.updated_at DESC`,
      meta.product_key,
    );
    const seenUsers = new Set<number>();
    const prodDist: Partial<Record<DealTier, number>> = {};
    for (const r of prodRows) {
      if (seenUsers.has(r.user_id) || !isDealTier(r.tier)) continue;
      seenUsers.add(r.user_id);
      prodDist[r.tier] = (prodDist[r.tier] ?? 0) + 1;
    }
    upsertCrowdRow(`product:${meta.product_key}`, "product", prodDist);
  }
}

/** 汇总全体用户的 P2 个人偏好趋势，供管理员在策略面板查看并一键采纳为全局默认规则。 */
export function recomputeCrowdPreferenceTrends(): number {
  const rows = all<{ match_type: string; match_value: string; target_tier: string; n: number }>(
    `SELECT match_type, LOWER(TRIM(match_value)) AS match_value, target_tier, COUNT(DISTINCT user_id) AS n
       FROM user_tier_preferences
      WHERE enabled = 1
      GROUP BY match_type, LOWER(TRIM(match_value)), target_tier`,
  );
  const grouped = new Map<string, Partial<Record<DealTier, number>>>();
  for (const r of rows) {
    if (!isTierPrefMatchType(r.match_type) || !isDealTier(r.target_tier) || !r.match_value) continue;
    const key = `pref:${r.match_type}:${r.match_value}`;
    const dist = grouped.get(key) ?? {};
    dist[r.target_tier] = (dist[r.target_tier] ?? 0) + Number(r.n ?? 0);
    grouped.set(key, dist);
  }
  tx(() => {
    run("DELETE FROM crowd_tier_consensus WHERE target_type = 'pref'");
    for (const [k, dist] of grouped.entries()) {
      upsertCrowdRow(k, "pref", dist);
    }
  });
  return grouped.size;
}

/** 全量重算大数据群体共识（单条 + 标品 + 偏好趋势）。 */
export function recomputeAllCrowdConsensus(): {
  itemTargets: number;
  productTargets: number;
  prefTrends: number;
  reachedThreshold: number;
} {
  const policy = getAdminTierPolicy();
  const itemRows = all<{ item_id: number; tier: string; n: number }>(
    `SELECT item_id, tier, COUNT(DISTINCT user_id) AS n
       FROM user_tier_overrides
      GROUP BY item_id, tier`,
  );
  const byItem = new Map<number, Partial<Record<DealTier, number>>>();
  for (const r of itemRows) {
    if (!isDealTier(r.tier)) continue;
    const dist = byItem.get(r.item_id) ?? {};
    dist[r.tier] = Number(r.n ?? 0);
    byItem.set(r.item_id, dist);
  }

  const prodRaw = all<{ product_key: string; user_id: number; tier: string }>(
    `SELECT i.product_key, u.user_id, u.tier
       FROM user_tier_overrides u
       JOIN items i ON i.id = u.item_id
      WHERE i.product_key IS NOT NULL AND i.product_key != ''
      ORDER BY u.updated_at DESC`,
  );
  const byProd = new Map<string, { seen: Set<number>; dist: Partial<Record<DealTier, number>> }>();
  for (const r of prodRaw) {
    if (!isDealTier(r.tier)) continue;
    let entry = byProd.get(r.product_key);
    if (!entry) {
      entry = { seen: new Set<number>(), dist: {} };
      byProd.set(r.product_key, entry);
    }
    if (entry.seen.has(r.user_id)) continue;
    entry.seen.add(r.user_id);
    entry.dist[r.tier] = (entry.dist[r.tier] ?? 0) + 1;
  }

  tx(() => {
    run("DELETE FROM crowd_tier_consensus WHERE target_type IN ('item', 'product')");
    for (const [id, dist] of byItem.entries()) upsertCrowdRow(`item:${id}`, "item", dist);
    for (const [pk, entry] of byProd.entries()) upsertCrowdRow(`product:${pk}`, "product", entry.dist);
  });

  const prefTrends = recomputeCrowdPreferenceTrends();
  const reached =
    get<{ n: number }>(
      `SELECT COUNT(*) AS n
         FROM crowd_tier_consensus
        WHERE target_type IN ('item', 'product') AND vote_count >= ? AND confidence >= ?`,
      policy.crowdMinVotes,
      policy.crowdMinRatio,
    )?.n ?? 0;

  return {
    itemTargets: byItem.size,
    productTargets: byProd.size,
    prefTrends,
    reachedThreshold: Number(reached),
  };
}

export function getCrowdConsensusOverview(limit = 20): {
  totalUserOverrides: number;
  totalUserPreferences: number;
  distinctUsers: number;
  adminItemOverrides: number;
  reachedConsensus: number;
  trends: Array<{
    targetKey: string;
    targetType: "item" | "product" | "pref";
    matchType?: TierPrefMatchType;
    matchValue?: string;
    tier: DealTier;
    votes: number;
    confidence: number;
    distribution: Partial<Record<DealTier, number>>;
    updatedAt: string;
  }>;
} {
  const policy = getAdminTierPolicy();
  const totalUserOverrides = get<{ n: number }>("SELECT COUNT(*) AS n FROM user_tier_overrides")?.n ?? 0;
  const totalUserPreferences =
    get<{ n: number }>("SELECT COUNT(*) AS n FROM user_tier_preferences WHERE enabled = 1")?.n ?? 0;
  const distinctUsers =
    get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM user_tier_overrides
         UNION
         SELECT user_id FROM user_tier_preferences
       )`,
    )?.n ?? 0;
  const adminItemOverrides = get<{ n: number }>("SELECT COUNT(*) AS n FROM admin_tier_overrides")?.n ?? 0;
  const reachedConsensus =
    get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM crowd_tier_consensus
        WHERE target_type IN ('item', 'product') AND vote_count >= ? AND confidence >= ?`,
      policy.crowdMinVotes,
      policy.crowdMinRatio,
    )?.n ?? 0;

  const rows = all<{
    target_key: string;
    target_type: string;
    tier: string;
    vote_count: number;
    confidence: number;
    distribution: string;
    updated_at: string;
  }>(
    `SELECT target_key, target_type, tier, vote_count, confidence, distribution, updated_at
       FROM crowd_tier_consensus
      ORDER BY vote_count DESC, confidence DESC, updated_at DESC
      LIMIT ?`,
    limit,
  );

  const trends = rows
    .filter((r) => isDealTier(r.tier))
    .map((r) => {
      let distribution: Partial<Record<DealTier, number>> = {};
      try {
        distribution = JSON.parse(r.distribution || "{}") as Partial<Record<DealTier, number>>;
      } catch {
        distribution = {};
      }
      let matchType: TierPrefMatchType | undefined;
      let matchValue: string | undefined;
      if (r.target_type === "pref" && r.target_key.startsWith("pref:")) {
        const rest = r.target_key.slice(5);
        const idx = rest.indexOf(":");
        if (idx > 0) {
          const mt = rest.slice(0, idx);
          const mv = rest.slice(idx + 1);
          if (isTierPrefMatchType(mt)) {
            matchType = mt;
            matchValue = mv;
          }
        }
      } else if (r.target_type === "product" && r.target_key.startsWith("product:")) {
        matchType = "product_key";
        matchValue = r.target_key.slice(8);
      }
      return {
        targetKey: r.target_key,
        targetType: r.target_type as "item" | "product" | "pref",
        matchType,
        matchValue,
        tier: r.tier as DealTier,
        votes: Number(r.vote_count ?? 0),
        confidence: Number(r.confidence ?? 0),
        distribution,
        updatedAt: r.updated_at,
      };
    });

  return {
    totalUserOverrides: Number(totalUserOverrides),
    totalUserPreferences: Number(totalUserPreferences),
    distinctUsers: Number(distinctUsers),
    adminItemOverrides: Number(adminItemOverrides),
    reachedConsensus: Number(reachedConsensus),
    trends,
  };
}

/* ------------------------------------------------------------------ *
 * 批量 5 级裁决（零 N+1 查询，供列表、详情、统计和推送统一调用）
 * ------------------------------------------------------------------ */

export type TierResolvableItem = {
  id: number;
  title: string;
  summary?: string | null;
  category?: string | null;
  kind?: string | null;
  ai_keep?: number | null;
  deal_tier?: string | null;
  deal_platform?: string | null;
  deal_channel?: string | null;
  product_key?: string | null;
  price_signal?: string | null;
};

function parseCrowdRow(r: {
  target_key: string;
  target_type: string;
  tier: string;
  vote_count: number;
  confidence: number;
  distribution: string;
  updated_at: string;
}): CrowdConsensusRecord | null {
  if (!isDealTier(r.tier)) return null;
  let distribution: Partial<Record<DealTier, number>> = {};
  try {
    distribution = JSON.parse(r.distribution || "{}") as Partial<Record<DealTier, number>>;
  } catch {
    distribution = {};
  }
  return {
    targetKey: r.target_key,
    targetType: r.target_type as "item" | "product" | "pref",
    tier: r.tier,
    votes: Number(r.vote_count ?? 0),
    confidence: Number(r.confidence ?? 0),
    distribution,
    updatedAt: r.updated_at,
  };
}

function queryInChunks<T>(
  values: (string | number)[],
  buildQuery: (placeholders: string) => string,
  extraPrefix: (string | number)[] = [],
  chunkSize = 400,
): T[] {
  if (!values.length) return [];
  const out: T[] = [];
  for (let i = 0; i < values.length; i += chunkSize) {
    const slice = values.slice(i, i + chunkSize);
    const ph = slice.map(() => "?").join(",");
    out.push(...all<T>(buildQuery(ph), ...extraPrefix, ...slice));
  }
  return out;
}

export function resolveTiersForItems(
  items: readonly TierResolvableItem[],
  userId: number | null,
): Map<number, TierResolution> {
  const result = new Map<number, TierResolution>();
  if (!items.length) return result;

  const policy = getAdminTierPolicy();
  const ids = [...new Set(items.map((x) => x.id))];
  const productKeys = [...new Set(items.map((x) => x.product_key).filter((x): x is string => Boolean(x)))];

  // 1) 管理员单条默认覆盖 (P3)
  const adminMap = new Map<number, DealTier>();
  const adminRows = queryInChunks<{ item_id: number; tier: string }>(
    ids,
    (ph) => `SELECT item_id, tier FROM admin_tier_overrides WHERE item_id IN (${ph})`,
  );
  for (const r of adminRows) {
    if (isDealTier(r.tier)) adminMap.set(r.item_id, r.tier);
  }

  // 2) 大数据群体共识 (P4)
  const crowdKeys = [...ids.map((id) => `item:${id}`), ...productKeys.map((pk) => `product:${pk}`)];
  const crowdMap = new Map<string, CrowdConsensusRecord>();
  const crowdRows = queryInChunks<{
    target_key: string;
    target_type: string;
    tier: string;
    vote_count: number;
    confidence: number;
    distribution: string;
    updated_at: string;
  }>(
    crowdKeys,
    (ph) =>
      `SELECT target_key, target_type, tier, vote_count, confidence, distribution, updated_at
         FROM crowd_tier_consensus
        WHERE target_key IN (${ph})`,
  );
  for (const r of crowdRows) {
    const parsed = parseCrowdRow(r);
    if (parsed) crowdMap.set(parsed.targetKey, parsed);
  }

  // 3) 用户个人层 (P1 单条 + P2 偏好规则)
  const userItemMap = new Map<number, DealTier>();
  let userPrefs: UserTierPreference[] = [];
  if (userId !== null) {
    const uRows = queryInChunks<{ item_id: number; tier: string }>(
      ids,
      (ph) => `SELECT item_id, tier FROM user_tier_overrides WHERE user_id = ? AND item_id IN (${ph})`,
      [userId],
    );
    for (const r of uRows) {
      if (isDealTier(r.tier)) userItemMap.set(r.item_id, r.tier);
    }
    userPrefs = listUserTierPreferences(userId);
  }

  for (const it of items) {
    const aiKeep = it.ai_keep === undefined || it.ai_keep === null ? null : it.ai_keep === 1;
    const aiTier = isDealTier(it.deal_tier) ? it.deal_tier : null;
    const res = resolveLayeredTier({
      item: {
        title: it.title,
        summary: it.summary ?? null,
        category: it.category ?? null,
        kind: it.kind ?? null,
        aiKeep,
        aiTier,
        dealPlatform: it.deal_platform ?? null,
        dealChannel: it.deal_channel ?? null,
        productKey: it.product_key ?? null,
        priceSignal: it.price_signal ?? null,
      },
      userItemTier: userItemMap.get(it.id) ?? null,
      userPreferences: userPrefs,
      adminItemTier: adminMap.get(it.id) ?? null,
      adminPolicy: policy,
      crowdItem: crowdMap.get(`item:${it.id}`) ?? null,
      crowdProduct: it.product_key ? (crowdMap.get(`product:${it.product_key}`) ?? null) : null,
    });
    result.set(it.id, res);
  }

  return result;
}

export function resolveSingleItemTier(itemId: number, userId: number | null): TierResolution | null {
  const row = get<TierResolvableItem>(
    `SELECT id, title, SUBSTR(summary, 1, 300) AS summary, category, kind, ai_keep, deal_tier,
            deal_platform, deal_channel, product_key, price_signal
       FROM items WHERE id = ?`,
    itemId,
  );
  if (!row) return null;
  return resolveTiersForItems([row], userId).get(itemId) ?? null;
}

/** 判断是否存在任意需要动态叠加的 P1/P2/P3/P4 调级规则或覆盖。 */
export function hasActiveTierOverrides(userId: number | null): boolean {
  const policy = getAdminTierPolicy();
  if (policy.rules.some((r) => r.enabled)) return true;
  if ((get<{ n: number }>("SELECT COUNT(*) AS n FROM admin_tier_overrides")?.n ?? 0) > 0) return true;
  if (
    policy.enableCrowdConsensus &&
    (get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM crowd_tier_consensus WHERE target_type IN ('item', 'product') AND vote_count >= ? AND confidence >= ?",
      policy.crowdMinVotes,
      policy.crowdMinRatio,
    )?.n ?? 0) > 0
  ) {
    return true;
  }
  if (userId !== null) {
    if ((get<{ n: number }>("SELECT COUNT(*) AS n FROM user_tier_overrides WHERE user_id = ?", userId)?.n ?? 0) > 0) {
      return true;
    }
    if (
      (get<{ n: number }>("SELECT COUNT(*) AS n FROM user_tier_preferences WHERE user_id = ? AND enabled = 1", userId)
        ?.n ?? 0) > 0
    ) {
      return true;
    }
  }
  return false;
}
