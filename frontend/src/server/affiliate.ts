import crypto from "node:crypto";
import { get, run } from "./db.ts";
import {
  AFFILIATE_PLATFORM_LABEL,
  type AffiliateConvertResponse,
  type AffiliatePlatform,
  type AffiliateSettings,
  type ConvertedLinkResult,
  type PlatformReadiness,
  type PublicAffiliateSettings,
} from "../shared/affiliate.ts";

const SETTINGS_KEY = "affiliate_settings";
const CACHE_TTL_MS = 24 * 3_600_000;
const ZTK_PRIMARY = "https://api.zhetaoke.com:10001/api";
const ZTK_BACKUP = "http://api.zhetaoke.cn:10000/api";

export const DEFAULT_AFFILIATE_SETTINGS: AffiliateSettings = {
  enabled: true,
  autoConvertInPush: true,
  resolveShortRedirects: true,
  shareHeader: "",
  shareFooter: "",
  zhetaokeAppKey: "",
  jd: {
    enabled: true,
    unionId: "",
    positionId: "",
    subUnionId: "",
    chainType: "2",
  },
  taobao: {
    enabled: true,
    sid: "",
    pid: "",
    relationId: "",
    preferTkl: true,
  },
  pdd: {
    enabled: true,
    pddAppKey: "",
    pddAppSecret: "",
    pid: "",
    customParameters: "",
  },
  vip: {
    enabled: true,
    sid: "",
    chanTag: "",
  },
  douyin: {
    enabled: true,
    sid: "",
    externalInfo: "",
  },
  meituan: {
    enabled: true,
    sid: "",
    linkType: "2",
    customerId: "",
  },
  eleme: {
    enabled: true,
    sid: "",
    defaultActivityId: "10144",
    customerId: "",
  },
};

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v.trim() : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return "";
  if (s.length <= 4) return "••••";
  return "••••" + s.slice(-4);
}

function normalizeSettings(raw: Partial<AffiliateSettings> | null | undefined, prev: AffiliateSettings): AffiliateSettings {
  const r = raw ?? {};
  const jdRaw = (r.jd ?? {}) as Partial<AffiliateSettings["jd"]>;
  const tbRaw = (r.taobao ?? {}) as Partial<AffiliateSettings["taobao"]>;
  const pddRaw = (r.pdd ?? {}) as Partial<AffiliateSettings["pdd"]>;
  const vipRaw = (r.vip ?? {}) as Partial<AffiliateSettings["vip"]>;
  const dyRaw = (r.douyin ?? {}) as Partial<AffiliateSettings["douyin"]>;
  const mtRaw = (r.meituan ?? {}) as Partial<AffiliateSettings["meituan"]>;
  const elmRaw = (r.eleme ?? {}) as Partial<AffiliateSettings["eleme"]>;

  const chainType = jdRaw.chainType === "1" || jdRaw.chainType === "2" || jdRaw.chainType === "3" ? jdRaw.chainType : prev.jd.chainType;
  const mtLinkType = mtRaw.linkType === "1" || mtRaw.linkType === "2" || mtRaw.linkType === "5" ? mtRaw.linkType : prev.meituan.linkType;

  return {
    enabled: bool(r.enabled, prev.enabled),
    autoConvertInPush: bool(r.autoConvertInPush, prev.autoConvertInPush),
    resolveShortRedirects: bool(r.resolveShortRedirects, prev.resolveShortRedirects),
    shareHeader: r.shareHeader !== undefined ? String(r.shareHeader).trim().slice(0, 200) : prev.shareHeader,
    shareFooter: r.shareFooter !== undefined ? String(r.shareFooter).trim().slice(0, 200) : prev.shareFooter,
    zhetaokeAppKey: str(r.zhetaokeAppKey) || prev.zhetaokeAppKey,
    jd: {
      enabled: bool(jdRaw.enabled, prev.jd.enabled),
      unionId: jdRaw.unionId !== undefined ? str(jdRaw.unionId) : prev.jd.unionId,
      positionId: jdRaw.positionId !== undefined ? str(jdRaw.positionId) : prev.jd.positionId,
      subUnionId: jdRaw.subUnionId !== undefined ? str(jdRaw.subUnionId) : prev.jd.subUnionId,
      chainType,
    },
    taobao: {
      enabled: bool(tbRaw.enabled, prev.taobao.enabled),
      sid: tbRaw.sid !== undefined ? str(tbRaw.sid) : prev.taobao.sid,
      pid: tbRaw.pid !== undefined ? str(tbRaw.pid) : prev.taobao.pid,
      relationId: tbRaw.relationId !== undefined ? str(tbRaw.relationId) : prev.taobao.relationId,
      preferTkl: bool(tbRaw.preferTkl, prev.taobao.preferTkl),
    },
    pdd: {
      enabled: bool(pddRaw.enabled, prev.pdd.enabled),
      pddAppKey: pddRaw.pddAppKey !== undefined ? str(pddRaw.pddAppKey) : prev.pdd.pddAppKey,
      pddAppSecret: str(pddRaw.pddAppSecret) || prev.pdd.pddAppSecret,
      pid: pddRaw.pid !== undefined ? str(pddRaw.pid) : prev.pdd.pid,
      customParameters: pddRaw.customParameters !== undefined ? str(pddRaw.customParameters) : prev.pdd.customParameters,
    },
    vip: {
      enabled: bool(vipRaw.enabled, prev.vip.enabled),
      sid: vipRaw.sid !== undefined ? str(vipRaw.sid) : prev.vip.sid,
      chanTag: vipRaw.chanTag !== undefined ? str(vipRaw.chanTag) : prev.vip.chanTag,
    },
    douyin: {
      enabled: bool(dyRaw.enabled, prev.douyin.enabled),
      sid: dyRaw.sid !== undefined ? str(dyRaw.sid) : prev.douyin.sid,
      externalInfo: dyRaw.externalInfo !== undefined ? str(dyRaw.externalInfo) : prev.douyin.externalInfo,
    },
    meituan: {
      enabled: bool(mtRaw.enabled, prev.meituan.enabled),
      sid: mtRaw.sid !== undefined ? str(mtRaw.sid) : prev.meituan.sid,
      linkType: mtLinkType,
      customerId: mtRaw.customerId !== undefined ? str(mtRaw.customerId) : prev.meituan.customerId,
    },
    eleme: {
      enabled: bool(elmRaw.enabled, prev.eleme.enabled),
      sid: elmRaw.sid !== undefined ? str(elmRaw.sid) : prev.eleme.sid,
      defaultActivityId:
        elmRaw.defaultActivityId !== undefined
          ? str(elmRaw.defaultActivityId) || "10144"
          : prev.eleme.defaultActivityId,
      customerId: elmRaw.customerId !== undefined ? str(elmRaw.customerId) : prev.eleme.customerId,
    },
  };
}

