import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";

Object.assign(process.env, {
  DATABASE_PATH: ":memory:",
  ENABLE_SCHEDULER: "false",
  AI_BASE_URL: "",
  AI_MODEL: "",
  AI_API_KEY: "",
  PUSH_CHANNEL: "none",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  SITE_MODE: "public",
  ADMIN_TOKEN: "tier-engine-test",
});

const { all, closeDb, get, migrate, run } = await import("../src/server/db.ts");
const {
  buildCrowdTrendDigest,
  clearUserItemTier,
  computeTimeDecay,
  deleteUserTierPreference,
  extractDealRegion,
  flushPendingCrowdRecomputes,
  getCrowdConsensusOverview,
  recomputeAllCrowdConsensus,
  recordBlockBehaviorByPattern,
  recordItemBehaviorEvent,
  resetPendingCrowdRecomputes,
  setUserItemTier,
  toggleUserTierPreference,
  upsertUserTierPreference,
} = await import("../src/server/tier-engine.ts");
const { distillLearnedDigestWithModel, recordHumanFeedback } = await import("../src/server/enrich/ai-learning.ts");
const { Hono } = await import("hono");
const { registerApi } = await import("../src/server/routes.ts");

function seedUser(id: number, trustLevel = 2, disabled = 0): void {
  const now = new Date().toISOString();
  run(
    `INSERT OR REPLACE INTO users (id, linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    10000 + id,
    `user_${id}`,
    `User ${id}`,
    trustLevel,
    disabled,
    `rss_${id}`,
    now,
    now,
  );
}

function seedItem(params: {
  id: number;
  title: string;
  summary?: string;
  productKey?: string | null;
  category?: string;
  dealTier?: string;
  firstSeenAt?: string;
}): void {
  const now = params.firstSeenAt ?? new Date().toISOString();
  run(
    `INSERT INTO items (id, source_id, external_id, url, url_key, title, summary, category, kind, ai_keep, deal_tier, product_key, first_seen_at, last_seen_at)
     VALUES (?, 'test-src', ?, ?, ?, ?, ?, ?, 'deal', 1, ?, ?, ?, ?)`,
    params.id,
    `ext_${params.id}`,
    `https://example.invalid/deal/${params.id}`,
    `urlkey_${params.id}`,
    params.title,
    params.summary ?? "",
    params.category ?? "offline",
    params.dealTier ?? "daily",
    params.productKey ?? null,
    now,
    now,
  );
}

before(() => {
  migrate();
  seedUser(1, 3, 0);
  seedUser(2, 2, 0);
  seedUser(3, 1, 0);
  seedUser(4, 2, 0);
});

after(() => {
  resetPendingCrowdRecomputes();
  closeDb();
});

test("异步防抖群体聚合：调级即刻生效于本人，群体共识延后防抖落库", () => {
  seedItem({ id: 101, title: "蒙牛未来星儿童成长牛奶20盒 0.4元/盒", productKey: "mengniu_milk" });

  const r1 = setUserItemTier(1, 101, "urgent");
  assert.equal(r1.ok, true);
  assert.equal(r1.resolution?.effectiveTier, "urgent");
  assert.equal(r1.resolution?.source, "user_item");

  // 未 flush 前，群体共识尚未同步落库，避免每次点击触发重算写锁
  const beforeFlush = get<{ vote_count: number }>(
    "SELECT vote_count FROM crowd_tier_consensus WHERE target_key = 'item:101'",
  );
  assert.equal(beforeFlush, undefined);

  const flushed = flushPendingCrowdRecomputes();
  assert.equal(flushed.items, 1);

  const afterFlush = get<{ tier: string; vote_count: number }>(
    "SELECT tier, vote_count FROM crowd_tier_consensus WHERE target_key = 'item:101'",
  );
  assert.equal(afterFlush?.tier, "urgent");
  assert.equal(afterFlush?.vote_count, 1);

  // 偏好增删改同样走防抖刷新
  const pref = upsertUserTierPreference(1, { matchType: "keyword", matchValue: "蒙牛", targetTier: "urgent" });
  assert.equal(pref.ok, true);
  assert.ok(pref.preference);
  assert.equal(flushPendingCrowdRecomputes().prefsUpdated, true);
  assert.equal(toggleUserTierPreference(1, pref.preference!.id, false), true);
  assert.equal(flushPendingCrowdRecomputes().prefsUpdated, true);
  assert.equal(deleteUserTierPreference(1, pref.preference!.id), true);
  assert.equal(flushPendingCrowdRecomputes().prefsUpdated, true);

  clearUserItemTier(1, 101);
  flushPendingCrowdRecomputes();
});

