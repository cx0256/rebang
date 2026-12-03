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
const CROWD_DEBOUNCE_MS = 1200;

export type BehaviorEventType = "open_url" | "star" | "ignore" | "block" | "tier_vote";

export type CrowdTrendDigest = {
  windowHours: number;
  activeUsers: number;
  totalEvents: number;
  risingTopics: Array<{ term: string; score: number; users: number; stars: number; opens: number }>;
  negativeSignals: Array<{ term: string; ratio: number; users: number; negatives: number; regionalIgnored: number }>;
  regionalTrends: Array<{ region: string; label: string; hotScore: number; users: number }>;
  summaryLines: string[];
};

const REGION_MATCHERS: ReadonlyArray<{ region: string; re: RegExp }> = [
  { region: "东北", re: /东北|黑吉辽|黑龙江|哈尔滨|吉林|长春|辽宁|沈阳|大连/ },
  { region: "京津冀", re: /京津冀/ },
  { region: "北京", re: /北京/ },
  { region: "天津", re: /天津/ },
  { region: "江浙沪", re: /江浙沪(?:皖)?/ },
  { region: "上海", re: /上海/ },
  { region: "江苏", re: /江苏|南京|苏州|无锡|常州/ },
  { region: "浙江", re: /浙江|杭州|宁波|温州/ },
  { region: "广东", re: /广东|广州|深圳|佛山|东莞|珠三角|大湾区/ },
  { region: "川渝", re: /川渝|四川|重庆|成都/ },
  { region: "湖北", re: /湖北|武汉/ },
  { region: "湖南", re: /湖南|长沙/ },
  { region: "福建", re: /福建|福州|厦门/ },
  { region: "山东", re: /山东|青岛|济南/ },
  { region: "河南", re: /河南|郑州/ },
  { region: "陕西", re: /陕西|西安/ },
  { region: "安徽", re: /安徽|合肥/ },
  { region: "港澳台", re: /香港|澳门|台湾|港澳|港服|台服/ },
  { region: "海外", re: /美区|日区|欧区|韩服|海外/ },
  { region: "限定地区", re: /仅限部分地区|指定地区|部分省份|部分城市|限地区|限区域|当地可用/ },
];

/** 从标题与摘要中提取地域限定标签（未命中则返回 null，表示全国通用）。 */
export function extractDealRegion(text: string): string | null {
  if (!text) return null;
  for (const m of REGION_MATCHERS) {
    if (m.re.test(text)) return m.region;
  }
  return null;
}

/** 归一化用户显式或会话传入的地域标识。 */
export function normalizeUserRegion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().slice(0, 32);
  if (!s) return null;
  return extractDealRegion(s) ?? s;
}

/** 指数时间衰减权重（最低保留 0.15，避免历史共识彻底归零）。 */
export function computeTimeDecay(iso: string | null | undefined, nowMs = Date.now(), halfLifeHours = 72): number {
  if (!iso) return 0.5;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0.5;
  const ageHours = Math.max(0, (nowMs - ts) / 3_600_000);
  const decay = Math.pow(0.5, ageHours / Math.max(1, halfLifeHours));
  return Number(Math.max(0.15, Math.min(1, decay)).toFixed(3));
}

function resolveBaseUserWeight(trustLevel: number | null | undefined, disabled: number | null | undefined): number {
  if (disabled === 1) return 0;
  const tl = Number(trustLevel ?? 0);
  if (tl >= 3) return 1.2;
  if (tl === 2) return 1.0;
  return 0.85;
}

function getUserCredibility(userId: number): number {
  if (userId === 0) return 1.5;
  if (userId < 0) return 0;
  const row = get<{ trust_level: number; disabled: number }>(
    "SELECT trust_level, disabled FROM users WHERE id = ?",
    userId,
  );
  if (!row) return 0.85;
  const base = resolveBaseUserWeight(row.trust_level, row.disabled);
  if (base <= 0) return 0;
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const burst = get<{ n: number; distinct_tiers: number }>(
    `SELECT COUNT(*) AS n, COUNT(DISTINCT tier) AS distinct_tiers
       FROM user_tier_overrides
      WHERE user_id = ? AND updated_at >= ?`,
    userId,
    since,
  );
  if ((burst?.n ?? 0) >= 25 && (burst?.distinct_tiers ?? 0) <= 1) return 0.35;
  return base;
}