export function getAffiliateSettings(): AffiliateSettings {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", SETTINGS_KEY);
  if (!row?.value) return { ...DEFAULT_AFFILIATE_SETTINGS };
  try {
    const parsed = JSON.parse(row.value) as Partial<AffiliateSettings>;
    return normalizeSettings(parsed, DEFAULT_AFFILIATE_SETTINGS);
  } catch {
    return { ...DEFAULT_AFFILIATE_SETTINGS };
  }
}

export type AffiliateSettingsPatch = Partial<AffiliateSettings> & {
  clearZhetaokeAppKey?: boolean;
  clearPddAppSecret?: boolean;
};

export function saveAffiliateSettings(patch: AffiliateSettingsPatch): AffiliateSettings {
  const prev = getAffiliateSettings();
  const next = normalizeSettings(patch, prev);
  if (patch.clearZhetaokeAppKey) next.zhetaokeAppKey = "";
  if (patch.clearPddAppSecret) next.pdd.pddAppSecret = "";
  run(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    SETTINGS_KEY,
    JSON.stringify(next),
    new Date().toISOString(),
  );
  return next;
}

export function evaluatePlatformReadiness(s: AffiliateSettings): Record<AffiliatePlatform, PlatformReadiness> {
  const appkeyMissing = s.zhetaokeAppKey ? [] : ["折淘客 appkey"];
  const check = (platform: AffiliatePlatform, enabled: boolean, extraMissing: string[]): PlatformReadiness => {
    const missing = [...appkeyMissing, ...extraMissing];
    return {
      platform,
      enabled,
      ready: s.enabled && enabled && missing.length === 0,
      missing,
    };
  };

  return {
    jd: check("jd", s.jd.enabled, s.jd.unionId ? [] : ["京东 unionId"]),
    taobao: check("taobao", s.taobao.enabled, [
      ...(s.taobao.sid ? [] : ["淘宝 sid"]),
      ...(s.taobao.pid ? [] : ["淘宝 pid"]),
    ]),
    pdd: check("pdd", s.pdd.enabled, [
      ...(s.pdd.pddAppKey ? [] : ["拼多多 pdd_app_key"]),
      ...(s.pdd.pddAppSecret ? [] : ["拼多多 pdd_app_secret"]),
      ...(s.pdd.pid ? [] : ["拼多多 pid"]),
    ]),
    vip: check("vip", s.vip.enabled, s.vip.sid ? [] : ["唯品会 sid"]),
    douyin: check("douyin", s.douyin.enabled, s.douyin.sid ? [] : ["抖音 sid"]),
    meituan: check("meituan", s.meituan.enabled, s.meituan.sid ? [] : ["美团 sid"]),
    eleme: check("eleme", s.eleme.enabled, s.eleme.sid ? [] : ["饿了么 sid"]),
  };
}

export function publicAffiliateSettings(s = getAffiliateSettings()): PublicAffiliateSettings {
  const cacheCount = get<{ n: number }>("SELECT COUNT(*) AS n FROM affiliate_link_cache")?.n ?? 0;
  const { zhetaokeAppKey, pdd, ...rest } = s;
  const { pddAppSecret, ...pddRest } = pdd;
  return {
    ...rest,
    hasZhetaokeAppKey: Boolean(zhetaokeAppKey),
    zhetaokeAppKeyHint: maskSecret(zhetaokeAppKey),
    pdd: {
      ...pddRest,
      hasPddAppSecret: Boolean(pddAppSecret),
      pddAppSecretHint: maskSecret(pddAppSecret),
    },
    readiness: evaluatePlatformReadiness(s),
    cacheCount,
  };
}

export function clearAffiliateCache(): number {
  const before = get<{ n: number }>("SELECT COUNT(*) AS n FROM affiliate_link_cache")?.n ?? 0;
  run("DELETE FROM affiliate_link_cache");
  return before;
}