test("时间衰减与用户可信度权重：近实时高信度票优先，且突发刷屏账号自动降权", () => {
  seedItem({ id: 102, title: "极空间NAS Z4Pro 国补好价", productKey: "zspace_z4pro" });
  seedUser(5, 1, 0);

  // 模拟账号 5 在 24 小时内刷屏 25 次同一档位，触发防刷降权 (0.35)
  const nowIso = new Date().toISOString();
  for (let i = 0; i < 25; i++) {
    const itemId = 2000 + i;
    seedItem({ id: itemId, title: `刷屏测试商品 ${i}` });
    run(
      "INSERT OR REPLACE INTO user_tier_overrides (user_id, item_id, tier, updated_at) VALUES (5, ?, 'daily', ?)",
      itemId,
      nowIso,
    );
  }

  // 5 天前的旧高价值票（decay 更低）+ 刷屏账号 daily 票 vs 高可信账号 user 1 的实时 urgent 票
  const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString();
  run(
    "INSERT OR REPLACE INTO user_tier_overrides (user_id, item_id, tier, updated_at) VALUES (3, 102, 'high', ?)",
    fiveDaysAgo,
  );
  run(
    "INSERT OR REPLACE INTO user_tier_overrides (user_id, item_id, tier, updated_at) VALUES (5, 102, 'daily', ?)",
    nowIso,
  );
  run(
    "INSERT OR REPLACE INTO user_tier_overrides (user_id, item_id, tier, updated_at) VALUES (1, 102, 'urgent', ?)",
    nowIso,
  );

  recomputeAllCrowdConsensus();
  const row = get<{ tier: string; vote_count: number; confidence: number }>(
    "SELECT tier, vote_count, confidence FROM crowd_tier_consensus WHERE target_key = 'item:102'",
  );
  assert.equal(row?.vote_count, 3);
  assert.equal(row?.tier, "urgent");
  assert.ok((row?.confidence ?? 0) > 0.55);
  assert.ok(computeTimeDecay(nowIso) > computeTimeDecay(fiveDaysAgo));
});

