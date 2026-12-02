import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "test-admin-user-auth";
process.env.NODE_ENV = "production";
process.env.RATE_LIMIT_ENABLED = "false";

const { migrate, run, get, closeDb } = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { hashPassword, verifyPassword } = await import("../src/server/crypto.ts");

const app = new Hono();
const adminHeaders = {
  authorization: "Bearer test-admin-user-auth",
  "content-type": "application/json",
};
const stamp = new Date().toISOString();

function cookieOf(res: Response): string {
  const raw = res.headers.get("set-cookie");
  assert.ok(raw, "expected Set-Cookie header");
  return raw.split(";")[0]!;
}

before(() => {
  migrate();
  registerApi(app);

  // 写入两条测试资源用于多用户状态、屏蔽、调级隔离测试
  for (const [id, title] of [
    [1, "AlphaKeyword 限时免费软件"],
    [2, "BetaNoise 硬件优惠活动"],
  ] as const) {
    run(
      `INSERT INTO items(id,source_id,external_id,url,url_key,title,title_key,category,kind,score,is_free,obtain,status,ai_keep,deal_tier,content,summary,first_seen_at,last_seen_at,published_at)
       VALUES(?,'test',?,'https://example.com/'||?,'example.com/'||?,?,?,'software','freebie',85,1,'free','active',1,'high','正文','摘要',?,?,?)`,
      id,
      String(id),
      id,
      id,
      title,
      `title-auth-${id}`,
      stamp,
      stamp,
      stamp,
    );
  }

  // 写入一条管理员私有自定义 API 源，验证普通用户操作热榜时绝不会泄露凭据
  run(
    `INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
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
          id: "custom-admin-secret",
          name: "管理员私有源",
          subtitle: "内部 API",
          category: "custom",
          color: "#6366f1",
          link: "https://example.com",
          enabled: true,
          apiUrl: "https://secret.internal.example/api?key=SUPER_SECRET",
          method: "POST",
          headers: { Authorization: "Bearer ADMIN_SECRET_HEADER" },
          body: "{\"token\":\"top-secret-body\"}",
          format: "json",
          itemsPath: "data",
          titleField: "title",
          urlField: "url",
          createdAt: stamp,
          updatedAt: stamp,
        },
      ],
    }),
    stamp,
  );
});

after(() => {
  closeDb();
});

test("scrypt 密码哈希：同密码不同盐、校验正确与异常输入安全降级", () => {
  const h1 = hashPassword("Secret123!");
  const h2 = hashPassword("Secret123!");
  assert.notEqual(h1, h2);
  assert.ok(h1.startsWith("scrypt$16384$8$1$"));
  assert.equal(verifyPassword("Secret123!", h1), true);
  assert.equal(verifyPassword("Secret123!", h2), true);
  assert.equal(verifyPassword("WrongPass!", h1), false);
  assert.equal(verifyPassword("Secret123!", null), false);
  assert.equal(verifyPassword("Secret123!", "invalid$format"), false);
});

test("关闭登录入口时保持 selfhost 兼容并拦截注册/登录；开启后自动切入多用户隔离模式", async () => {
  const bootOff = (await (await app.request("/api/site/bootstrap")).json()) as {
    siteMode: string;
    loginEnabled: boolean;
    localAuthEnabled: boolean;
  };
  assert.equal(bootOff.siteMode, "selfhost");
  assert.equal(bootOff.loginEnabled, false);
  assert.equal(bootOff.localAuthEnabled, true);

  const blockedReg = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "nobody", password: "password123" }),
  });
  assert.equal(blockedReg.status, 403);

  // 管理员开启登录并设为开放注册
  const patchRes = await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ loginEnabled: true, registrationMode: "open", maxUsers: 0 }),
  });
  assert.equal(patchRes.status, 200);

  const bootOn = (await (await app.request("/api/site/bootstrap")).json()) as {
    siteMode: string;
    loginEnabled: boolean;
    registrationMode: string;
  };
  assert.equal(bootOn.siteMode, "public");
  assert.equal(bootOn.loginEnabled, true);
  assert.equal(bootOn.registrationMode, "open");
});

let cookieA = "";
let cookieB = "";
let userAId = 0;
let userBId = 0;

test("开放注册校验、重复用户名去重（忽略大小写）与邀请码/关闭/名额上限策略", async () => {
  // 非法用户名 & 过短密码
  assert.equal(
    (
      await app.request("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "a", password: "password123" }),
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await app.request("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "alice", password: "123" }),
      })
    ).status,
    400,
  );

  // 正常注册用户 A
  const regA = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "Alice_01", password: "PasswordA!", name: "用户甲" }),
  });
  assert.equal(regA.status, 201);
  assert.match(regA.headers.get("set-cookie") ?? "", /HttpOnly/i);
  cookieA = cookieOf(regA);
  const bodyA = (await regA.json()) as {
    ok: boolean;
    user: { id: number; username: string; name: string; authProvider: string };
  };
  assert.equal(bodyA.ok, true);
  assert.equal(bodyA.user.username, "Alice_01");
  assert.equal(bodyA.user.name, "用户甲");
  assert.equal(bodyA.user.authProvider, "local");
  userAId = bodyA.user.id;

  // 大小写变体重复注册必须 409
  const dup = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "alice_01", password: "AnotherPassword!" }),
  });
  assert.equal(dup.status, 409);

  // 切换到邀请码注册模式
  await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ registrationMode: "invite" }),
  });
  const noCode = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "bob_02", password: "PasswordB!" }),
  });
  assert.equal(noCode.status, 400);

  const badCode = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "bob_02", password: "PasswordB!", invite: "FR-FAKE-CODE" }),
  });
  assert.equal(badCode.status, 400);
  // 失败后不能残留孤儿用户
  assert.equal(get<{ id: number }>("SELECT id FROM users WHERE username_lower = 'bob_02'"), undefined);

  // 生成 1 次有效的邀请码并注册用户 B
  const invRes = await app.request("/api/admin/invites", {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ count: 1, maxUses: 1, note: "测试邀请" }),
  });
  const invJson = (await invRes.json()) as { created: Array<{ code: string }> };
  const inviteCode = invJson.created[0]!.code;

  const regB = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "bob_02", password: "PasswordB!", invite: inviteCode }),
  });
  assert.equal(regB.status, 201);
  cookieB = cookieOf(regB);
  userBId = ((await regB.json()) as { user: { id: number } }).user.id;

  // 复用已耗尽邀请码必须拒绝
  const reuseCode = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "charlie_03", password: "PasswordC!", invite: inviteCode }),
  });
  assert.equal(reuseCode.status, 400);

  // 名额上限满时拦截新注册，但老用户仍可登录
  await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ registrationMode: "open", maxUsers: 2 }),
  });
  const quotaBlocked = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "charlie_03", password: "PasswordC!" }),
  });
  assert.equal(quotaBlocked.status, 403);

  const loginOld = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "alice_01", password: "PasswordA!" }),
  });
  assert.equal(loginOld.status, 200);

  // 停止新注册模式同样拦截新注册、放行老用户
  await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ registrationMode: "closed", maxUsers: 0 }),
  });
  const closedReg = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "dave_04", password: "PasswordD!" }),
  });
  assert.equal(closedReg.status, 403);
});

test("登录错误提示统一防枚举、个人改密注销旧会话、管理员重置密码与封禁", async () => {
  const wrongPwd = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "Alice_01", password: "WrongPassword" }),
  });
  assert.equal(wrongPwd.status, 401);
  const wrongPwdErr = ((await wrongPwd.json()) as { error: string }).error;

  const missingUser = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "nonexistent_user", password: "WrongPassword" }),
  });
  assert.equal(missingUser.status, 401);
  assert.equal(((await missingUser.json()) as { error: string }).error, wrongPwdErr);

  // 为用户 A 签发第二个会话，验证修改密码后旧设备会话失效而当前会话保留
  const secondLogin = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "Alice_01", password: "PasswordA!" }),
  });
  assert.equal(secondLogin.status, 200);
  const otherDeviceCookieA = cookieOf(secondLogin);

  const badChange = await app.request("/api/me/password", {
    method: "POST",
    headers: { cookie: cookieA, "content-type": "application/json" },
    body: JSON.stringify({ currentPassword: "Wrong", newPassword: "NewPasswordA1!" }),
  });
  assert.equal(badChange.status, 400);

  const okChange = await app.request("/api/me/password", {
    method: "POST",
    headers: { cookie: cookieA, "content-type": "application/json" },
    body: JSON.stringify({ currentPassword: "PasswordA!", newPassword: "NewPasswordA1!" }),
  });
  assert.equal(okChange.status, 200);

  // 当前会话仍有效，另一台设备会话已被注销
  const meCurrent = (await (await app.request("/api/auth/me", { headers: { cookie: cookieA } })).json()) as {
    user: { id: number } | null;
  };
  assert.equal(meCurrent.user?.id, userAId);
  const meOther = (await (await app.request("/api/auth/me", { headers: { cookie: otherDeviceCookieA } })).json()) as {
    user: { id: number } | null;
  };
  assert.equal(meOther.user, null);

  // 旧密码失败、新密码成功
  assert.equal(
    (
      await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "Alice_01", password: "PasswordA!" }),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "Alice_01", password: "NewPasswordA1!" }),
      })
    ).status,
    200,
  );

  // 普通用户不能调用管理员重置密码接口
  assert.equal(
    (
      await app.request(`/api/admin/users/${userBId}/reset-password`, {
        method: "POST",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ newPassword: "HackedPassword!" }),
      })
    ).status,
    401,
  );

  // 管理员重置用户 B 密码，原 cookieB 失效，重新登录获取新 cookieB
  const adminReset = await app.request(`/api/admin/users/${userBId}/reset-password`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ newPassword: "ResetPasswordB2!" }),
  });
  assert.equal(adminReset.status, 200);
  assert.equal(
    ((await (await app.request("/api/auth/me", { headers: { cookie: cookieB } })).json()) as { user: unknown }).user,
    null,
  );
  const reloginB = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "bob_02", password: "ResetPasswordB2!" }),
  });
  assert.equal(reloginB.status, 200);
  cookieB = cookieOf(reloginB);
});

test("多用户数据严格隔离：收藏、隐藏、屏蔽词、订阅词、个人调级互不影响", async () => {
  // 用户 A 收藏 #1、关闭 #2、订阅 AlphaKeyword、屏蔽 BetaNoise、调级 #1 为 urgent
  assert.equal(
    (
      await app.request("/api/me/items/1", {
        method: "PATCH",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ starred: true, read: true }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/me/items/2", {
        method: "PATCH",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ status: "ignored" }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/me/subscriptions", {
        method: "POST",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ keyword: "AlphaKeyword" }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/me/block-rules", {
        method: "POST",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ pattern: "BetaNoise", mode: "keyword" }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/tier/items/1", {
        method: "PUT",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ tier: "urgent" }),
      })
    ).status,
    200,
  );

  // 用户 B 收藏 #2、调级 #1 为 daily
  assert.equal(
    (
      await app.request("/api/me/items/2", {
        method: "PATCH",
        headers: { cookie: cookieB, "content-type": "application/json" },
        body: JSON.stringify({ starred: true }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/tier/items/1", {
        method: "PUT",
        headers: { cookie: cookieB, "content-type": "application/json" },
        body: JSON.stringify({ tier: "daily" }),
      })
    ).status,
    200,
  );

  // 校验用户 A 视图：只见 #1（已收藏、已读、命中订阅、tier=urgent），#2 已隐藏
  const itemsA = (
    await (await app.request("/api/items?merge=0", { headers: { cookie: cookieA } })).json()
  ) as { items: Array<{ id: number; starred: boolean; read: boolean; matched: string[]; deal_tier: string }> };
  assert.deepEqual(
    itemsA.items.map((x) => x.id),
    [1],
  );
  assert.equal(itemsA.items[0]?.starred, true);
  assert.equal(itemsA.items[0]?.read, true);
  assert.deepEqual(itemsA.items[0]?.matched, ["AlphaKeyword"]);
  assert.equal(itemsA.items[0]?.deal_tier, "urgent");

  // 校验用户 B 视图：同时可见 #1（未收藏、未读、无 A 订阅、tier=daily）和 #2（已收藏、未被 A 屏蔽或隐藏）
  const itemsB = (
    await (await app.request("/api/items?merge=0", { headers: { cookie: cookieB } })).json()
  ) as { items: Array<{ id: number; starred: boolean; read: boolean; matched: string[]; deal_tier: string }> };
  const mapB = new Map(itemsB.items.map((x) => [x.id, x]));
  assert.equal(mapB.size, 2);
  assert.equal(mapB.get(1)?.starred, false);
  assert.equal(mapB.get(1)?.read, false);
  assert.deepEqual(mapB.get(1)?.matched, []);
  assert.equal(mapB.get(1)?.deal_tier, "daily");
  assert.equal(mapB.get(2)?.starred, true);

  // 校验匿名访客不会看到任何用户的收藏/已读
  const itemsGuest = (await (await app.request("/api/items?merge=0")).json()) as {
    items: Array<{ id: number; starred: boolean; read: boolean }>;
  };
  assert.ok(itemsGuest.items.every((x) => x.starred === false && x.read === false));

  // 校验个人界面偏好（实物福利「精选羊毛 / 紧急神车 / 全部羊毛」持久化）按用户严格隔离
  const prefA0 = (await (await app.request("/api/site/bootstrap", { headers: { cookie: cookieA } })).json()) as {
    preferences: { offlineTierFilter: string } | null;
  };
  assert.equal(prefA0.preferences?.offlineTierFilter, "high");

  assert.equal(
    (
      await app.request("/api/me/preferences", {
        method: "PATCH",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ offlineTierFilter: "all" }),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await app.request("/api/me/preferences", {
        method: "PATCH",
        headers: { cookie: cookieB, "content-type": "application/json" },
        body: JSON.stringify({ offlineTierFilter: "urgent" }),
      })
    ).status,
    200,
  );

  const prefA1 = (await (await app.request("/api/site/bootstrap", { headers: { cookie: cookieA } })).json()) as {
    preferences: { offlineTierFilter: string } | null;
  };
  const prefB1 = (await (await app.request("/api/site/bootstrap", { headers: { cookie: cookieB } })).json()) as {
    preferences: { offlineTierFilter: string } | null;
  };
  assert.equal(prefA1.preferences?.offlineTierFilter, "all");
  assert.equal(prefB1.preferences?.offlineTierFilter, "urgent");

  // 非法偏好值返回 400
  assert.equal(
    (
      await app.request("/api/me/preferences", {
        method: "PATCH",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ offlineTierFilter: "invalid" }),
      })
    ).status,
    400,
  );
});

test("热榜按用户严格隔离，且自定义 API 源严格限管理员、不泄露管理员密钥", async () => {
  // 用户 A 创建自定义标签页、配置「我的」平台、添加 NGA 分区
  const tabARes = await app.request("/api/rebang/tabs", {
    method: "POST",
    headers: { cookie: cookieA, "content-type": "application/json" },
    body: JSON.stringify({ name: "A的科技榜", platforms: ["juejin", "github-trending"] }),
  });
  assert.equal(tabARes.status, 201);
  const tabAJson = (await tabARes.json()) as {
    tab: { id: string; name: string };
    config: { customSources: Array<{ apiUrl: string; headers: Record<string, string>; body?: string }> };
  };
  // 返回配置必须对管理员自定义源做脱敏
  assert.equal(tabAJson.config.customSources[0]?.apiUrl, "");
  assert.deepEqual(tabAJson.config.customSources[0]?.headers, {});
  assert.equal(tabAJson.config.customSources[0]?.body, undefined);

  const cfgARes = await app.request("/api/rebang/config", {
    method: "PUT",
    headers: { cookie: cookieA, "content-type": "application/json" },
    body: JSON.stringify({
      favoritePlatforms: ["weibo", "zhihu"],
      // 恶意尝试通过 PUT /api/rebang/config 夹带自定义源，必须被服务端忽略
      customSources: [{ id: "evil-ssrf", name: "evil", apiUrl: "http://127.0.0.1:8788/health" }],
    }),
  });
  assert.equal(cfgARes.status, 200);
  const cfgAJson = (await cfgARes.json()) as {
    favoritePlatforms: string[];
    customSources: Array<{ id: string; apiUrl: string }>;
  };
  assert.deepEqual(cfgAJson.favoritePlatforms, ["weibo", "zhihu"]);
  assert.ok(!cfgAJson.customSources.some((s) => s.id === "evil-ssrf"));
  assert.equal(cfgAJson.customSources[0]?.apiUrl, "");

  // 个人 settings 行里不得持久化任何 customSources
  const rawUserARow = get<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    `rebang_user_config:u:${userAId}`,
  );
  assert.ok(rawUserARow?.value);
  assert.deepEqual(JSON.parse(rawUserARow.value).customSources, []);

  // 用户 A 添加 NGA 分区
  const subARes = await app.request("/api/rebang/sub-boards", {
    method: "POST",
    headers: { cookie: cookieA, "content-type": "application/json" },
    body: JSON.stringify({ fid: "414", name: "游戏综合", targetTabId: "mine" }),
  });
  assert.equal(subARes.status, 201);

  // 用户 B 读取热榜配置：看不到 A 的自定义标签、收藏平台与 NGA 分区
  const cfgB0 = (
    await (await app.request("/api/rebang/config", { headers: { cookie: cookieB } })).json()
  ) as {
    favoritePlatforms: string[];
    customTabs: Array<{ name: string }>;
    subBoards: Array<{ id: string }>;
  };
  assert.deepEqual(cfgB0.customTabs, []);
  assert.deepEqual(cfgB0.favoritePlatforms, []);
  assert.deepEqual(cfgB0.subBoards, []);

  // 用户 B 保存自己的标签页与收藏
  const tabBRes = await app.request("/api/rebang/tabs", {
    method: "POST",
    headers: { cookie: cookieB, "content-type": "application/json" },
    body: JSON.stringify({ name: "B的摸鱼榜", platforms: ["bilibili"] }),
  });
  assert.equal(tabBRes.status, 201);
  await app.request("/api/rebang/config", {
    method: "PUT",
    headers: { cookie: cookieB, "content-type": "application/json" },
    body: JSON.stringify({ favoritePlatforms: ["bilibili"] }),
  });

  // 回查用户 A：完全不受用户 B 影响
  const cfgA1 = (
    await (await app.request("/api/rebang/config", { headers: { cookie: cookieA } })).json()
  ) as {
    favoritePlatforms: string[];
    customTabs: Array<{ name: string }>;
    subBoards: Array<{ id: string }>;
  };
  assert.deepEqual(cfgA1.customTabs.map((t) => t.name), ["A的科技榜"]);
  assert.deepEqual(cfgA1.favoritePlatforms, ["weibo", "zhihu", "nga:fid:414"]);
  assert.deepEqual(cfgA1.subBoards.map((s) => s.id), ["nga:fid:414"]);

  // 普通用户绝对不能调用管理员专属自定义 API 源与管理接口
  for (const [method, url, body] of [
    ["POST", "/api/rebang/custom-sources", { name: "x", apiUrl: "https://example.com" }],
    ["POST", "/api/rebang/custom-sources/test", { name: "x", apiUrl: "https://example.com" }],
    ["DELETE", "/api/rebang/custom-sources/custom-admin-secret", undefined],
    ["GET", "/api/admin/users", undefined],
    ["GET", "/api/ai", undefined],
  ] as const) {
    const res = await app.request(url, {
      method,
      headers: { cookie: cookieA, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(res.status, 401, `expected 401 for regular user on ${method} ${url}`);
  }

  // 未登录访客仍被 401 拦截
  assert.equal(
    (
      await app.request("/api/rebang/tabs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "访客标签", platforms: [] }),
      })
    ).status,
    401,
  );
});

test("维护模式（关闭登录 + 暂停个人端）与封禁用户立即阻断个人写操作", async () => {
  await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ loginEnabled: false, suspendUserSessionsOnClose: true }),
  });

  assert.equal(
    (
      await app.request("/api/rebang/config", {
        method: "PUT",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ favoritePlatforms: ["weibo"] }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await app.request("/api/me/items/1", {
        method: "PATCH",
        headers: { cookie: cookieA, "content-type": "application/json" },
        body: JSON.stringify({ starred: false }),
      })
    ).status,
    403,
  );

  // 恢复开放登录，封禁用户 B → 立即清空登录态且禁止重新登录
  await app.request("/api/admin/access", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ loginEnabled: true, suspendUserSessionsOnClose: false }),
  });
  const banRes = await app.request(`/api/admin/users/${userBId}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ disabled: true }),
  });
  assert.equal(banRes.status, 200);

  assert.equal(
    (await app.request("/api/me/overview", { headers: { cookie: cookieB } })).status,
    401,
  );
  const bannedLogin = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "bob_02", password: "ResetPasswordB2!" }),
  });
  assert.equal(bannedLogin.status, 403);

  // 管理员列表包含 auth_provider 字段
  const listRes = (await (await app.request("/api/admin/users", { headers: adminHeaders })).json()) as {
    users: Array<{ id: number; auth_provider: string; disabled: number }>;
  };
  const rowA = listRes.users.find((u) => u.id === userAId);
  const rowB = listRes.users.find((u) => u.id === userBId);
  assert.equal(rowA?.auth_provider, "local");
  assert.equal(rowB?.auth_provider, "local");
  assert.equal(rowB?.disabled, 1);
});