export function anyAffiliatePlatformReady(s = getAffiliateSettings()): boolean {
  if (!s.enabled || !s.zhetaokeAppKey) return false;
  const r = evaluatePlatformReadiness(s);
  return Object.values(r).some((x) => x.ready);
}

/* ------------------------------------------------------------------ *
 * 链接 & 口令识别与中转短链还原
 * ------------------------------------------------------------------ */

const IGNORE_HOSTS = new Set([
  "new.xianbao.fun",
  "xianbao.fun",
  "www.xianbao.fun",
  "www.zhetaoke.com",
  "api.zhetaoke.com",
  "linux.do",
  "www.v2ex.com",
  "v2ex.com",
  "github.com",
  "www.github.com",
  "www.smzdm.com",
  "post.smzdm.com",
  "www.zhihu.com",
  "zhuanlan.zhihu.com",
  "www.xiaohongshu.com",
  "www.bilibili.com",
  "www.reddit.com",
  "m.weibo.cn",
  "weibo.com",
  "mp.weixin.qq.com",
  "www.52pojie.cn",
  "fuliba2023.net",
  "www.zhetaoke.com",
]);

const IMAGE_EXT_RE = /\.(?:jpg|jpeg|png|gif|webp|svg|bmp|ico|mp4|mov)(?:\?|$)/i;

const SHORT_REDIRECT_HOST_RE =
  /(?:^|\.)(?:yuebai\.love|u9c\.cn|5zis\.cn|t\.cn|url\.cn|dwz\.cn|suo\.im|mrw\.so|163cn\.tv|sourl\.cn|u\.to|b23\.tv|my22\.info|xdglt\.com|kurl\d+\.cn|w\.url\.cn)$/i;

export type ExtractedTarget = {
  raw: string;
  kind: "url" | "tkl";
};

function cleanTrailingUrlPunct(raw: string): string {
  return raw.replace(/[，。！？；：、）】》」』'".,;!?]+$/g, "");
}

function isIgnoredUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return true;
    const host = u.hostname.toLowerCase();
    if (IGNORE_HOSTS.has(host)) return true;
    if (IMAGE_EXT_RE.test(u.pathname)) return true;
    return false;
  } catch {
    return true;
  }
}

