import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dir = mkdtempSync(join(tmpdir(), "radar-zhetaoke-test-"));
process.env.DATABASE_PATH = join(dir, "fixture.sqlite");
process.env.AI_BASE_URL = "";
process.env.AI_MODEL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const { migrate, closeDb } = await import("../src/server/db.ts");
const { saveAffiliateSettings } = await import("../src/server/affiliate.ts");
const { cleanZhetaokeMessage, parseChinaTimeIso, zhetaokeCollector } = await import(
  "../src/server/collectors/zhetaoke.ts"
);
const { classifyDealFacets } = await import("../src/shared/deal-facets.ts");
const { extractPrice } = await import("../src/server/enrich/pricing.ts");

test.after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("折淘客群消息清洗：转码 亓->元、过滤表情与QQ防盗链图片、提取下单主链", () => {
  const sample =
    "参半软毛牙刷3支<br />拍下18.9亓 反9超市卡<br />到手9.9亓 赠标准洗车1次[emoji=F09FA7A7]<br />领 https://3.cn/abc123<br />拍 https://u.jd.com/mODMk0i[url=http://gchat.qpic.cn/download?appid=1407&fileid=xyz]";
  const cleaned = cleanZhetaokeMessage(sample);
  assert.ok(cleaned.title?.includes("参半软毛牙刷3支"));
  assert.equal(cleaned.primaryUrl, "https://u.jd.com/mODMk0i", "优先选 u.jd.com 下单直链而非 3.cn 领券链");
  assert.equal(cleaned.imageUrl, null, "忽略会防盗链裂图的 http://gchat.qpic.cn");
  assert.ok(!cleaned.readableContent.includes("[emoji="));
  assert.ok(!cleaned.readableContent.includes("[url="));
  assert.equal(extractPrice(cleaned.title!, cleaned.summary).price, 9.9, "反9后到手9.9元正确解析");
});

test("折淘客群消息过滤闲聊晚安与问询水贴", () => {
  const chat1 = cleanZhetaokeMessage("晚安宝们，睡觉啦，好梦[emoji=F09F8C99]<br />今天就先到这里啦 好好休息");
  assert.equal(chat1.title, null);
  const chat2 = cleanZhetaokeMessage("可以发送唯品会商品吗");
  assert.equal(chat2.title, null);
});

test("折淘客北京时间转 UTC ISO 不受容器时区影响", () => {
  assert.equal(parseChinaTimeIso("2026/12/3 13:51:21"), "2026-12-03T05:51:21.000Z");
});

test("折淘客渠道标签识别为 zhetaoke（QQ/微信群）", () => {
  const f = classifyDealFacets({
    sourceId: "zhetaoke-qun",
    title: "参半软毛牙刷3支",
    url: "https://u.jd.com/mODMk0i",
  });
  assert.equal(f.channel, "zhetaoke");
  assert.equal(f.platform, "jd");
});

test("折淘客采集器：未配 appkey 温和提示，多群同单自动去重折叠", async () => {
  migrate();
  const warnRes = await zhetaokeCollector.collect({
    sourceId: "zhetaoke-qun",
    cursor: null,
    config: { groups: [{ id: "10000136", name: "发车群" }] },
    maxItems: 20,
    log: () => {},
    http: {
      raw: async () => ({ status: 200, url: "", headers: new Headers(), body: "", bytes: Buffer.alloc(0), contentType: "" }),
      json: async <T>() => ({ data: { status: 200 } as unknown as T, status: 200, url: "", response: {} as any }),
      text: async () => ({ status: 200, url: "", headers: new Headers(), body: "", bytes: Buffer.alloc(0), contentType: "" }),
    },
  });
  assert.match(warnRes.degraded ?? "", /appkey/);

  saveAffiliateSettings({ zhetaokeAppKey: "test-key-123" });
  const out = await zhetaokeCollector.collect({
    sourceId: "zhetaoke-qun",
    cursor: null,
    config: {
      groups: [
        { id: "10000136", name: "发车群" },
        { id: "10000155", name: "帕瓦羊毛" },
      ],
    },
    maxItems: 20,
    log: () => {},
    http: {
      raw: async () => ({ status: 200, url: "", headers: new Headers(), body: "", bytes: Buffer.alloc(0), contentType: "" }),
      text: async () => ({ status: 200, url: "", headers: new Headers(), body: "", bytes: Buffer.alloc(0), contentType: "" }),
      json: async <T>(url: string) => {
        if (url.includes("id=10000136")) {
          return {
            status: 200,
            url,
            response: {} as any,
            data: {
              status: 200,
              msg: [
                { add_time: "2026/12/3 13:53:12", content: "良品铺子 鸡胸肉20袋 25.9元<br />https://u.jd.com/m1Dw2a1" },
                { add_time: "2026/12/3 13:50:00", content: "晚安宝们睡觉啦" },
              ],
            } as T,
          };
        }
        return {
          status: 200,
          url,
          response: {} as any,
          data: {
            status: 200,
            msg: [
              // 同款不同短链，指纹相同应被折叠去重
              { add_time: "2026/12/3 13:53:20", content: "良品铺子 鸡胸肉20袋 25.9元<br />https://u.jd.com/other123" },
              { add_time: "2026/12/3 13:53:04", content: "移动app底部灵犀 0.5元兑换券无门槛直接兑换" },
            ],
          } as T,
        };
      },
    },
  });
  const items = out.items;
  assert.equal(items.length, 2, "同款跨群重复折叠 + 水消息过滤");
  assert.equal(items[0]?.url, "https://u.jd.com/m1Dw2a1");
  assert.ok(items[1]?.url.includes("ztk="), "无直链的纯活动券生成稳定 query 唯一链接避免 url_key 冲突");
});