test("隐式行为事件去重、地域隔离与屏蔽关键词联动统计", () => {
  assert.equal(extractDealRegion("[好单线报] 东北等地蒙牛纯牛奶神价"), "东北");
  assert.equal(extractDealRegion("广东移动领 10 元话费券"), "广东");
  assert.equal(extractDealRegion("全国通用淘宝无门槛红包"), null);

  seedItem({
    id: 103,
    title: "东北专享哈尔滨啤酒24听 0.9元/罐",
    summary: "仅东北地区有货可拍",
    productKey: "harbin_beer",
  });
  seedItem({
    id: 104,
    title: "垃圾测试抽奖游戏币凑单链接",
    summary: "需要先买99元商品才能抽奖",
    productKey: null,
  });

  // 同一用户同日多次点击外链去重为 1 条记录
  recordItemBehaviorEvent({ itemId: 103, userId: 1, eventType: "open_url", region: "东北" });
  recordItemBehaviorEvent({ itemId: 103, userId: 1, eventType: "open_url", region: "东北" });
  recordItemBehaviorEvent({ itemId: 103, userId: 1, eventType: "star", region: "东北" });
  recordItemBehaviorEvent({ itemId: 103, userId: 2, eventType: "open_url", region: "东北" });
  recordItemBehaviorEvent({ itemId: 103, userId: 2, eventType: "star", region: "东北" });

  // 来自其他地区（上海/未标地区）的 ignore 不应把东北地域限定好价打成全站负向词
  recordItemBehaviorEvent({ itemId: 103, userId: 3, eventType: "ignore", region: "上海" });
  recordItemBehaviorEvent({ itemId: 103, userId: 4, eventType: "ignore" });

  const openEvents = all<{ id: number }>(
    "SELECT id FROM item_behavior_events WHERE item_id = 103 AND user_id = 1 AND event_type = 'open_url'",
  );
  assert.equal(openEvents.length, 1);

  // 用户屏蔽关键词“抽奖游戏币”，带动近期命中条目记入 block 负反馈
  const blocked = recordBlockBehaviorByPattern(1, "抽奖游戏币");
  assert.equal(blocked, 1);
  recordItemBehaviorEvent({ itemId: 104, userId: 2, eventType: "block" });
  recordItemBehaviorEvent({ itemId: 104, userId: 3, eventType: "ignore" });

  const digest = buildCrowdTrendDigest(168);
  assert.ok(digest.activeUsers >= 3);
  assert.ok(digest.regionalTrends.some((r) => r.region === "东北"));
  assert.ok(!digest.negativeSignals.some((n) => n.term.includes("哈尔滨") || n.term.includes("harbin_beer")));
  assert.ok(digest.negativeSignals.some((n) => n.term.includes("抽奖游戏币") || n.term.includes("垃圾测试")));

  const overview = getCrowdConsensusOverview(20);
  assert.ok(overview.behaviorInsights.totalEvents > 0);
});

test("AI 经验蒸馏仅消费紧凑统计学趋势摘要，绝不输入海量原始点击明细", async (_t: TestContext) => {
  seedItem({ id: 105, title: "无门槛外卖券必领", summary: "免费无门槛外卖券" });
  seedItem({ id: 106, title: "虚高满减凑单链接", summary: "需要先凑单99元" });

  recordHumanFeedback({
    itemId: 105,
    action: "override_keep",
    category: "offline",
    reason: "免费无门槛外卖券直接保留",
  });
  recordHumanFeedback({
    itemId: 106,
    action: "override_reject",
    category: "offline",
    reason: "凑单无明显低价判 noise",
  });

  let capturedPrompt = "";
  const out = await distillLearnedDigestWithModel(async (prompt) => {
    capturedPrompt = prompt;
    return {
      text: JSON.stringify(["无门槛外卖券一律保留", "凑单虚高满减判 noise", "地域限定漏洞保留并标注地区"]),
      model: "fixture-distill",
    };
  });

  assert.equal(out.ok, true);
  assert.equal(out.rules?.length, 3);
  assert.match(capturedPrompt, /群体行为统计趋势/);
  assert.match(capturedPrompt, /地域限定热点（已做跨区隔离）/);
  assert.ok(capturedPrompt.length < 2500);
});

test("API 路由验证：未登录访客提交行为埋点静默忽略，管理员策略接口返回 behaviorInsights", async () => {
  const app = new Hono();
  registerApi(app);

  // public 模式下未登录访客点击外链不报错（避免前端 console 出现 401）
  const guestEvt = await app.request("/api/tier/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemId: 103, eventType: "open_url" }),
  });
  assert.equal(guestEvt.status, 200);
  const guestJson = (await guestEvt.json()) as { ok: boolean; recorded: boolean };
  assert.equal(guestJson.ok, true);
  assert.equal(guestJson.recorded, false);

  // 管理员策略接口返回多维行为洞察摘要
  const policyRes = await app.request("/api/admin/tier/policy", {
    headers: { authorization: "Bearer tier-engine-test" },
  });
  assert.equal(policyRes.status, 200);
  const policyJson = (await policyRes.json()) as {
    overview?: { behaviorInsights?: { activeUsers: number; totalEvents: number } };
  };
  assert.ok((policyJson.overview?.behaviorInsights?.totalEvents ?? 0) > 0);
});