/** 从一段线报文案中抽取所有待转链 URL 与淘口令（去重并保持出现顺序）。 */
export function extractAffiliateTargets(text: string): ExtractedTarget[] {
  const out: ExtractedTarget[] = [];
  const seen = new Set<string>();
  const push = (raw: string, kind: "url" | "tkl") => {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push({ raw: trimmed, kind });
  };

  // 1) 抽取 URL
  const urlMatches = text.match(/https?:\/\/[^\s"'<>()（）【】[\]《》「」\u4e00-\u9fff]+/gi) ?? [];
  for (const m of urlMatches) {
    const cleaned = cleanTrailingUrlPunct(m);
    if (!isIgnoredUrl(cleaned)) push(cleaned, "url");
  }

  // 2) 抽取淘口令（支持 ￥xxxx￥ / ¥xxxx¥ / $xxxx$ / €xxxx€ / ₴xxxx₴ / ((xxxx)) / 带数字前缀与尾部校验码）
  const tklPatterns = [
    /(?:\d{1,2}\s*)?[￥¥$€₴¢£₤][0-9A-Za-z]{8,14}[￥¥$€₴¢£₤](?:\s*\/[A-Za-z0-9]{2,8})?/g,
    /\(\([0-9A-Za-z]{8,14}\)\)/g,
  ];
  for (const re of tklPatterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const token = match[0].trim();
      // 避免把价格（如 ￥99.9）或纯数字误认成淘口令
      if (!/[A-Za-z]/.test(token)) continue;
      // 如果该口令紧挨着已抽取的 m.tb.cn 链接，仍然保留，方便单独替换口令文案
      push(token, "tkl");
    }
  }

  return out;
}

/** 根据 URL 域名或口令特征自动识别电商平台。 */
export function detectPlatform(input: string, kind: "url" | "tkl"): AffiliatePlatform | "unknown" {
  if (kind === "tkl") {
    if (/douyin|抖音|jinritemai/i.test(input)) return "douyin";
    return "taobao";
  }
  try {
    const u = new URL(input);
    const h = u.hostname.toLowerCase();
    if (
      h === "u.jd.com" ||
      h === "3.cn" ||
      h === "jd.com" ||
      h.endsWith(".jd.com") ||
      h === "jd.hk" ||
      h.endsWith(".jd.hk") ||
      h === "jingxi.com" ||
      h.endsWith(".jingxi.com")
    ) {
      return "jd";
    }
    if (
      h === "tb.cn" ||
      h.endsWith(".tb.cn") ||
      h === "taobao.com" ||
      h.endsWith(".taobao.com") ||
      h === "tmall.com" ||
      h.endsWith(".tmall.com") ||
      h === "tmall.hk" ||
      h.endsWith(".tmall.hk")
    ) {
      return "taobao";
    }
    if (
      h === "pinduoduo.com" ||
      h.endsWith(".pinduoduo.com") ||
      h === "yangkeduo.com" ||
      h.endsWith(".yangkeduo.com")
    ) {
      return "pdd";
    }
    if (h === "vip.com" || h.endsWith(".vip.com")) {
      return "vip";
    }
    if (
      h === "douyin.com" ||
      h.endsWith(".douyin.com") ||
      h === "jinritemai.com" ||
      h.endsWith(".jinritemai.com") ||
      h.endsWith(".iesdouyin.com")
    ) {
      return "douyin";
    }
    if (
      h === "dpurl.cn" ||
      h === "meituan.com" ||
      h.endsWith(".meituan.com") ||
      h.endsWith(".meituan.net") ||
      h.endsWith(".dianping.com")
    ) {
      return "meituan";
    }
    if (h === "ele.me" || h.endsWith(".ele.me")) {
      return "eleme";
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

function isPublicHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const parts = h.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return false;
  }
  if (h.includes(":")) return false; // 跳过 IPv6 字面量防内网探针
  return true;
}

/**
 * 展开第三方短链中转（例如线报酷常见的 f.yuebai.love / u9c.cn / 5zis.cn）。
 * 只追踪 30x Location 与 HTML meta/JS 跳转，最多 5 跳、超时 4s，且严禁访问内网地址。
 */
export async function resolveShortUrl(rawUrl: string): Promise<string> {
  let current = rawUrl;
  for (let hop = 0; hop < 5; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return current;
    }
    if (!isPublicHost(parsed.hostname)) return current;
    if (detectPlatform(current, "url") !== "unknown") return current;
    const looksLikeShort = SHORT_REDIRECT_HOST_RE.test(parsed.hostname) || parsed.pathname.length <= 28;
    if (hop === 0 && !looksLikeShort) return current;

    try {
      const res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(4000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      });
      const loc = res.headers.get("location");
      if (loc && res.status >= 300 && res.status < 400) {
        current = new URL(loc, current).toString();
        continue;
      }
      if (res.ok) {
        const ct = (res.headers.get("content-type") ?? "").toLowerCase();
        if (ct.includes("text/html") || ct.includes("text/plain")) {
          const body = (await res.text()).slice(0, 12_000);
          // 1) meta refresh
          const metaMatch = /<meta[^>]+http-equiv=["']?refresh["']?[^>]+url=([^"'>\s]+)/i.exec(body);
          if (metaMatch?.[1]) {
            current = new URL(metaMatch[1].replace(/&amp;/g, "&"), current).toString();
            continue;
          }
          // 2) JS 跳转或页面内嵌的明确电商目标链接
          const jsMatch =
            /(?:location\.href|location\.replace|window\.open)\s*(?:=|\()\s*["'](https?:\/\/[^"']+)["']/i.exec(body) ??
            /(https?:\/\/(?:u\.jd\.com|item\.m?\.?jd\.com|coupon\.m?\.?jd\.com|m\.tb\.cn|s\.tb\.cn|s\.click\.taobao\.com|uland\.taobao\.com|p\.pinduoduo\.com|t\.vip\.com|v\.douyin\.com|dpurl\.cn|click\.meituan\.com|u\.ele\.me)[^\s"'<>\\]+)/i.exec(
              body,
            );
          if (jsMatch?.[1]) {
            const nextUrl = jsMatch[1].replace(/\\u002F/gi, "/").replace(/\\\//g, "/");
            if (nextUrl !== current) {
              current = nextUrl;
              continue;
            }
          }
        }
      }
      return current;
    } catch {
      return current;
    }
  }
  return current;
}

/* ------------------------------------------------------------------ *
 * 折淘客 API 底层请求（主域名 com + 自动降级备用 cn）
 * ------------------------------------------------------------------ */

async function callZhetaoke(
  path: string,
  params: Record<string, string>,
  method: "GET" | "POST" = "POST",
): Promise<unknown> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") qs.set(k, v);
  }

  let lastErr = "折淘客接口无响应";
  for (const base of [ZTK_PRIMARY, ZTK_BACKUP]) {
    const endpoint = `${base}/${path}`;
    try {
      const res =
        method === "GET"
          ? await fetch(`${endpoint}?${qs.toString()}`, {
              method: "GET",
              signal: AbortSignal.timeout(10_000),
              headers: { Accept: "application/json,text/plain,*/*" },
            })
          : await fetch(endpoint, {
              method: "POST",
              signal: AbortSignal.timeout(10_000),
              headers: {
                "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
                Accept: "application/json,text/plain,*/*",
              },
              body: qs.toString(),
            });
      const text = await res.text();
      if (!res.ok) {
        lastErr = `HTTP ${res.status}: ${text.slice(0, 160)}`;
        continue;
      }
      try {
        return JSON.parse(text);
      } catch {
        lastErr = `返回非 JSON: ${text.slice(0, 160)}`;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastErr);
}

/* ------------------------------------------------------------------ *
 * 各平台折淘客转链适配器
 * ------------------------------------------------------------------ */

type AdapterOutcome = {
  convertedUrl?: string;
  convertedTkl?: string;
  title?: string;
  price?: string;
  commission?: string;
  extra?: Record<string, unknown>;
};

async function convertJd(
  materialUrl: string,
  s: AffiliateSettings,
  couponUrl?: string,
): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    materialId: materialUrl,
    unionId: s.jd.unionId,
    chainType: s.jd.chainType || "2",
    signurl: "0",
  };
  if (s.jd.positionId) params.positionId = s.jd.positionId;
  if (s.jd.subUnionId) params.subUnionId = s.jd.subUnionId;
  if (couponUrl) params.couponUrl = couponUrl;

  const raw = (await callZhetaoke("open_jing_union_open_promotion_byunionid_get.ashx", params, "POST")) as Record<
    string,
    unknown
  >;

  const resp = (raw.jd_union_open_promotion_byunionid_get_response ??
    raw.jd_union_open_promotion_byunionid_get_responce) as Record<string, unknown> | undefined;
  const innerRaw = resp?.result ?? resp?.getResult;
  if (typeof innerRaw === "string") {
    const inner = JSON.parse(innerRaw) as {
      code?: number;
      message?: string;
      data?: { shortURL?: string; clickURL?: string };
    };
    if (inner.code === 200 && inner.data) {
      const convertedUrl = inner.data.shortURL || inner.data.clickURL;
      if (convertedUrl) {
        return {
          convertedUrl,
          extra: { shortURL: inner.data.shortURL, clickURL: inner.data.clickURL },
        };
      }
    }
    throw new Error(inner.message || `京东转链失败 (code=${inner.code ?? "unknown"})`);
  }

  // 兼容折淘客直接报错格式（如 status / content / msg）
  const errMsg =
    (typeof raw.msg === "string" && raw.msg) ||
    (typeof raw.message === "string" && raw.message) ||
    (typeof raw.content === "string" && raw.content) ||
    JSON.stringify(raw).slice(0, 180);
  throw new Error(`京东转链失败: ${errMsg}`);
}

