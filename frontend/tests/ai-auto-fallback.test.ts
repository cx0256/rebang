import assert from "node:assert/strict";
import { after, before, beforeEach, test, type TestContext } from "node:test";

Object.assign(process.env, {
  DATABASE_PATH: ":memory:",
  ENABLE_SCHEDULER: "false",
  AI_BASE_URL: "",
  AI_MODEL: "",
  AI_API_KEY: "",
  PUSH_CHANNEL: "none",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  SITE_MODE: "selfhost",
  ADMIN_TOKEN: "fallback-test-token",
});

const { closeDb, migrate } = await import("../src/server/db.ts");
const {
  clearAllProfileHealth,
  clearLastAiFailover,
  DEFAULT_AI_SETTINGS,
  getAiSettings,
  getLastAiFailover,
  markProfileError,
  publicAiSettings,
  reviewItems,
  saveAiSettings,
  selectAutoFallbackProfiles,
  setAiModelAutoFallback,
  switchAiModelProfile,
  testAiConnection,
  upsertAiModelProfile,
} = await import("../src/server/enrich/ai-settings.ts");
const { findSemanticDuplicatesWithAi } = await import("../src/server/enrich/ai-dedup.ts");
const { Hono } = await import("hono");
const { registerApi } = await import("../src/server/routes.ts");

type PayloadItem = { index: number; title: string; summary: string };

function okVerdictsResponse(payload: PayloadItem[], tag = "ok") {
  const arr = payload.map((it) => ({
    index: it.index,
    keep: true,
    kind: "freebie",
    category: "ai",
    obtain: "free",
    quality: 4,
    reason: `${tag}-${it.index}`,
  }));
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(arr) } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function seedProfiles(options: {
  primaryAutoFallback: boolean;
  disabledBackupKey?: string;
  keylessFallback?: boolean;
  readyBackupAutoFallback?: boolean;
  readyBackupKey?: string;
  secondBackupAutoFallback?: boolean;
  secondBackupKey?: string;
}) {
  clearLastAiFailover();
  const profiles = [
    {
      id: "primary-a",
      name: "主模型 A",
      provider: "custom",
      baseUrl: "https://primary-a.invalid/v1",
      model: "model-a",
      apiKey: "sk-primary-a",
      autoFallbackOnError: options.primaryAutoFallback,
      isCustom: true,
    },
    {
      id: "disabled-b",
      name: "未开启切换模型 B",
      provider: "custom",
      baseUrl: "https://disabled-b.invalid/v1",
      model: "model-b",
      apiKey: options.disabledBackupKey ?? "sk-disabled-b",
      autoFallbackOnError: false,
      isCustom: true,
    },
    ...(options.keylessFallback !== false
      ? [
          {
            id: "keyless-c",
            name: "无密钥模型 C",
            provider: "custom",
            baseUrl: "https://keyless-c.invalid/v1",
            model: "model-c",
            apiKey: "",
            autoFallbackOnError: true,
            isCustom: true,
          },
        ]
      : []),
    ...(options.readyBackupAutoFallback !== undefined
      ? [
          {
            id: "backup-d",
            name: "可用备用模型 D",
            provider: "custom",
            baseUrl: "https://backup-d.invalid/v1",
            model: "model-d",
            apiKey: options.readyBackupKey ?? "sk-backup-d",
            autoFallbackOnError: options.readyBackupAutoFallback,
            isCustom: true,
          },
        ]
      : []),
    ...(options.secondBackupAutoFallback !== undefined
      ? [
          {
            id: "backup-e",
            name: "第二备用模型 E",
            provider: "custom",
            baseUrl: "https://backup-e.invalid/v1",
            model: "model-e",
            apiKey: options.secondBackupKey ?? "sk-backup-e",
            autoFallbackOnError: options.secondBackupAutoFallback,
            isCustom: true,
          },
        ]
      : []),
  ];

  saveAiSettings({
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    activeProfileId: "primary-a",
    baseUrl: "https://primary-a.invalid/v1",
    model: "model-a",
    apiKey: "sk-primary-a",
    autoFallbackOnError: options.primaryAutoFallback,
    profiles,
    deletedPresetIds: [
      "deepseek-chat",
      "teleai-xing4-1-preview",
      "teleai-xing4-0-29b",
      "teleai-telechat3-438b",
    ],
    batchSize: 2,
    concurrency: 2,
    learnFromFeedback: false,
    aiDedupEnabled: false,
  });
}