test("管理员与普通用户权限严格互斥：残留 ADMIN_TOKEN 不会在普通用户会话下保留管理权，admin-login 原子清掉普通会话", async () => {
  // 模拟浏览器同时携带普通用户 Cookie 与残留的 Bearer ADMIN_TOKEN
  const mixedHeaders = {
    cookie: cookieA,
    authorization: "Bearer test-admin-user-auth",
    "content-type": "application/json",
  };

  const checkMixed = (await (await app.request("/api/auth/check", { headers: mixedHeaders })).json()) as {
    isAdmin: boolean;
    hasUserSession: boolean;
  };
  assert.equal(checkMixed.isAdmin, false);
  assert.equal(checkMixed.hasUserSession, true);

  const bootMixed = (await (await app.request("/api/site/bootstrap", { headers: mixedHeaders })).json()) as {
    isAdmin: boolean;
    user: { id: number } | null;
  };
  assert.equal(bootMixed.isAdmin, false);
  assert.equal(bootMixed.user?.id, userAId);

  // 管理接口全部拒绝，自定义 API 源配置依然脱敏
  assert.equal((await app.request("/api/admin/access", { headers: mixedHeaders })).status, 401);
  assert.equal((await app.request("/api/ai", { headers: mixedHeaders })).status, 401);
  assert.equal(
    (
      await app.request("/api/rebang/custom-sources", {
        method: "POST",
        headers: mixedHeaders,
        body: JSON.stringify({ name: "leak", apiUrl: "https://example.com" }),
      })
    ).status,
    401,
  );
  const rebangCfg = (await (await app.request("/api/rebang/config", { headers: mixedHeaders })).json()) as {
    customSources: Array<{ apiUrl: string; headers: Record<string, string> }>;
  };
  assert.equal(rebangCfg.customSources[0]?.apiUrl, "");
  assert.deepEqual(rebangCfg.customSources[0]?.headers, {});

  // 错误管理密码不得清除现有普通用户会话
  const badAdminLogin = await app.request("/api/auth/admin-login", {
    method: "POST",
    headers: { cookie: cookieA, authorization: "Bearer wrong-token" },
  });
  assert.equal(badAdminLogin.status, 401);
  assert.equal(
    ((await (await app.request("/api/auth/me", { headers: { cookie: cookieA } })).json()) as { user: { id: number } | null }).user?.id,
    userAId,
  );

  // 正确管理密码通过 /api/auth/admin-login 切换为管理员：原子销毁旧普通用户会话
  const okAdminLogin = await app.request("/api/auth/admin-login", {
    method: "POST",
    headers: mixedHeaders,
  });
  assert.equal(okAdminLogin.status, 200);
  assert.match(okAdminLogin.headers.get("set-cookie") ?? "", /radar_session=;/i);

  // 旧普通用户 Cookie 在服务端已彻底失效，此时仅持 ADMIN_TOKEN 恢复管理权
  const afterSwitch = (await (await app.request("/api/auth/check", { headers: mixedHeaders })).json()) as {
    isAdmin: boolean;
    hasUserSession: boolean;
  };
  assert.equal(afterSwitch.isAdmin, true);
  assert.equal(afterSwitch.hasUserSession, false);
});