function loadUserCredibilityMap(): Map<number, number> {
  const weights = new Map<number, number>([[0, 1.5]]);
  const users = all<{ id: number; trust_level: number; disabled: number }>(
    "SELECT id, trust_level, disabled FROM users",
  );
  for (const u of users) {
    weights.set(u.id, resolveBaseUserWeight(u.trust_level, u.disabled));
  }
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const bursts = all<{ user_id: number; n: number; distinct_tiers: number }>(
    `SELECT user_id, COUNT(*) AS n, COUNT(DISTINCT tier) AS distinct_tiers
       FROM user_tier_overrides
      WHERE updated_at >= ?
      GROUP BY user_id
      HAVING n >= 25 AND distinct_tiers <= 1`,
    since,
  );
  for (const b of bursts) {
    weights.set(b.user_id, 0.35);
  }
  return weights;
}

const pendingCrowdItems = new Set<number>();
let pendingPrefTrends = false;
let crowdFlushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureCrowdFlushScheduled(): void {
  if (crowdFlushTimer) return;
  crowdFlushTimer = setTimeout(() => {
    crowdFlushTimer = null;
    try {
      flushPendingCrowdRecomputes();
    } catch {
      // 忽略关闭数据库连接后的残留异步调度
    }
  }, CROWD_DEBOUNCE_MS);
  crowdFlushTimer.unref?.();
}

/** 异步合并调度：用户调级后立即返回，后台去重防抖聚合群体共识，避免频繁写锁阻塞。 */
export function scheduleCrowdRecomputeForItem(itemId: number): void {
  if (!Number.isSafeInteger(itemId) || itemId < 1) return;
  pendingCrowdItems.add(itemId);
  ensureCrowdFlushScheduled();
}

export function scheduleCrowdPreferenceTrendsRecompute(): void {
  pendingPrefTrends = true;
  ensureCrowdFlushScheduled();
}

/** 立即冲刷队列中的群体共识重算任务（用于关停前落盘、测试验证与管理员手动触发）。 */
export function flushPendingCrowdRecomputes(): { items: number; prefsUpdated: boolean } {
  if (crowdFlushTimer) {
    clearTimeout(crowdFlushTimer);
    crowdFlushTimer = null;
  }
  const itemIds = [...pendingCrowdItems];
  const runPrefs = pendingPrefTrends;
  pendingCrowdItems.clear();
  pendingPrefTrends = false;

  if (!itemIds.length && !runPrefs) return { items: 0, prefsUpdated: false };
  if (itemIds.length) {
    tx(() => {
      for (const id of itemIds) recomputeCrowdForItem(id);
    });
  }
  if (runPrefs) {
    recomputeCrowdPreferenceTrends();
  }
  return { items: itemIds.length, prefsUpdated: runPrefs };
}

export function resetPendingCrowdRecomputes(): void {
  if (crowdFlushTimer) {
    clearTimeout(crowdFlushTimer);
    crowdFlushTimer = null;
  }
  pendingCrowdItems.clear();
  pendingPrefTrends = false;
}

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
  recordItemBehaviorEvent({ itemId, userId, eventType: "tier_vote", weight: tier === "daily" ? 0.8 : 1.2, at: now });
  scheduleCrowdRecomputeForItem(itemId);
  return { ok: true, resolution: resolveSingleItemTier(itemId, userId) ?? undefined };
}

export function clearUserItemTier(userId: number, itemId: number): { ok: boolean; resolution?: TierResolution } {
  run("DELETE FROM user_tier_overrides WHERE user_id = ? AND item_id = ?", userId, itemId);
  scheduleCrowdRecomputeForItem(itemId);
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
  scheduleCrowdPreferenceTrendsRecompute();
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
  scheduleCrowdPreferenceTrendsRecompute();
  return Number(res.changes ?? 0) > 0;
}

