export type DealPlatform = "jd" | "taobao" | "pdd" | "waimai" | "other";

export type DealChannel =
  | "haodan"
  | "zhetaoke"
  | "weibo"
  | "coolapk"
  | "zhuanke"
  | "xiaodigu"
  | "douban"
  | "other";

export const DEAL_PLATFORMS: ReadonlyArray<{ key: DealPlatform; label: string }> = [
  { key: "jd", label: "京东" },
  { key: "taobao", label: "淘宝/天猫" },
  { key: "pdd", label: "拼多多" },
  { key: "waimai", label: "外卖团购" },
  { key: "other", label: "其他/活动" },
];

export const DEAL_CHANNELS: ReadonlyArray<{ key: DealChannel; label: string }> = [
  { key: "haodan", label: "好单线报" },
  { key: "zhetaoke", label: "QQ/微信群" },
  { key: "weibo", label: "微博" },
  { key: "coolapk", label: "酷安" },
  { key: "zhuanke", label: "赚客吧" },
  { key: "xiaodigu", label: "小嘀咕" },
  { key: "douban", label: "豆瓣" },
  { key: "other", label: "其他渠道" },
];

export const DEAL_PLATFORM_SET = new Set<string>(DEAL_PLATFORMS.map((p) => p.key));
export const DEAL_CHANNEL_SET = new Set<string>(DEAL_CHANNELS.map((c) => c.key));

export const DEAL_PLATFORM_LABEL: Record<DealPlatform, string> = {
  jd: "京东",
  taobao: "淘宝/天猫",
  pdd: "拼多多",
  waimai: "外卖团购",
  other: "其他/活动",
};

export const DEAL_CHANNEL_LABEL: Record<DealChannel, string> = {
  haodan: "好单线报",
  zhetaoke: "QQ/微信群",
  weibo: "微博",
  coolapk: "酷安",
  zhuanke: "赚客吧",
  xiaodigu: "小嘀咕",
  douban: "豆瓣",
  other: "其他渠道",
};

export function isDealPlatform(v: unknown): v is DealPlatform {
  return typeof v === "string" && DEAL_PLATFORM_SET.has(v);
}

export function isDealChannel(v: unknown): v is DealChannel {
  return typeof v === "string" && DEAL_CHANNEL_SET.has(v);
}

export function formatDealPlatformLabels(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const k = part.trim() as DealPlatform;
    if (k && k !== "other" && DEAL_PLATFORM_LABEL[k]) out.push(DEAL_PLATFORM_LABEL[k]);
  }
  return out;
}

export function formatDealChannelLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const k = raw.trim() as DealChannel;
  if (!k || k === "other") return null;
  return DEAL_CHANNEL_LABEL[k] ?? null;
}

function extractCatename(raw: unknown): string {
  if (!raw) return "";
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as { catename?: unknown; cate?: unknown };
      return String(parsed?.catename ?? parsed?.cate ?? "").trim();
    } catch {
      return "";
    }
  }
  if (typeof raw === "object" && raw !== null) {
    const obj = raw as { catename?: unknown; cate?: unknown };
    return String(obj.catename ?? obj.cate ?? "").trim();
  }
  return "";
}

/**
 * 自动识别实物福利条目的「购物平台」与「线报渠道」。
 * 平台允许返回逗号分隔的多值（如 `jd,taobao`），渠道返回单值。
 */