async function convertTaobao(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    sid: s.taobao.sid,
    pid: s.taobao.pid,
    tkl: input,
    signurl: "5",
  };
  if (s.taobao.relationId) params.relation_id = s.taobao.relationId;

  const raw = (await callZhetaoke("open_gaoyongzhuanlian_tkl.ashx", params, "POST")) as {
    status?: number;
    content?: Array<Record<string, unknown>> | string;
    msg?: string;
  };

  if (raw.status === 200 && Array.isArray(raw.content) && raw.content.length > 0) {
    const first = raw.content[0]!;
    const convertedUrl =
      str(first.shorturl) || str(first.shorturl2) || str(first.coupon_click_url) || str(first.item_url) || undefined;
    const convertedTkl = str(first.tkl) || undefined;
    if (convertedUrl || convertedTkl) {
      return {
        convertedUrl,
        convertedTkl,
        title: str(first.title) || str(first.tao_title) || undefined,
        price: str(first.quanhou_jiage) || str(first.size) || undefined,
        commission: str(first.tkfee3) ? `¥${str(first.tkfee3)}` : undefined,
        extra: {
          taoId: first.tao_id,
          shorturl: first.shorturl,
          shorturl2: first.shorturl2,
          couponClickUrl: first.coupon_click_url,
          couponInfo: first.coupon_info,
        },
      };
    }
  }
  const errMsg =
    (typeof raw.content === "string" && raw.content) ||
    (typeof raw.msg === "string" && raw.msg) ||
    JSON.stringify(raw).slice(0, 180);
  throw new Error(`淘宝转链失败: ${errMsg}`);
}

async function convertPdd(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    pdd_app_key: s.pdd.pddAppKey,
    pdd_app_secret: s.pdd.pddAppSecret,
    pid: s.pdd.pid,
    content: input,
  };
  if (s.pdd.customParameters) params.custom_parameters = s.pdd.customParameters;

  const raw = (await callZhetaoke("open_pdd_zhuanlian_new.ashx", params, "GET")) as Record<string, unknown>;
  const zs = raw.goods_zs_unit_generate_response as Record<string, unknown> | undefined;
  if (zs) {
    const convertedUrl =
      str(zs.multi_group_mobile_short_url) ||
      str(zs.mobile_short_url) ||
      str(zs.short_url) ||
      str(zs.multi_group_short_url) ||
      str(zs.multi_group_url) ||
      str(zs.url) ||
      undefined;
    if (convertedUrl) return { convertedUrl, extra: zs };
  }
  const errResp = raw.error_response as { error_msg?: string; sub_msg?: string } | undefined;
  const errMsg =
    errResp?.sub_msg || errResp?.error_msg || str(raw.msg) || str(raw.content) || JSON.stringify(raw).slice(0, 180);
  throw new Error(`拼多多转链失败: ${errMsg}`);
}

async function convertVip(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    sid: s.vip.sid,
    url: input,
  };
  if (s.vip.chanTag) params.chanTag = s.vip.chanTag;

  const raw = (await callZhetaoke("open_vip_genByVIPUrlWithOauth.ashx", params, "GET")) as {
    returnCode?: string;
    returnMessage?: string;
    result?: { urlInfoList?: Array<Record<string, unknown>> };
  };
  const first = raw.result?.urlInfoList?.[0];
  if (first) {
    const convertedUrl = str(first.url) || str(first.noEvokeUrl) || str(first.longUrl) || undefined;
    if (convertedUrl) return { convertedUrl, extra: first };
  }
  throw new Error(`唯品会转链失败: ${raw.returnMessage || JSON.stringify(raw).slice(0, 180)}`);
}