test("本机无 ADMIN_TOKEN 开发模式下，登录普通账号也立即剥离默认管理权限", () => {
  const script = `
    import assert from "node:assert/strict";
    import { Hono } from "hono";
    const { migrate, closeDb } = await import("./src/server/db.ts");
    const { registerApi } = await import("./src/server/routes.ts");
    migrate();
    const app = new Hono();
    registerApi(app);

    // 1. 未登录普通账号时，本机开发态具备默认管理权限
    const beforeCheck = await (await app.request("/api/auth/check")).json();
    assert.equal(beforeCheck.isAdmin, true);
    assert.equal((await app.request("/api/admin/access", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ loginEnabled: true, registrationMode: "open" }),
    })).status, 200);

    // 2. 注册并登录普通账号后，必须立即失去管理权限
    const reg = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "normal_dev_user", password: "Password123!" }),
    });
    assert.equal(reg.status, 201);
    const cookie = reg.headers.get("set-cookie").split(";")[0];

    const userCheck = await (await app.request("/api/auth/check", { headers: { cookie } })).json();
    assert.equal(userCheck.isAdmin, false);
    assert.equal(userCheck.hasUserSession, true);

    const userBoot = await (await app.request("/api/site/bootstrap", { headers: { cookie } })).json();
    assert.equal(userBoot.isAdmin, false);
    assert.equal(userBoot.user.username, "normal_dev_user");

    assert.equal((await app.request("/api/admin/access", { headers: { cookie } })).status, 403);
    assert.equal((await app.request("/api/ai", { headers: { cookie } })).status, 403);
    assert.equal((await app.request("/api/rebang/custom-sources", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "x", apiUrl: "https://example.com" }),
    })).status, 403);

    // 3. 通过 /api/auth/admin-login 退出普通账号并切回本机管理模式
    const back = await app.request("/api/auth/admin-login", { method: "POST", headers: { cookie } });
    assert.equal(back.status, 200);
    const afterCheck = await (await app.request("/api/auth/check", { headers: { cookie } })).json();
    assert.equal(afterCheck.isAdmin, true);
    assert.equal(afterCheck.hasUserSession, false);
    closeDb();
    console.log("NO_ADMIN_TOKEN_ISOLATION_OK");
  `;
  const result = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_PATH: ":memory:",
      SITE_MODE: "selfhost",
      NODE_ENV: "development",
      ADMIN_TOKEN: "",
      RATE_LIMIT_ENABLED: "false",
    },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /NO_ADMIN_TOKEN_ISOLATION_OK/);
});