const sampleItems = [0, 1, 2, 3].map((i) => ({
  externalId: `fb-${i}`,
  title: `免费领取工具额度 ${i}`,
  summary: "限时公开福利",
  url: `https://example.invalid/fb/${i}`,
}));

before(() => {
  migrate();
});

beforeEach(() => {
  clearLastAiFailover();
  clearAllProfileHealth();
});

after(() => {
  closeDb();
});

test("配置持久化：upsertAiModelProfile 与 setAiModelAutoFallback 正确读写并保留密钥", () => {
  seedProfiles({ primaryAutoFallback: false, readyBackupAutoFallback: false });

  const up = upsertAiModelProfile({
    id: "custom-new",
    name: "新建模型",
    baseUrl: "https://custom-new.invalid/v1",
    model: "custom-model",
    apiKey: "sk-new-1234",
    autoFallbackOnError: true,
    activate: false,
  });
  assert.equal(up.ok, true);
  assert.equal(up.profile?.autoFallbackOnError, true);
  assert.equal(up.profile?.hasKey, true);

  const toggled = setAiModelAutoFallback("primary-a", true);
  assert.equal(toggled.ok, true);
  assert.equal(toggled.profile?.autoFallbackOnError, true);
  const afterToggle = getAiSettings();
  assert.equal(afterToggle.autoFallbackOnError, true);
  assert.equal(afterToggle.profiles.find((p) => p.id === "primary-a")?.apiKey, "sk-primary-a");

  const switched = switchAiModelProfile("disabled-b");
  assert.equal(switched.ok, true);
  assert.equal(getAiSettings().autoFallbackOnError, false);
});

test("模型选择逻辑：仅筛选可用且同样开启「查询失败自动切换」的模型，并支持 TeleAI 共享密钥", () => {
  seedProfiles({
    primaryAutoFallback: false,
    readyBackupAutoFallback: true,
  });
  assert.deepEqual(
    selectAutoFallbackProfiles(getAiSettings(), "primary-a"),
    [],
    "当前模型未启用自动切换时，候选列表必须为空",
  );

  setAiModelAutoFallback("primary-a", true);
  const candidates = selectAutoFallbackProfiles(getAiSettings(), "primary-a");
  assert.deepEqual(
    candidates.map((c) => c.id),
    ["backup-d"],
    "必须跳过当前模型、未启用自动切换的 B 以及缺少 Key 的 C",
  );

  // 验证 TeleAI 同平台共享 Key 时，未单独填 Key 但开启自动切换的星辰模型也应被识别为可用
  const telePrimary = upsertAiModelProfile({
    id: "tele-1",
    name: "星辰 1",
    provider: "teleai",
    baseUrl: "https://api-maas.teleai.com.cn/v1",
    model: "Xing4.1-Preview",
    apiKey: "sk-tele-shared",
    autoFallbackOnError: true,
    shareKeyWithProvider: false,
    activate: true,
  });
  assert.equal(telePrimary.ok, true);
  const teleSibling = upsertAiModelProfile({
    id: "tele-2",
    name: "星辰 2",
    provider: "teleai",
    baseUrl: "https://api-maas.teleai.com.cn/v1",
    model: "Xing4.0-29B-A4B",
    autoFallbackOnError: true,
    activate: false,
  });
  assert.equal(teleSibling.ok, true);
  const teleCandidates = selectAutoFallbackProfiles(getAiSettings(), "tele-1");
  assert.ok(
    teleCandidates.some((c) => c.id === "tele-2"),
    "同平台共享密钥且开启自动切换的模型应进入候选列表",
  );
});