async function convertDouyin(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    sid: s.douyin.sid,
    product_url: input,
    use_coupon: "true",
    need_share_link: "true",
  };
  if (s.douyin.externalInfo) params.external_info = s.douyin.externalInfo;

  const raw = (await callZhetaoke("open_douyin_zhuanlian.ashx", params, "POST")) as {
    code?: number;
    msg?: string;
    sub_msg?: string;
    data?: {
      data?: {
        dy_zlink?: string;
        dy_password?: string;
        share_link?: string;
        coupon_link?: { share_link?: string; share_command?: string };
      };
    };
  };
  const d = raw.data?.data;
  if (d) {
    const convertedUrl = str(d.dy_zlink) || str(d.coupon_link?.share_link) || str(d.share_link) || undefined;
    const convertedTkl = str(d.dy_password) || str(d.coupon_link?.share_command) || undefined;
    if (convertedUrl || convertedTkl) return { convertedUrl, convertedTkl, extra: d as Record<string, unknown> };
  }
  throw new Error(`抖音转链失败: ${raw.sub_msg || raw.msg || JSON.stringify(raw).slice(0, 180)}`);
}

async function convertMeituan(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    sid: s.meituan.sid,
    actId: input,
    linkType: s.meituan.linkType || "2",
  };
  if (s.meituan.customerId) params.customer_id = s.meituan.customerId;

  const raw = (await callZhetaoke("open_meituan_generateLink.ashx", params, "POST")) as {
    status?: number;
    des?: string;
    data?: string;
  };
  if (raw.status === 0 && typeof raw.data === "string" && raw.data.trim()) {
    return {
      convertedUrl: raw.data.startsWith("http") ? raw.data.trim() : undefined,
      convertedTkl: raw.data.startsWith("http") ? undefined : raw.data.trim(),
    };
  }
  throw new Error(`美团转链失败: ${raw.des || JSON.stringify(raw).slice(0, 180)}`);
}

async function convertEleme(input: string, s: AffiliateSettings): Promise<AdapterOutcome> {
  let actId = s.eleme.defaultActivityId || "10144";
  try {
    const u = new URL(input);
    const fromParam = u.searchParams.get("activity_id") || u.searchParams.get("actId") || u.searchParams.get("activityId");
    if (fromParam && /^\d+$/.test(fromParam)) actId = fromParam;
  } catch {
    if (/^\d+$/.test(input.trim())) actId = input.trim();
  }

  const params: Record<string, string> = {
    appkey: s.zhetaokeAppKey,
    sid: s.eleme.sid,
    activity_id: actId,
  };
  if (s.eleme.customerId) params.customer_id = s.eleme.customerId;

  const raw = (await callZhetaoke("open_eleme_generateLink.ashx", params, "POST")) as {
    alibaba_alsc_union_eleme_promotion_officialactivity_get_response?: {
      result_code?: number;
      message?: string;
      data?: {
        title?: string;
        link?: { h5_short_link?: string; h5_url?: string };
      };
    };
  };
  const resp = raw.alibaba_alsc_union_eleme_promotion_officialactivity_get_response;
  const link = resp?.data?.link;
  const convertedUrl = str(link?.h5_short_link) || str(link?.h5_url) || undefined;
  if (convertedUrl) {
    return { convertedUrl, title: str(resp?.data?.title) || undefined };
  }
  throw new Error(`饿了么转链失败: ${resp?.message || JSON.stringify(raw).slice(0, 180)}`);
}

/* ------------------------------------------------------------------ *
 * SQLite 缓存与单链接调度
 * ------------------------------------------------------------------ */

function configFingerprint(platform: AffiliatePlatform, s: AffiliateSettings): string {
  const parts: string[] = [platform, s.zhetaokeAppKey.slice(-6)];
  switch (platform) {
    case "jd":
      parts.push(s.jd.unionId, s.jd.positionId, s.jd.subUnionId, s.jd.chainType);
      break;
    case "taobao":
      parts.push(s.taobao.sid, s.taobao.pid, s.taobao.relationId);
      break;
    case "pdd":
      parts.push(s.pdd.pddAppKey, s.pdd.pid, s.pdd.customParameters);
      break;
    case "vip":
      parts.push(s.vip.sid, s.vip.chanTag);
      break;
    case "douyin":
      parts.push(s.douyin.sid, s.douyin.externalInfo);
      break;
    case "meituan":
      parts.push(s.meituan.sid, s.meituan.linkType, s.meituan.customerId);
      break;
    case "eleme":
      parts.push(s.eleme.sid, s.eleme.defaultActivityId, s.eleme.customerId);
      break;
  }
  return parts.join("|");
}

function makeCacheKey(platform: AffiliatePlatform, input: string, couponUrl: string | undefined, s: AffiliateSettings): string {
  return crypto
    .createHash("sha256")
    .update(`${configFingerprint(platform, s)}||${input}||${couponUrl ?? ""}`)
    .digest("hex");
}

function readCache(cacheKey: string): AdapterOutcome | null {
  const row = get<{
    converted_url: string | null;
    converted_tkl: string | null;
    title: string | null;
    price: string | null;
    commission: string | null;
    created_at: string;
  }>(
    "SELECT converted_url, converted_tkl, title, price, commission, created_at FROM affiliate_link_cache WHERE cache_key = ?",
    cacheKey,
  );
  if (!row) return null;
  const age = Date.now() - Date.parse(row.created_at);
  if (!Number.isFinite(age) || age > CACHE_TTL_MS) return null;
  if (!row.converted_url && !row.converted_tkl) return null;
  return {
    convertedUrl: row.converted_url ?? undefined,
    convertedTkl: row.converted_tkl ?? undefined,
    title: row.title ?? undefined,
    price: row.price ?? undefined,
    commission: row.commission ?? undefined,
  };
}

