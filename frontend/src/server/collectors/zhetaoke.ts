import { createHash } from "node:crypto";
import { getAffiliateSettings } from "../affiliate.ts";
import { cleanText } from "../enrich/normalize.ts";
import type { Collector, RawItem } from "./types.ts";

/**
 * 折淘客 QQ/微信群实时线报采集器（api_xianbao.ashx）。
 *
 * 从折淘客 162 个群中精选出的 9 个去重核心神车/羊毛/数码/外卖/套利群（2026-12-03 实测均活跃可用）：
 * - 10000136: 发车群(薅羊毛小分队) —— 银行立减、运营商活动、低重合非淘客大毛
 * - 10000102: 2023茅台手机VIP线报 —— 手机高价值撸货行情、本地服务大毛
 * - 10000157: 守候数码家电优惠群 —— 极客数码与电脑外设折扣
 * - 10000182: 微博首发 —— 猫超精细凑单教程、补贴套券
 * - 10000063: 神车捡漏 —— 低价日用硬刚需（纸巾/牙刷/日百）
 * - 10000135: A20神车首发 —— 高频快消、牛奶/速食好价
 * - 10000104: 小破站捡漏总部H1 —— 视频会员直充与日百好价
 * - 10000050: 京东首发家电线报群11 —— 京东自营大家电补贴直降
 * - 1038261844: 外卖福利优惠券群1 —— 瑞幸/必胜客/大众点评等本地吃喝券
 */

export interface ZhetaokeGroupSpec {
  id: string;
  name: string;
  type?: 0 | 1;
}

export const DEFAULT_ZHETAOKE_GROUPS: ZhetaokeGroupSpec[] = [
  { id: "10000136", name: "发车群(薅羊毛小分队)", type: 0 },
  { id: "10000102", name: "手机撸货VIP", type: 0 },
  { id: "10000157", name: "守候数码家电", type: 0 },
  { id: "10000182", name: "微博首发", type: 0 },
  { id: "10000063", name: "神车捡漏", type: 0 },
  { id: "10000135", name: "A20神车首发", type: 0 },
  { id: "10000104", name: "小破站捡漏H1", type: 0 },
  { id: "10000050", name: "京东首发家电11", type: 0 },
  { id: "1038261844", name: "外卖福利优惠券", type: 0 },
];

type ZhetaokeQunConfig = {
  appkey?: string;
  groups?: ZhetaokeGroupSpec[];
  intervalMinutes?: number;
  pageSizePerGroup?: number;
  limit?: number;
  categoryHint?: string;
};

type ZhetaokeMsgItem = {
  add_time?: string;
  type?: string | number;
  id?: string | number;
  content?: string;
  code?: string;
};

type ZhetaokeApiResponse = {
  status?: number;
  msg?: ZhetaokeMsgItem[] | string;
};

const BUY_HOST_RE = /(?:u\.jd\.com|item\.m?\.?jd\.com|s\.click\.taobao\.com|uland\.taobao\.com|m\.tb\.cn|s\.tb\.cn|dpurl\.cn|p\.pinduoduo\.com|yangkeduo\.com)/i;
const COUPON_ONLY_RE = /(?:coupon\.m\.?jd\.com|3\.cn)/i;
const ACTION_SIGNAL_RE = /(?:https?:\/\/|mp:\/\/|\([A-Za-z0-9]{8,14}\)|[¥￥]\s*[A-Za-z0-9]{6,}|\d+(?:\.\d+)?\s*(?:元|折|%|-\s*\d+)|领券|兑换|免费|补贴|秒杀|拍下|到手|实付)/i;
const CHAT_NOISE_RE = /^(?:晚安|早安|睡觉啦|好梦|在吗|打卡|签到|谢谢|收到|哈哈|牛逼|好的|怎么买|可以发送)/;

export function parseChinaTimeIso(raw: string | undefined): string | null {
  const s = (raw ?? "").trim();
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}T${m[4]!.padStart(2, "0")}:${m[5]}:${(m[6] ?? "00").padStart(2, "0")}+08:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function pickPrimaryBuyUrl(urls: string[]): string | null {
  if (!urls.length) return null;
  const direct = urls.find((u) => BUY_HOST_RE.test(u));
  if (direct) return direct;
  const nonCoupon = urls.find((u) => !COUPON_ONLY_RE.test(u));
  return nonCoupon ?? urls[0] ?? null;
}