test("未启用自动切换：查询失败不得切换模型，仅在当前模型报错", async (t: TestContext) => {
  seedProfiles({ primaryAutoFallback: false, readyBackupAutoFallback: true });
  const calledUrls: string[] = [];

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    return new Response("unauthorized", { status: 401 });
  });

  const testRes = await testAiConnection({ profileId: "primary-a" });
  assert.equal(testRes.ok, false);
  assert.equal(testRes.switched, false);
  assert.equal(testRes.failover?.status, "disabled_error");
  assert.equal(testRes.failover?.autoFallbackEnabled, false);
  assert.match(testRes.error ?? "", /主模型 A/);
  assert.match(testRes.error ?? "", /未开启/);
  assert.equal(getAiSettings().activeProfileId, "primary-a", "未开启自动切换时不得更改当前生效模型");
  assert.equal(
    calledUrls.every((u) => u.startsWith("https://primary-a.invalid/")),
    true,
    "未开启自动切换时不得请求任何备用模型",
  );
});

test("启用自动切换且切换成功：跳过不合规模型，切到可用且支持的模型并持久化，同时提示原模型异常与目标模型", async (t: TestContext) => {
  seedProfiles({ primaryAutoFallback: true, readyBackupAutoFallback: true });
  const calledUrls: string[] = [];

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.startsWith("https://primary-a.invalid/")) {
      return new Response("invalid api key", { status: 401 });
    }
    if (url.startsWith("https://backup-d.invalid/")) {
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
      const payload = JSON.parse(body.messages[1]!.content) as PayloadItem[];
      return okVerdictsResponse(payload, "from-d");
    }
    throw new Error(`不应调用的模型端点: ${url}`);
  });

  const res = await testAiConnection({ profileId: "primary-a" });
  assert.equal(res.ok, true);
  assert.equal(res.switched, true);
  assert.equal(res.model, "model-d");
  assert.equal(res.failover?.status, "switched");
  assert.equal(res.failover?.fromProfileId, "primary-a");
  assert.equal(res.failover?.toProfileId, "backup-d");
  assert.match(res.failover?.message ?? "", /主模型 A/);
  assert.match(res.failover?.message ?? "", /可用备用模型 D/);
  assert.equal(getAiSettings().activeProfileId, "backup-d", "切换成功后应持久化当前生效模型为备用模型 D");
  assert.equal(getLastAiFailover()?.toProfileId, "backup-d");
  const pubAfter = publicAiSettings();
  const primaryPub = pubAfter.profiles.find((p) => p.id === "primary-a");
  const backupPub = pubAfter.profiles.find((p) => p.id === "backup-d");
  assert.equal(primaryPub?.health?.status, "error", "异常切走的原模型必须带有异常标记");
  assert.equal(primaryPub?.health?.label, "鉴权失败 (401)");
  assert.equal(primaryPub?.health?.switchedAway, true);
  assert.equal(backupPub?.health, null, "成功接管的备用模型不应有异常标记");
  assert.equal(
    calledUrls.some((u) => u.startsWith("https://disabled-b.invalid/") || u.startsWith("https://keyless-c.invalid/")),
    false,
    "必须跳过未启用切换的 B 与缺少 Key 的 C",
  );
});

test("并发多批次 reviewItems 自动切换：并发波次失败时原子切换一次，全部条目由备用模型完成审核", async (t: TestContext) => {
  seedProfiles({ primaryAutoFallback: true, readyBackupAutoFallback: true });
  let primaryCalls = 0;
  let backupCalls = 0;

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://primary-a.invalid/")) {
      primaryCalls += 1;
      return new Response("expired key", { status: 401 });
    }
    if (url.startsWith("https://backup-d.invalid/")) {
      backupCalls += 1;
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
      const payload = JSON.parse(body.messages[1]!.content) as PayloadItem[];
      return okVerdictsResponse(payload, "wave-d");
    }
    throw new Error(`unexpected url ${url}`);
  });

  const failovers: string[] = [];
  const verdicts = await reviewItems(sampleItems, getAiSettings(), {
    onFailover: (n) => failovers.push(n.status),
  });
  assert.equal(verdicts?.size, 4, "全部 4 条都应通过备用模型完成判定");
  assert.equal(getAiSettings().activeProfileId, "backup-d");
  assert.deepEqual(failovers, ["switched"], "并发波次只需触发一次原子切换通知");
  assert.ok(primaryCalls >= 1 && backupCalls >= 2);
});