export function classifyDealFacets(input: {
  sourceId?: string | null;
  raw?: unknown;
  title?: string | null;
  summary?: string | null;
  url?: string | null;
  tags?: string[] | string | null;
  pricePlatform?: string | null;
}): { platform: string; channel: DealChannel } {
  const catename = extractCatename(input.raw);
  const segs = catename ? catename.split("-").map((s) => s.trim()) : [];
  const firstSeg = segs[0] ?? "";
  const lastSeg = segs.length >= 2 ? segs[segs.length - 1] ?? "" : "";

  // 1. 识别渠道（优先依据折淘客源或线报酷 catename 第一段）
  let channel: DealChannel = "other";
  if (input.sourceId === "zhetaoke-qun" || /折淘客|线报群|qq群|微信群/i.test(firstSeg)) {
    channel = "zhetaoke";
  } else if (/好单/.test(firstSeg)) {
    channel = "haodan";
  } else if (/微博/.test(firstSeg)) {
    channel = "weibo";
  } else if (/酷安/.test(firstSeg)) {
    channel = "coolapk";
  } else if (/赚客吧|新赚吧/.test(firstSeg)) {
    channel = "zhuanke";
  } else if (/小嘀咕/.test(firstSeg)) {
    channel = "xiaodigu";
  } else if (/豆瓣/.test(firstSeg)) {
    channel = "douban";
  }

  // 2. 识别购物/活动平台（优先依据 catename 末段，再结合链接、标签、价格平台和标题正文）
  const platforms = new Set<DealPlatform>();
  if (lastSeg) {
    if (/京东/.test(lastSeg)) platforms.add("jd");
    if (/淘宝|天猫|猫超/.test(lastSeg)) platforms.add("taobao");
    if (/拼多多/.test(lastSeg)) platforms.add("pdd");
    if (/外卖|团购|美团|饿了么|闪购/.test(lastSeg)) platforms.add("waimai");
  }

  const hayUrl = `${input.url ?? ""} ${input.summary ?? ""}`.toLowerCase();
  if (platforms.size === 0) {
    if (/(?:u\.jd\.com|item\.m?\.?jd\.com|coupon\.m?\.?jd\.com|union-click\.jd\.com|3\.cn)/.test(hayUrl)) {
      platforms.add("jd");
    }
    if (/(?:m\.tb\.cn|s\.tb\.cn|s\.click\.taobao\.com|uland\.taobao\.com|taobao\.com|tmall\.com)/.test(hayUrl)) {
      platforms.add("taobao");
    }
    if (/(?:p\.pinduoduo\.com|yangkeduo\.com|pinduoduo\.com)/.test(hayUrl)) {
      platforms.add("pdd");
    }
    if (/(?:dpurl\.cn|meituan\.com|u\.ele\.me|ele\.me)/.test(hayUrl)) {
      platforms.add("waimai");
    }
  }

  if (platforms.size === 0 && input.pricePlatform) {
    const pp = input.pricePlatform.toLowerCase();
    if (pp === "jd") platforms.add("jd");
    else if (pp === "tmall" || pp === "taobao") platforms.add("taobao");
    else if (pp === "pdd") platforms.add("pdd");
  }

  if (platforms.size === 0) {
    const tagsText = Array.isArray(input.tags) ? input.tags.join(" ") : String(input.tags ?? "");
    const hayText = `${input.title ?? ""} ${tagsText} ${(input.summary ?? "").slice(0, 240)}`;
    if (/京东|京豆|plus会员|京东外卖|京东闪购/i.test(hayText)) {
      if (/京东外卖|京东闪购/.test(hayText)) platforms.add("waimai");
      else platforms.add("jd");
    }
    if (/淘宝|天猫|猫超|淘金币|聚划算|淘礼金|百亿补贴.*淘宝|淘宝闪购/i.test(hayText)) {
      if (/淘宝闪购/.test(hayText)) platforms.add("waimai");
      else platforms.add("taobao");
    }
    if (/拼多多|多多果园|多多买菜|pdd/i.test(hayText)) {
      platforms.add("pdd");
    }
    if (/美团|饿了么|外卖红包|闪购红包|霸王餐|拼好饭|瑞幸|库迪|奶茶券/i.test(hayText)) {
      platforms.add("waimai");
    }
  }

  const ordered: DealPlatform[] = ["jd", "taobao", "pdd", "waimai"];
  const picked = ordered.filter((p) => platforms.has(p));
  const platform = picked.length > 0 ? picked.join(",") : "other";

  return { platform, channel };
}