function writeCache(
  cacheKey: string,
  platform: AffiliatePlatform,
  sourceInput: string,
  resolvedUrl: string | undefined,
  outcome: AdapterOutcome,
): void {
  run(
    `INSERT INTO affiliate_link_cache
      (cache_key, platform, source_input, resolved_url, converted_url, converted_tkl, title, price, commission, extra_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       resolved_url = excluded.resolved_url,
       converted_url = excluded.converted_url,
       converted_tkl = excluded.converted_tkl,
       title = excluded.title,
       price = excluded.price,
       commission = excluded.commission,
       extra_json = excluded.extra_json,
       created_at = excluded.created_at`,
    cacheKey,
    platform,
    sourceInput.slice(0, 500),
    resolvedUrl?.slice(0, 500) ?? null,
    outcome.convertedUrl?.slice(0, 800) ?? null,
    outcome.convertedTkl?.slice(0, 400) ?? null,
    outcome.title?.slice(0, 200) ?? null,
    outcome.price?.slice(0, 40) ?? null,
    outcome.commission?.slice(0, 40) ?? null,
    outcome.extra ? JSON.stringify(outcome.extra).slice(0, 2000) : null,
    new Date().toISOString(),
  );
}

async function convertSingleTarget(
  target: ExtractedTarget,
  s: AffiliateSettings,
  readiness: Record<AffiliatePlatform, PlatformReadiness>,
  options: { bypassCache?: boolean; jdCouponUrl?: string },
): Promise<ConvertedLinkResult> {
  let effectiveInput = target.raw;
  let resolvedUrl: string | undefined;

  let platform = detectPlatform(effectiveInput, target.kind);
  if (platform === "unknown" && target.kind === "url" && s.resolveShortRedirects) {
    const unwrapped = await resolveShortUrl(effectiveInput);
    if (unwrapped && unwrapped !== effectiveInput) {
      resolvedUrl = unwrapped;
      effectiveInput = unwrapped;
      platform = detectPlatform(effectiveInput, "url");
    }
  }

  const platformLabel = AFFILIATE_PLATFORM_LABEL[platform];

  if (platform === "unknown") {
    return {
      original: target.raw,
      kind: target.kind,
      resolvedUrl,
      platform,
      platformLabel,
      status: "skipped_unsupported",
      error: "非已接入的返利电商域名，保持原链接",
    };
  }

  const pr = readiness[platform];
  if (!pr.ready) {
    return {
      original: target.raw,
      kind: target.kind,
      resolvedUrl,
      platform,
      platformLabel,
      status: "skipped_unconfigured",
      error: !s.enabled
        ? "返利转链总开关已关闭"
        : !pr.enabled
          ? `${platformLabel}转链已关闭`
          : `缺少配置：${pr.missing.join(" / ")}`,
    };
  }

  // 如果是京东商品详情页且同文案里有单独的京东券链接，自动二合一转链
  const useJdCoupon =
    platform === "jd" && options.jdCouponUrl && /item\.m?\.?jd\.com/i.test(effectiveInput)
      ? options.jdCouponUrl
      : undefined;

  const cacheKey = makeCacheKey(platform, effectiveInput, useJdCoupon, s);
  if (!options.bypassCache) {
    const cached = readCache(cacheKey);
    if (cached) {
      return {
        original: target.raw,
        kind: target.kind,
        resolvedUrl,
        platform,
        platformLabel,
        status: "converted",
        convertedUrl: cached.convertedUrl,
        convertedTkl: cached.convertedTkl,
        title: cached.title,
        price: cached.price,
        commission: cached.commission,
        fromCache: true,
      };
    }
  }

  try {
    let outcome: AdapterOutcome;
    switch (platform) {
      case "jd":
        outcome = await convertJd(effectiveInput, s, useJdCoupon);
        break;
      case "taobao":
        outcome = await convertTaobao(effectiveInput, s);
        break;
      case "pdd":
        outcome = await convertPdd(effectiveInput, s);
        break;
      case "vip":
        outcome = await convertVip(effectiveInput, s);
        break;
      case "douyin":
        outcome = await convertDouyin(effectiveInput, s);
        break;
      case "meituan":
        outcome = await convertMeituan(effectiveInput, s);
        break;
      case "eleme":
        outcome = await convertEleme(effectiveInput, s);
        break;
    }
    writeCache(cacheKey, platform, target.raw, resolvedUrl, outcome);
    return {
      original: target.raw,
      kind: target.kind,
      resolvedUrl,
      platform,
      platformLabel,
      status: "converted",
      convertedUrl: outcome.convertedUrl,
      convertedTkl: outcome.convertedTkl,
      title: outcome.title,
      price: outcome.price,
      commission: outcome.commission,
      fromCache: false,
    };
  } catch (err) {
    return {
      original: target.raw,
      kind: target.kind,
      resolvedUrl,
      platform,
      platformLabel,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ------------------------------------------------------------------ *
 * 文本批量自动识别 + 替换 + 发单文案生成
 * ------------------------------------------------------------------ */

async function mapConcurrent<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function convertTextAffiliate(
  originalText: string,
  options: { title?: string; itemId?: number; bypassCache?: boolean } = {},
): Promise<AffiliateConvertResponse> {
  const started = Date.now();
  const s = getAffiliateSettings();
  const readiness = evaluatePlatformReadiness(s);
  const targets = extractAffiliateTargets(originalText);

  // 检查同文案内是否有独立的京东优惠券链接，供京东商品详情页做二合一转链
  const jdCouponUrl = targets.find((t) => t.kind === "url" && /coupon\.m?\.?jd\.com/i.test(t.raw))?.raw;

  const links = await mapConcurrent(targets, 4, (target) =>
    convertSingleTarget(target, s, readiness, {
      bypassCache: options.bypassCache,
      jdCouponUrl,
    }),
  );

  // 按原字符串长度倒序替换，防止短前缀误替换长链接
  let convertedText = originalText;
  const replacements = [...links]
    .filter((r) => r.status === "converted" && (r.convertedUrl || r.convertedTkl))
    .sort((a, b) => b.original.length - a.original.length);

  for (const r of replacements) {
    let replacement: string;
    if (r.kind === "tkl") {
      replacement = r.convertedTkl || r.convertedUrl || r.original;
    } else if (r.platform === "taobao" && s.taobao.preferTkl && r.convertedTkl && r.convertedUrl) {
      replacement = `${r.convertedUrl} (${r.convertedTkl})`;
    } else {
      replacement = r.convertedUrl || r.convertedTkl || r.original;
    }
    convertedText = convertedText.split(r.original).join(replacement);
  }

  // 拼装「一键发单文案」：标题 + 已转链正文（避免标题重复）+ 可选头尾签名
  const parts: string[] = [];
  if (s.shareHeader) parts.push(s.shareHeader);
  const cleanTitle = options.title?.trim();
  const cleanBody = convertedText.trim();
  if (cleanTitle && (!cleanBody || !cleanBody.startsWith(cleanTitle.slice(0, 16)))) {
    parts.push(cleanTitle);
  }
  if (cleanBody) parts.push(cleanBody);
  if (s.shareFooter) parts.push(s.shareFooter);
  const shareCopy = parts.join("\n").trim();

  const stats = {
    total: links.length,
    converted: links.filter((x) => x.status === "converted").length,
    skipped: links.filter((x) => x.status === "skipped_unconfigured" || x.status === "skipped_unsupported").length,
    failed: links.filter((x) => x.status === "failed").length,
    cached: links.filter((x) => x.fromCache).length,
  };

  return {
    ok: true,
    itemId: options.itemId,
    title: cleanTitle,
    originalText,
    convertedText,
    shareCopy,
    links,
    stats,
    elapsedMs: Date.now() - started,
  };
}

export async function convertItemAffiliate(
  itemId: number,
  options: { bypassCache?: boolean } = {},
): Promise<AffiliateConvertResponse | null> {
  const row = get<{
    id: number;
    title: string;
    url: string;
    summary: string | null;
    content: string | null;
  }>("SELECT id, title, url, summary, content FROM items WHERE id = ?", itemId);
  if (!row) return null;

  // 优先用正文快照（通常含完整链接/淘口令），回退到 summary，再兜底 url
  const bodyCandidate = (row.content && row.content.trim().length > (row.summary?.trim().length ?? 0)
    ? row.content
    : row.summary) ?? "";
  let text = bodyCandidate.trim();
  // 如果正文里没有包含原始非线报酷链接，则补上 item.url
  if (row.url && !isIgnoredUrl(row.url) && !text.includes(row.url)) {
    text = text ? `${text}\n${row.url}` : row.url;
  }
  if (!text) text = row.title;

  return convertTextAffiliate(text, {
    title: row.title,
    itemId: row.id,
    bypassCache: options.bypassCache,
  });
}

/**
 * 推送链路调用：自动把单条推送里的商品链接转为返利短链/口令。
 * 若未启用自动转链、未配置任何平台或转换失败，安全回退为 null（绝不阻塞或破坏推送）。
 */
export async function resolvePushAffiliateNote(
  itemId: number,
  fallbackUrl: string,
  fallbackSummary?: string | null,
): Promise<{ primaryUrl?: string; extraLines: string[] } | null> {
  const s = getAffiliateSettings();
  if (!s.enabled || !s.autoConvertInPush || !anyAffiliatePlatformReady(s)) return null;

  try {
    const res = itemId
      ? await convertItemAffiliate(itemId)
      : await convertTextAffiliate([fallbackSummary ?? "", fallbackUrl].filter(Boolean).join("\n"));
    if (!res || res.stats.converted === 0) return null;

    const converted = res.links.filter((l) => l.status === "converted");
    const primaryUrl = converted.find((l) => l.convertedUrl)?.convertedUrl;
    const extraLines: string[] = [];
    const seen = new Set<string>();
    for (const l of converted) {
      if (l.convertedUrl && !seen.has(l.convertedUrl)) {
        seen.add(l.convertedUrl);
        extraLines.push(`   🛒 [${l.platformLabel}返利] ${l.convertedUrl}`);
      }
      if (l.convertedTkl && !seen.has(l.convertedTkl)) {
        seen.add(l.convertedTkl);
        extraLines.push(`   🔑 [${l.platformLabel}口令] ${l.convertedTkl}`);
      }
    }
    return { primaryUrl, extraLines };
  } catch (err) {
    console.warn("[affiliate] 推送自动转链异常（已降级原链接）:", err instanceof Error ? err.message : String(err));
    return null;
  }
}
