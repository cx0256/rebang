import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "test-admin-rebang";
process.env.NODE_ENV = "production";
process.env.RATE_LIMIT_ENABLED = "false";

const { migrate, run, closeDb } = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");

const app = new Hono();
const adminHeaders = { authorization: "Bearer test-admin-rebang" };

before(() => {
  migrate();
  registerApi(app);
  const now = new Date().toISOString();
  run(
    "INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
    "rebang_user_config",
    JSON.stringify({
      tabOrder: ["mine", "all"],
      tabViewModes: { all: "grid3" },
      favoritePlatforms: [],
      allPlatformOrder: [],
      customTabs: [],
      subBoards: [],
      customSources: [
        {
          id: "custom-secret-1",
          name: "私有热榜",
          subtitle: "内部源",
          category: "custom",
          color: "#6366f1",
          link: "https://example.com",
          enabled: true,
          apiUrl: "https://private.example.com/feed?token=topsecret",
          method: "POST",
          headers: { Authorization: "Bearer super-secret-key" },
          body: "{\"apiKey\":\"secret-body\"}",
          format: "json",
          itemsPath: "data",
          titleField: "title",
          urlField: "url",
          createdAt: now,
          updatedAt: now,
        },
      ],
    }),
    now,
  );
});

after(() => {
  closeDb();
});

test("配置 ADMIN_TOKEN 后，访客可匿名读取热榜列表与目录接口（不再返回 401）", async () => {
  const platformsRes = await app.request("/api/rebang/platforms");
  assert.equal(platformsRes.status, 200);
  const platformsJson = (await platformsRes.json()) as {
    platforms: Array<{ id: string }>;
    config: { customSources: Array<{ id: string; apiUrl: string; headers: Record<string, string>; body?: string }> };
  };
  assert.ok(platformsJson.platforms.length > 0);
  // 访客响应必须脱敏自定义源的敏感字段
  assert.equal(platformsJson.config.customSources.length, 1);
  assert.equal(platformsJson.config.customSources[0]?.apiUrl, "");
  assert.deepEqual(platformsJson.config.customSources[0]?.headers, {});
  assert.equal(platformsJson.config.customSources[0]?.body, undefined);

  const configRes = await app.request("/api/rebang/config");
  assert.equal(configRes.status, 200);
  const configJson = (await configRes.json()) as {
    customSources: Array<{ apiUrl: string; headers: Record<string, string>; body?: string }>;
  };
  assert.equal(configJson.customSources[0]?.apiUrl, "");
  assert.deepEqual(configJson.customSources[0]?.headers, {});
  assert.equal(configJson.customSources[0]?.body, undefined);

  const providersRes = await app.request("/api/rebang/providers");
  assert.equal(providersRes.status, 200);
});

test("管理员读取 /api/rebang/config 保留完整自定义源配置", async () => {
  const res = await app.request("/api/rebang/config", { headers: adminHeaders });
  assert.equal(res.status, 200);
  const json = (await res.json()) as {
    customSources: Array<{ apiUrl: string; headers: Record<string, string>; body?: string }>;
  };
  assert.equal(json.customSources[0]?.apiUrl, "https://private.example.com/feed?token=topsecret");
  assert.equal(json.customSources[0]?.headers.Authorization, "Bearer super-secret-key");
  assert.equal(json.customSources[0]?.body, "{\"apiKey\":\"secret-body\"}");
});

test("热榜写接口对未认证访客保持 401 拦截", async () => {
  const putCfg = await app.request("/api/rebang/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ favoritePlatforms: ["weibo"] }),
  });
  assert.equal(putCfg.status, 401);

  const postTab = await app.request("/api/rebang/tabs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "黑客标签", platforms: [] }),
  });
  assert.equal(postTab.status, 401);

  const postSrc = await app.request("/api/rebang/custom-sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "x", apiUrl: "https://example.com" }),
  });
  assert.equal(postSrc.status, 401);

  const delTab = await app.request("/api/rebang/tabs/fake", { method: "DELETE" });
  assert.equal(delTab.status, 401);
});

test("热榜预览接口拒绝回环、内网与 Tailscale CGNAT 地址", async () => {
  for (const blocked of [
    "http://127.0.0.1:8788/health",
    "http://100.64.0.1:8788/",
    "http://[::ffff:127.0.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
  ]) {
    const res = await app.request(`/api/rebang/preview?url=${encodeURIComponent(blocked)}`);
    assert.equal(res.status, 403, `expected 403 for ${blocked}`);
  }
});