test("启用自动切换但无可用/支持模型：保留当前模型并展示明确错误提示", async (t: TestContext) => {
  // 只有 disabled-b（未开自动切换）和 keyless-c（无 Key），没有任何可用且开启切换的备用模型
  seedProfiles({ primaryAutoFallback: true });

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.ok(url.startsWith("https://primary-a.invalid/"), `不应请求不合规模型: ${url}`);
    return new Response("service unavailable", { status: 503 });
  });

  const res = await testAiConnection({ profileId: "primary-a" });
  assert.equal(res.ok, false);
  assert.equal(res.switched, false);
  assert.equal(res.failover?.status, "no_candidate");
  assert.match(res.error ?? "", /主模型 A/);
  assert.match(res.error ?? "", /没有其他可用且支持该选项的模型/);
  assert.match(res.error ?? "", /保留当前模型/);
  assert.equal(getAiSettings().activeProfileId, "primary-a", "无可用切换模型时必须保留当前模型");
});

test("启用自动切换但全部候选模型也失败：保留当前模型并列出失败候选提示", async (t: TestContext) => {
  seedProfiles({
    primaryAutoFallback: true,
    readyBackupAutoFallback: true,
    secondBackupAutoFallback: true,
  });
  const visited: string[] = [];

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    visited.push(url);
    if (url.startsWith("https://primary-a.invalid/")) return new Response("bad key", { status: 401 });
    if (url.startsWith("https://backup-d.invalid/")) return new Response("rate limit", { status: 429 });
    if (url.startsWith("https://backup-e.invalid/")) return new Response("upstream down", { status: 502 });
    throw new Error(`unexpected ${url}`);
  });

  const res = await testAiConnection({ profileId: "primary-a" });
  assert.equal(res.ok, false);
  assert.equal(res.switched, false);
  assert.equal(res.failover?.status, "all_failed");
  assert.equal(res.failover?.failedCandidates?.length, 2);
  assert.match(res.error ?? "", /可用备用模型 D/);
  assert.match(res.error ?? "", /第二备用模型 E/);
  assert.match(res.error ?? "", /保留当前模型/);
  assert.equal(getAiSettings().activeProfileId, "primary-a", "所有候选都失败时必须保留原当前模型");
  assert.equal(
    visited.some((u) => u.startsWith("https://disabled-b.invalid/") || u.startsWith("https://keyless-c.invalid/")),
    false,
  );
});

test("AI 语义去重同样遵循查询失败自动切换规则", async () => {
  seedProfiles({ primaryAutoFallback: true, readyBackupAutoFallback: true });
  const visited: string[] = [];

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    visited.push(url);
    if (url.startsWith("https://primary-a.invalid/")) {
      return new Response("unauthorized", { status: 401 });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify([{ index: 0, duplicateOfId: 100, reason: "同一活动" }]) } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const matches = await findSemanticDuplicatesWithAi(
    [{ id: 200, title: "B站领7天大会员", summary: "免费领" }],
    [{ id: 100, title: "哔哩哔哩免费送七天大会员", summary: "同活动" }],
    getAiSettings(),
    mockFetch,
  );
  assert.equal(matches.get(0)?.duplicateOfId, 100);
  assert.equal(getAiSettings().activeProfileId, "backup-d");
  assert.equal(visited.length, 2);
});