export function cleanZhetaokeMessage(rawContent: string): {
  lines: string[];
  readableContent: string;
  urls: string[];
  primaryUrl: string | null;
  imageUrl: string | null;
  title: string | null;
  summary: string | null;
  fingerprint: string;
} {
  const raw = rawContent ?? "";

  // 1. 提取非 QQ gchat 防盗链的标准 HTTPS 图片
  let imageUrl: string | null = null;
  const imgTagMatches = [...raw.matchAll(/\[url=(https?:\/\/[^\]]+)\]/gi)];
  for (const m of imgTagMatches) {
    const candidate = (m[1] ?? "").trim();
    if (/^https:\/\//i.test(candidate) && !/gchat\.qpic\.cn/i.test(candidate) && /\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(candidate)) {
      imageUrl = candidate;
      break;
    }
  }

  // 2. 清洗群聊 HTML / 表情符 / QQ 图片标签与常见的“亓/圿/葒包”防屏蔽替换字
  const normalized = decodeHtmlEntities(raw)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\[emoji=[^\]]+\]/gi, "")
    .replace(/\[url=[^\]]+\]/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/(\d+(?:\.\d+)?)\s*亓/g, "$1元")
    .replace(/圿格/g, "价格")
    .replace(/好忦/g, "好价")
    .replace(/神忦/g, "神价")
    .replace(/葒包/g, "红包")
    .replace(/\r\n?/g, "\n");

  const urls = [
    ...new Set(
      (normalized.match(/https?:\/\/[^\s<>"')\]）]+/gi) ?? []).map((u) =>
        u.replace(/[.,;!?，。；！？、]+$/, ""),
      ),
    ),
  ];
  const primaryUrl = pickPrimaryBuyUrl(urls);

  const lines = normalized
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line && !/^[-—_=*~·•]{2,}$/.test(line));

  const readableContent = lines.join("\n").slice(0, 2000);
  if (!readableContent || CHAT_NOISE_RE.test(readableContent) || !ACTION_SIGNAL_RE.test(raw + " " + readableContent)) {
    return {
      lines,
      readableContent,
      urls,
      primaryUrl,
      imageUrl,
      title: null,
      summary: null,
      fingerprint: "",
    };
  }

  // 3. 从正文前几行中提炼可读标题（跳过纯链接、纯淘口令、纯“速度”提示）
  const meaningfulLines = lines.filter((line) => {
    if (/^https?:\/\//i.test(line)) return false;
    if (/^(?:领|拍|领券|下单|加购|购买)\s*[:：]?\s*https?:\/\//i.test(line)) return false;
    if (/^\(?[A-Za-z0-9]{8,14}\)?\s*\/?\/?\s*[A-Za-z]{2}\d{2,4}\s*\/?$/i.test(line)) return false;
    if (/^(?:复制这条|打开淘宝|去\s*#?小程序)/.test(line)) return false;
    return line.replace(/^[/.·\s]+/, "").length >= 3;
  });

  const cleanHeading = (s: string) =>
    s
      .replace(/^[/.·•\s]+/, "")
      .replace(/https?:\/\/[^\s]+/gi, "")
      .replace(/\s+/g, " ")
      .trim();

  let title = "";
  const first = meaningfulLines[0] ? cleanHeading(meaningfulLines[0]) : "";
  const second = meaningfulLines[1] ? cleanHeading(meaningfulLines[1]) : "";
  const finalPayPriceMatch = lines
    .join(" ")
    .match(/(?:最终到手价?|实付(?:到手价?)?|到手价?|券后价?|补贴后价?|折后价?)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元/);

  if (first && finalPayPriceMatch?.[1] && !/\d+(?:\.\d+)?\s*元/.test(first)) {
    title = cleanText(`${first} ${finalPayPriceMatch[1]}元`, 140);
  } else if (first && second && (first.length < 18 || (!/\d/.test(first) && second.length <= 42))) {
    title = cleanText(`${first} ${second}`, 140);
  } else if (first) {
    title = cleanText(first, 140);
  } else {
    title = cleanText(readableContent.replace(/https?:\/\/\S+/gi, " "), 120);
  }

  if (!title || title.length < 4) {
    return {
      lines,
      readableContent,
      urls,
      primaryUrl,
      imageUrl,
      title: null,
      summary: null,
      fingerprint: "",
    };
  }

  // 跨群同款去重指纹：去掉 URL、淘口令与空白差异，避免多个群推同一单导致重复入库
  const coreForHash = lines
    .join(" ")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\([A-Za-z0-9]{8,14}\)/g, "")
    .replace(/[A-Za-z]{2}\d{2,4}\/?/g, "")
    .replace(/[\s/.·•\-—【】\[\]()（）:：,!！?？]/g, "")
    .toLowerCase()
    .slice(0, 120);

  const fingerprint = createHash("sha1").update(coreForHash || title).digest("hex").slice(0, 16);
  const summary = cleanText(lines.join(" · "), 320) || title;

  return {
    lines,
    readableContent,
    urls,
    primaryUrl,
    imageUrl,
    title,
    summary,
    fingerprint,
  };
}

export const zhetaokeCollector: Collector = {
  kind: "zhetaoke",
  label: "折淘客QQ/微信线报群",
  defaults: {
    config: {
      fixedCategory: "offline",
      categoryHint: "offline",
      intervalMinutes: 120,
      pageSizePerGroup: 10,
      limit: 45,
      groups: DEFAULT_ZHETAOKE_GROUPS,
    },
  },
  async collect(ctx) {
    const cfg = ctx.config as Partial<ZhetaokeQunConfig>;
    const appkey = (cfg.appkey || getAffiliateSettings().zhetaokeAppKey || "").trim();
    if (!appkey) {
      return {
        items: [],
        degraded: "未配置折淘客 appkey，请先在「返利转链」填写并保存折淘客对接秘钥",
      };
    }

    const groups = Array.isArray(cfg.groups) && cfg.groups.length > 0 ? cfg.groups : DEFAULT_ZHETAOKE_GROUPS;
    const intervalMinutes = Math.min(Math.max(Math.round(Number(cfg.intervalMinutes ?? 120)), 1), 1440);
    const pageSize = Math.min(Math.max(Math.round(Number(cfg.pageSizePerGroup ?? 10)), 1), 10);
    const limit = Math.min(Math.max(Math.round(Number(cfg.limit ?? 45)), 5), Math.min(ctx.maxItems, 120));
    const categoryHint = typeof cfg.categoryHint === "string" && cfg.categoryHint.trim() ? cfg.categoryHint.trim() : "offline";

    const byFingerprint = new Map<string, RawItem>();
    const warnings: string[] = [];

    // 按官方规范串行拉取（严禁开多线程），每群间小幅让步
    for (const g of groups) {
      const gid = String(g?.id ?? "").trim();
      const gname = String(g?.name ?? gid).trim() || gid;
      const gtype = g?.type === 1 ? 1 : 0;
      if (!gid) continue;

      const apiUrl =
        `https://api.zhetaoke.com:10001/api/api_xianbao.ashx` +
        `?appkey=${encodeURIComponent(appkey)}` +
        `&id=${encodeURIComponent(gid)}` +
        `&type=${gtype}` +
        `&page=1&page_size=${pageSize}&msg=1&interval=${intervalMinutes}`;

      try {
        const res = await ctx.http.json<ZhetaokeApiResponse>(apiUrl);
        const data = res.data;
        if (!data || data.status === 301 || !Array.isArray(data.msg)) {
          continue;
        }
        for (const m of data.msg) {
          const parsed = cleanZhetaokeMessage(String(m?.content ?? ""));
          if (!parsed.title || !parsed.fingerprint) continue;
          if (byFingerprint.has(parsed.fingerprint)) continue;

          const externalId = `ztk-${parsed.fingerprint}`;
          const itemUrl =
            parsed.primaryUrl ??
            `https://www.zhetaoke.com/user/extend/extend_lingquan_xianbao.aspx?ztk=${encodeURIComponent(externalId)}`;

          byFingerprint.set(parsed.fingerprint, {
            externalId,
            url: itemUrl,
            title: parsed.title,
            summary: `[QQ微信群-${gname}] ${parsed.summary ?? parsed.title}`.slice(0, 320),
            content: parsed.readableContent || null,
            imageUrl: parsed.imageUrl,
            author: `折淘客 · ${gname}`,
            categoryHint,
            tags: ["xianbao", "zhetaoke", gname],
            publishedAt: parseChinaTimeIso(m?.add_time),
            raw: {
              catename: `折淘客-${gname}`,
              groupId: gid,
              groupName: gname,
              addTime: m?.add_time ?? null,
              urls: parsed.urls,
            },
          });

          if (byFingerprint.size >= limit) break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`${gname}(${gid}): ${msg}`);
      }

      if (byFingerprint.size >= limit) break;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    const items = [...byFingerprint.values()].slice(0, limit);
    if (!items.length && warnings.length === groups.length) {
      throw new Error(`折淘客线报群全部拉取失败：${warnings[0]}`);
    }

    return warnings.length ? { items, degraded: warnings.slice(0, 3).join("; ") } : { items };
  },
};