export function deleteUserTierPreference(userId: number, id: number): boolean {
  const res = run("DELETE FROM user_tier_preferences WHERE id = ? AND user_id = ?", id, userId);
  scheduleCrowdPreferenceTrendsRecompute();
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

const BEHAVIOR_BASE_WEIGHTS: Record<BehaviorEventType, number> = {
  open_url: 0.45,
  star: 1.0,
  ignore: 0.7,
  block: 1.0,
  tier_vote: 1.2,
};

/** 记录用户隐式/显式行为信号（按 item + user + eventType + 自然日去重），供异步统计与趋势提炼。 */
export function recordItemBehaviorEvent(params: {
  itemId: number;
  userId: number;
  eventType: BehaviorEventType;
  region?: string | null;
  weight?: number;
  at?: string;
}): { ok: boolean; recorded: boolean } {
  if (!Number.isSafeInteger(params.itemId) || params.itemId < 1) return { ok: false, recorded: false };
  const cred = getUserCredibility(params.userId);
  if (cred <= 0) return { ok: true, recorded: false };
  const exists = get<{ id: number }>("SELECT id FROM items WHERE id = ?", params.itemId);
  if (!exists) return { ok: false, recorded: false };

  const now = params.at ?? new Date().toISOString();
  const dayBucket = now.slice(0, 10);
  const base = BEHAVIOR_BASE_WEIGHTS[params.eventType] ?? 0.5;
  const mult =
    typeof params.weight === "number" && Number.isFinite(params.weight)
      ? Math.min(Math.max(params.weight, 0.1), 2.0)
      : 1.0;
  const finalWeight = Number((base * mult * cred).toFixed(3));
  const cleanRegion = normalizeUserRegion(params.region);

  run(
    `INSERT INTO item_behavior_events (item_id, user_id, event_type, region, weight, day_bucket, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(item_id, user_id, event_type, day_bucket) DO UPDATE SET
       weight = MAX(item_behavior_events.weight, excluded.weight),
       region = COALESCE(excluded.region, item_behavior_events.region),
       created_at = excluded.created_at`,
    params.itemId,
    params.userId,
    params.eventType,
    cleanRegion,
    finalWeight,
    dayBucket,
    now,
  );
  return { ok: true, recorded: true };
}

export function recordBatchItemBehaviorEvents(
  userId: number,
  itemIds: ReadonlyArray<number>,
  eventType: BehaviorEventType,
  region?: string | null,
): number {
  const uniqueIds = [...new Set(itemIds.filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 100);
  if (!uniqueIds.length) return 0;
  let recorded = 0;
  tx(() => {
    for (const id of uniqueIds) {
      if (recordItemBehaviorEvent({ itemId: id, userId, eventType, region }).recorded) recorded += 1;
    }
  });
  return recorded;
}

/** 新增屏蔽词时，顺带给近期命中的活跃条目记一次 block 负反馈，用于统计屏蔽趋势。 */
export function recordBlockBehaviorByPattern(
  userId: number,
  pattern: string,
  scope = "all",
  region?: string | null,
): number {
  const kw = pattern.trim().toLowerCase();
  if (!kw || kw.length < 2) return 0;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const candidates = all<{ id: number; source_id: string; title: string; summary: string | null }>(
    `SELECT id, source_id, title, summary
       FROM items
      WHERE status = 'active' AND first_seen_at >= ?
      ORDER BY first_seen_at DESC
      LIMIT 200`,
    since,
  );
  const matched: number[] = [];
  for (const row of candidates) {
    if (scope !== "all" && row.source_id !== scope) continue;
    const text = `${row.title} ${row.summary ?? ""}`.toLowerCase();
    if (text.includes(kw)) {
      matched.push(row.id);
      if (matched.length >= 25) break;
    }
  }
  return recordBatchItemBehaviorEvents(userId, matched, "block", region);
}

/* ------------------------------------------------------------------ *
 * P4: 大数据 / 群体共识聚合引擎（时间衰减 + 用户可信度 + 地域隔离）
 * ------------------------------------------------------------------ */

function roundScore(v: number): number {
  return Number(v.toFixed(2));
}

function aggregateVotes(
  counts: Partial<Record<DealTier, number>>,
  distinctCount?: number,
): {
  tier: DealTier;
  votes: number;
  confidence: number;
  roundedDist: Partial<Record<DealTier, number>>;
} | null {
  const entries = (["urgent", "high", "daily"] as DealTier[])
    .map((tier) => ({ tier, n: Number(counts[tier] ?? 0) }))
    .filter((x) => x.n > 0);
  if (!entries.length) return null;
  const totalWeight = entries.reduce((sum, x) => sum + x.n, 0);
  if (totalWeight <= 0) return null;
  // 同票权重时取偏保守/稳定档（high > daily > urgent），避免少数票抖动导致误发紧急神车
  const tieBreak: Record<DealTier, number> = { high: 3, daily: 2, urgent: 1 };
  entries.sort((a, b) => b.n - a.n || tieBreak[b.tier] - tieBreak[a.tier]);
  const winner = entries[0]!;
  const roundedDist: Partial<Record<DealTier, number>> = {};
  for (const e of entries) roundedDist[e.tier] = roundScore(e.n);
  return {
    tier: winner.tier,
    votes: typeof distinctCount === "number" ? distinctCount : Math.round(totalWeight),
    confidence: Number((winner.n / totalWeight).toFixed(3)),
    roundedDist,
  };
}

function upsertCrowdRow(
  targetKey: string,
  targetType: "item" | "product" | "pref",
  dist: Partial<Record<DealTier, number>>,
  distinctCount?: number,
): void {
  const agg = aggregateVotes(dist, distinctCount);
  if (!agg || agg.votes <= 0) {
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
    JSON.stringify(agg.roundedDist),
    new Date().toISOString(),
  );
}

/** 使用时间衰减与可信度加权汇总单条投票，并在有显式投票时叠加地域隔离后的隐式行为微调。 */
function buildWeightedItemDist(params: {
  votes: ReadonlyArray<{ user_id: number; tier: string; updated_at: string }>;
  itemRegion: string | null;
  behaviorEvents: ReadonlyArray<{ user_id: number; event_type: string; region: string | null; weight: number; created_at: string }>;
  userWeights: Map<number, number>;
  nowMs: number;
}): { dist: Partial<Record<DealTier, number>>; distinctVoters: number } {
  const dist: Partial<Record<DealTier, number>> = {};
  const voters = new Set<number>();
  for (const r of params.votes) {
    if (!isDealTier(r.tier)) continue;
    const cred = params.userWeights.get(r.user_id) ?? 0.85;
    if (cred <= 0) continue;
    voters.add(r.user_id);
    const w = cred * computeTimeDecay(r.updated_at, params.nowMs, 72);
    dist[r.tier] = (dist[r.tier] ?? 0) + w;
  }
  if (voters.size > 0 && params.behaviorEvents.length > 0) {
    let posNudge = 0;
    let negNudge = 0;
    for (const ev of params.behaviorEvents) {
      // 已主动投票用户的行为不再重复叠加，防止单人刷权重
      if (voters.has(ev.user_id)) continue;
      const decay = computeTimeDecay(ev.created_at, params.nowMs, 24);
      const base = Math.min(Number(ev.weight ?? 0.5), 1.5) * decay * 0.25;
      if (ev.event_type === "star") {
        posNudge += base;
      } else if (ev.event_type === "block" || ev.event_type === "ignore") {
        // 地域隔离：若条目限定地区且负反馈来自其他地区/未知地区，大幅降低其对默认降级的拖累
        const isCrossRegion = Boolean(params.itemRegion && (!ev.region || ev.region !== params.itemRegion));
        negNudge += isCrossRegion ? base * 0.25 : base;
      }
    }
    if (posNudge > 0) dist.high = (dist.high ?? 0) + Math.min(posNudge, 0.9);
    if (negNudge > 0) dist.daily = (dist.daily ?? 0) + Math.min(negNudge, 0.9);
  }
  return { dist, distinctVoters: voters.size };
}

/** 单条增量重算：将单条目投票按时间衰减+用户可信度聚合入群体共识及同标品共识。 */
export function recomputeCrowdForItem(itemId: number): void {
  const nowMs = Date.now();
  const userWeights = loadUserCredibilityMap();
  const meta = get<{ product_key: string | null; title: string; summary: string | null }>(
    "SELECT product_key, title, summary FROM items WHERE id = ?",
    itemId,
  );
  const itemRows = all<{ user_id: number; tier: string; updated_at: string }>(
    `SELECT user_id, tier, updated_at
       FROM user_tier_overrides
      WHERE item_id = ?`,
    itemId,
  );
  const behaviorEvents = all<{ user_id: number; event_type: string; region: string | null; weight: number; created_at: string }>(
    `SELECT user_id, event_type, region, weight, created_at
       FROM item_behavior_events
      WHERE item_id = ? AND event_type IN ('star', 'block', 'ignore')
      ORDER BY created_at DESC
      LIMIT 100`,
    itemId,
  );
  const itemRegion = meta ? extractDealRegion(`${meta.title} ${meta.summary ?? ""}`) : null;
  const { dist, distinctVoters } = buildWeightedItemDist({
    votes: itemRows,
    itemRegion,
    behaviorEvents,
    userWeights,
    nowMs,
  });
  upsertCrowdRow(`item:${itemId}`, "item", dist, distinctVoters);

  if (meta?.product_key) {
    // 同一用户在同标品下只计最新一票，防单人刷票，并叠加时间衰减与可信度
    const prodRows = all<{ user_id: number; tier: string; updated_at: string }>(
      `SELECT u.user_id, u.tier, u.updated_at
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
      const cred = userWeights.get(r.user_id) ?? 0.85;
      if (cred <= 0) continue;
      seenUsers.add(r.user_id);
      const w = cred * computeTimeDecay(r.updated_at, nowMs, 72);
      prodDist[r.tier] = (prodDist[r.tier] ?? 0) + w;
    }
    upsertCrowdRow(`product:${meta.product_key}`, "product", prodDist, seenUsers.size);
  }
}

/** 汇总全体用户的 P2 个人偏好趋势，供管理员在策略面板查看并一键采纳为全局默认规则。 */
export function recomputeCrowdPreferenceTrends(): number {
  const userWeights = loadUserCredibilityMap();
  const nowMs = Date.now();
  const rows = all<{ user_id: number; match_type: string; match_value: string; target_tier: string; updated_at: string }>(
    `SELECT user_id, match_type, LOWER(TRIM(match_value)) AS match_value, target_tier, updated_at
       FROM user_tier_preferences
      WHERE enabled = 1`,
  );
  const grouped = new Map<string, { users: Set<number>; dist: Partial<Record<DealTier, number>> }>();
  for (const r of rows) {
    if (!isTierPrefMatchType(r.match_type) || !isDealTier(r.target_tier) || !r.match_value) continue;
    const cred = userWeights.get(r.user_id) ?? 0.85;
    if (cred <= 0) continue;
    const key = `pref:${r.match_type}:${r.match_value}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = { users: new Set<number>(), dist: {} };
      grouped.set(key, entry);
    }
    entry.users.add(r.user_id);
    const w = cred * computeTimeDecay(r.updated_at, nowMs, 168);
    entry.dist[r.target_tier] = (entry.dist[r.target_tier] ?? 0) + w;
  }
  tx(() => {
    run("DELETE FROM crowd_tier_consensus WHERE target_type = 'pref'");
    for (const [k, entry] of grouped.entries()) {
      upsertCrowdRow(k, "pref", entry.dist, entry.users.size);
    }
  });
  return grouped.size;
}

/** 全量重算大数据群体共识（单条 + 标品 + 偏好趋势），顺带清理 30 天前过期行为流。 */
export function recomputeAllCrowdConsensus(): {
  itemTargets: number;
  productTargets: number;
  prefTrends: number;
  reachedThreshold: number;
} {
  // 先冲刷尚未落盘的防抖队列，避免与全量任务重复/遗漏
  pendingCrowdItems.clear();
  pendingPrefTrends = false;
  if (crowdFlushTimer) {
    clearTimeout(crowdFlushTimer);
    crowdFlushTimer = null;
  }

  const nowMs = Date.now();
  const expireBefore = new Date(nowMs - 30 * 86_400_000).toISOString();
  run("DELETE FROM item_behavior_events WHERE created_at < ?", expireBefore);

  const policy = getAdminTierPolicy();
  const userWeights = loadUserCredibilityMap();
  const itemRows = all<{ item_id: number; user_id: number; tier: string; updated_at: string; title: string; summary: string | null }>(
    `SELECT u.item_id, u.user_id, u.tier, u.updated_at, i.title, i.summary
       FROM user_tier_overrides u
       JOIN items i ON i.id = u.item_id`,
  );
  const votesByItem = new Map<
    number,
    { itemRegion: string | null; votes: Array<{ user_id: number; tier: string; updated_at: string }> }
  >();
  for (const r of itemRows) {
    if (!isDealTier(r.tier)) continue;
    let entry = votesByItem.get(r.item_id);
    if (!entry) {
      entry = { itemRegion: extractDealRegion(`${r.title} ${r.summary ?? ""}`), votes: [] };
      votesByItem.set(r.item_id, entry);
    }
    entry.votes.push({ user_id: r.user_id, tier: r.tier, updated_at: r.updated_at });
  }

  const recentEvents = all<{ item_id: number; user_id: number; event_type: string; region: string | null; weight: number; created_at: string }>(
    `SELECT item_id, user_id, event_type, region, weight, created_at
       FROM item_behavior_events
      WHERE event_type IN ('star', 'block', 'ignore')
      ORDER BY created_at DESC
      LIMIT 4000`,
  );
  const eventsByItem = new Map<number, typeof recentEvents>();
  for (const ev of recentEvents) {
    if (!votesByItem.has(ev.item_id)) continue;
    const arr = eventsByItem.get(ev.item_id) ?? [];
    arr.push(ev);
    eventsByItem.set(ev.item_id, arr);
  }

  const prodRaw = all<{ product_key: string; user_id: number; tier: string; updated_at: string }>(
    `SELECT i.product_key, u.user_id, u.tier, u.updated_at
       FROM user_tier_overrides u
       JOIN items i ON i.id = u.item_id
      WHERE i.product_key IS NOT NULL AND i.product_key != ''
      ORDER BY u.updated_at DESC`,
  );
  const byProd = new Map<string, { seen: Set<number>; dist: Partial<Record<DealTier, number>> }>();
  for (const r of prodRaw) {
    if (!isDealTier(r.tier)) continue;
    const cred = userWeights.get(r.user_id) ?? 0.85;
    if (cred <= 0) continue;
    let entry = byProd.get(r.product_key);
    if (!entry) {
      entry = { seen: new Set<number>(), dist: {} };
      byProd.set(r.product_key, entry);
    }
    if (entry.seen.has(r.user_id)) continue;
    entry.seen.add(r.user_id);
    const w = cred * computeTimeDecay(r.updated_at, nowMs, 72);
    entry.dist[r.tier] = (entry.dist[r.tier] ?? 0) + w;
  }

  tx(() => {
    run("DELETE FROM crowd_tier_consensus WHERE target_type IN ('item', 'product')");
    for (const [id, entry] of votesByItem.entries()) {
      const { dist, distinctVoters } = buildWeightedItemDist({
        votes: entry.votes,
        itemRegion: entry.itemRegion,
        behaviorEvents: eventsByItem.get(id) ?? [],
        userWeights,
        nowMs,
      });
      upsertCrowdRow(`item:${id}`, "item", dist, distinctVoters);
    }
    for (const [pk, entry] of byProd.entries()) upsertCrowdRow(`product:${pk}`, "product", entry.dist, entry.seen.size);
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
    itemTargets: votesByItem.size,
    productTargets: byProd.size,
    prefTrends,
    reachedThreshold: Number(reached),
  };
}

const TOPIC_STOPWORDS = new Set([
  "线报", "好单线报", "线报酷", "淘宝", "天猫", "京东", "拼多多", "抖音", "美团", "饿了么",
  "优惠", "活动", "红包", "包邮", "立减", "到手", "神价", "好价", "特价", "凑单", "叠加",
  "福利", "官方", "旗舰店", "自营", "plus", "vip", "bug", "京东自营",
]);

function extractBehaviorTopics(title: string, productKey: string | null): string[] {
  const out: string[] = [];
  const cleanTitle = title
    .replace(/\[[^\]]{1,24}\]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\d+(?:\.\d+)?\s*(?:元|块|折|件|盒|瓶|包|袋|g|kg|ml|l|gb|tb|\/[^\s]+)/gi, " ")
    .trim();

  if (productKey && productKey.trim().length >= 2 && productKey.length <= 24) {
    out.push(productKey.trim());
  }
  // 抽取连续汉字或英文品牌词（2~10字），剔除泛词
  for (const m of cleanTitle.matchAll(/[A-Za-z][A-Za-z0-9-]{2,15}|[\u4e00-\u9fa5]{2,8}/g)) {
    const token = m[0].trim();
    const low = token.toLowerCase();
    if (TOPIC_STOPWORDS.has(low)) continue;
    if (!out.includes(token)) out.push(token);
    if (out.length >= 2) break;
  }
  return out;
}

/**
 * 多维行为统计学预聚合（时间衰减 + 地域隔离 + 可信度加权）：
 * 无论全站点击达到何种量级，均先经 SQL + 内存统计压缩为 <=450 字紧凑摘要再喂给 AI 蒸馏模型。
 */
export function buildCrowdTrendDigest(windowHours = 168): CrowdTrendDigest {
  const nowMs = Date.now();
  const safeWindow = Math.min(Math.max(Math.round(windowHours), 1), 720);
  const sinceIso = new Date(nowMs - safeWindow * 3_600_000).toISOString();

  const events = all<{
    item_id: number;
    user_id: number;
    event_type: string;
    region: string | null;
    weight: number;
    created_at: string;
    title: string;
    summary: string | null;
    product_key: string | null;
  }>(
    `SELECT e.item_id, e.user_id, e.event_type, e.region, e.weight, e.created_at,
            i.title, i.summary, i.product_key
       FROM item_behavior_events e
       JOIN items i ON i.id = e.item_id
      WHERE e.created_at >= ?
      ORDER BY e.created_at DESC
      LIMIT 3000`,
    sinceIso,
  );

  const activeUsersSet = new Set<number>();
  type TopicAgg = {
    term: string;
    users: Set<number>;
    posScore: number;
    negScore: number;
    stars: number;
    opens: number;
    negatives: number;
    regionalIgnored: number;
  };
  type RegionAgg = {
    region: string;
    users: Set<number>;
    hotScore: number;
    sampleTitle: string;
  };

  const topics = new Map<string, TopicAgg>();
  const regions = new Map<string, RegionAgg>();

  for (const ev of events) {
    activeUsersSet.add(ev.user_id);
    const decay = computeTimeDecay(ev.created_at, nowMs, 24);
    const w = Math.max(0.1, Number(ev.weight ?? 0.5)) * decay;
    const itemRegion = extractDealRegion(`${ev.title} ${ev.summary ?? ""}`);

    if (itemRegion && (ev.event_type === "star" || ev.event_type === "open_url" || ev.event_type === "tier_vote")) {
      let rAgg = regions.get(itemRegion);
      if (!rAgg) {
        rAgg = { region: itemRegion, users: new Set<number>(), hotScore: 0, sampleTitle: ev.title.slice(0, 22) };
        regions.set(itemRegion, rAgg);
      }
      rAgg.users.add(ev.user_id);
      rAgg.hotScore += w;
    }

    const terms = extractBehaviorTopics(ev.title, ev.product_key);
    for (const term of terms) {
      const key = term.toLowerCase();
      let tAgg = topics.get(key);
      if (!tAgg) {
        tAgg = {
          term,
          users: new Set<number>(),
          posScore: 0,
          negScore: 0,
          stars: 0,
          opens: 0,
          negatives: 0,
          regionalIgnored: 0,
        };
        topics.set(key, tAgg);
      }
      tAgg.users.add(ev.user_id);

      if (ev.event_type === "star") {
        tAgg.posScore += w * 1.6;
        tAgg.stars += 1;
      } else if (ev.event_type === "open_url") {
        tAgg.posScore += w * 0.7;
        tAgg.opens += 1;
      } else if (ev.event_type === "tier_vote") {
        tAgg.posScore += w * 1.1;
      } else if (ev.event_type === "block" || ev.event_type === "ignore") {
        if (itemRegion && (!ev.region || ev.region !== itemRegion)) {
          // 地域限定商品被跨区/未填地区用户忽略，只作温和隔离计数，避免污染全局屏蔽倾向
          tAgg.regionalIgnored += 1;
          tAgg.negScore += w * 0.2;
        } else {
          tAgg.negatives += 1;
          tAgg.negScore += w * (ev.event_type === "block" ? 1.6 : 1.0);
        }
      }
    }
  }

  const risingTopics = [...topics.values()]
    .filter((t) => t.posScore >= 1.5 && t.posScore > t.negScore * 1.5)
    .sort((a, b) => b.posScore - a.posScore || b.users.size - a.users.size)
    .slice(0, 5)
    .map((t) => ({
      term: t.term,
      score: roundScore(t.posScore),
      users: t.users.size,
      stars: t.stars,
      opens: t.opens,
    }));

  const negativeSignals = [...topics.values()]
    .filter((t) => t.negatives > 0 && t.negScore >= 1.4 && t.negScore > t.posScore * 1.2)
    .sort((a, b) => b.negScore - a.negScore || b.negatives - a.negatives)
    .slice(0, 5)
    .map((t) => ({
      term: t.term,
      ratio: Number((t.negScore / Math.max(t.negScore + t.posScore, 0.1)).toFixed(2)),
      users: t.users.size,
      negatives: t.negatives,
      regionalIgnored: t.regionalIgnored,
    }));

  const regionalTrends = [...regions.values()]
    .filter((r) => r.hotScore >= 1.0)
    .sort((a, b) => b.hotScore - a.hotScore)
    .slice(0, 4)
    .map((r) => ({
      region: r.region,
      label: `${r.region}限定热议（如「${r.sampleTitle}」）`,
      hotScore: roundScore(r.hotScore),
      users: r.users.size,
    }));

  const consensusRows = all<{ target_key: string; target_type: string; tier: string; vote_count: number; confidence: number }>(
    `SELECT target_key, target_type, tier, vote_count, confidence
       FROM crowd_tier_consensus
      WHERE target_type IN ('product', 'pref') AND vote_count >= 2 AND confidence >= 0.6
      ORDER BY vote_count DESC, confidence DESC
      LIMIT 5`,
  );

  const summaryLines: string[] = [];
  if (risingTopics.length) {
    summaryLines.push(
      `高点击/高收藏上升主题：${risingTopics.map((x) => `${x.term}(热度${x.score}/${x.users}人)`).join("、")}`,
    );
  }
  if (negativeSignals.length) {
    summaryLines.push(
      `高频屏蔽/忽略主题：${negativeSignals.map((x) => `${x.term}(负向率${Math.round(x.ratio * 100)}%/${x.users}人)`).join("、")}`,
    );
  }
  if (regionalTrends.length) {
    summaryLines.push(
      `地域限定热点（已做跨区隔离）：${regionalTrends.map((x) => `${x.region}·热度${x.hotScore}`).join("、")}`,
    );
  }
  if (consensusRows.length) {
    const cDesc = consensusRows
      .filter((r) => isDealTier(r.tier))
      .map((r) => `${r.target_key.replace(/^(?:product|pref):/, "")}→${r.tier}(${r.vote_count}人/${Math.round(r.confidence * 100)}%)`)
      .join("、");
    if (cDesc) summaryLines.push(`用户高频一致定调：${cDesc}`);
  }

  return {
    windowHours: safeWindow,
    activeUsers: activeUsersSet.size,
    totalEvents: events.length,
    risingTopics,
    negativeSignals,
    regionalTrends,
    summaryLines,
  };
}

export function getCrowdConsensusOverview(limit = 20): {
  totalUserOverrides: number;
  totalUserPreferences: number;
  distinctUsers: number;
  adminItemOverrides: number;
  reachedConsensus: number;
  behaviorInsights: CrowdTrendDigest;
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
    behaviorInsights: buildCrowdTrendDigest(168),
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