test("HTTP 接口：PATCH 自动切换开关、POST /api/ai/test 切换通知与 POST /api/ai/failover/dismiss 清除提示", async (t: TestContext) => {
  seedProfiles({ primaryAutoFallback: false, readyBackupAutoFallback: true });
  const app = new Hono();
  registerApi(app);
  const authHeaders = {
    "content-type": "application/json",
    authorization: "Bearer fallback-test-token",
  };

  // 未认证请求应被管理员鉴权拦截
  const unauthRes = await app.request("/api/ai/models/primary-a/auto-fallback", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ autoFallbackOnError: true }),
  });
  assert.equal(unauthRes.status, 401);

  const patchRes = await app.request("/api/ai/models/primary-a/auto-fallback", {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ autoFallbackOnError: true }),
  });
  assert.equal(patchRes.status, 200);
  const patchJson = (await patchRes.json()) as { ok: boolean; profile?: { autoFallbackOnError?: boolean } };
  assert.equal(patchJson.ok, true);
  assert.equal(patchJson.profile?.autoFallbackOnError, true);

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://primary-a.invalid/")) {
      return new Response("invalid token", { status: 401 });
    }
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const payload = JSON.parse(body.messages[1]!.content) as PayloadItem[];
    return okVerdictsResponse(payload, "http-d");
  });

  const testHttp = await app.request("/api/ai/test", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ profileId: "primary-a" }),
  });
  assert.equal(testHttp.status, 200);
  const testJson = (await testHttp.json()) as {
    ok: boolean;
    switched?: boolean;
    failover?: { status?: string; toProfileId?: string };
  };
  assert.equal(testJson.ok, true);
  assert.equal(testJson.switched, true);
  assert.equal(testJson.failover?.status, "switched");
  assert.equal(testJson.failover?.toProfileId, "backup-d");

  const liveBefore = (await (await app.request("/api/ai/live", { headers: authHeaders })).json()) as {
    activeProfileId: string;
    lastFailover: { toProfileId?: string } | null;
  };
  assert.equal(liveBefore.activeProfileId, "backup-d");
  assert.equal(liveBefore.lastFailover?.toProfileId, "backup-d");

  // 测试模型重命名接口：空名称报错、正常重命名保留密钥与自动切换配置
  const badRename = await app.request("/api/ai/models/primary-a/name", {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ name: "   " }),
  });
  assert.equal(badRename.status, 400);

  const okRename = await app.request("/api/ai/models/primary-a/name", {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ name: "重命名后的主模型 A" }),
  });
  assert.equal(okRename.status, 200);
  const renameJson = (await okRename.json()) as {
    ok: boolean;
    profile?: { name?: string; hasKey?: boolean; autoFallbackOnError?: boolean };
  };
  assert.equal(renameJson.ok, true);
  assert.equal(renameJson.profile?.name, "重命名后的主模型 A");
  assert.equal(renameJson.profile?.hasKey, true);
  assert.equal(renameJson.profile?.autoFallbackOnError, true);

  const dismissRes = await app.request("/api/ai/failover/dismiss", {
    method: "POST",
    headers: authHeaders,
  });
  assert.equal(dismissRes.status, 200);

  const liveAfter = (await (await app.request("/api/ai/live", { headers: authHeaders })).json()) as {
    lastFailover: unknown;
    profiles: Array<{ id: string; health?: { status?: string; label?: string; switchedAway?: boolean } | null }>;
  };
  assert.equal(liveAfter.lastFailover, null);
  const failedCard = liveAfter.profiles.find((p) => p.id === "primary-a");
  assert.equal(failedCard?.health?.status, "error", "关闭顶部切换横幅后，异常模型卡片上的标记仍应保留");
  assert.equal(failedCard?.health?.switchedAway, true);

  // 手动清除单模型异常标记
  const clearErrRes = await app.request("/api/ai/models/primary-a/clear-error", {
    method: "POST",
    headers: authHeaders,
  });
  assert.equal(clearErrRes.status, 200);
  const liveCleared = (await (await app.request("/api/ai/live", { headers: authHeaders })).json()) as {
    profiles: Array<{ id: string; health?: unknown }>;
  };
  assert.equal(liveCleared.profiles.find((p) => p.id === "primary-a")?.health, null);
});

test("异常模型排序与恢复：自动切换优先选择健康模型，成功调用后自动清除旧异常标记", () => {
  seedProfiles({
    primaryAutoFallback: true,
    readyBackupAutoFallback: true,
    secondBackupAutoFallback: true,
  });
  markProfileError("backup-d", "请求触发限流 (HTTP 429)", { switchedAway: true });
  const ordered = selectAutoFallbackProfiles(getAiSettings(), "primary-a");
  assert.deepEqual(
    ordered.map((p) => p.id),
    ["backup-e", "backup-d"],
    "健康备用模型 E 应排在曾触发限流的模型 D 之前",
  );
  // 修改故障模型的密钥后应自动清除异常标记
  upsertAiModelProfile({
    id: "backup-d",
    baseUrl: "https://backup-d.invalid/v1",
    model: "model-d",
    apiKey: "sk-backup-d-new",
    activate: false,
  });
  assert.equal(publicAiSettings().profiles.find((p) => p.id === "backup-d")?.health, null);
});
