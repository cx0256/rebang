import type { Context, Hono } from "hono";
import { XMLParser } from "fast-xml-parser";
import { createHttp } from "./http.ts";
import { config } from "./config.ts";
import { get as dbGet, run as dbRun } from "./db.ts";
import { resolveIdentity } from "./auth.ts";
import { limitUserAction } from "./security.ts";
import { detectCookieSiteFromHost, getCookieHeaderForSite } from "./cookie-store.ts";

export type RebangCategory = "social" | "tech" | "finance" | "news" | "entertainment";
export type RebangDefaultTabKey = "mine" | "all";
export type RebangTabKey = string;
export type RebangCustomCategory = "custom" | RebangCategory;
export type RebangViewMode = "compact" | "grid2" | "grid3";

export interface RebangItem {
  id: string;
  title: string;
  url: string;
  desc?: string;
  author?: string;
  hot?: string | number;
  hotValue?: number;
  cover?: string;
  timestamp?: string;
}

export interface RebangPlatformMeta {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  defaultEnabled: boolean;
  isCustom?: boolean;
  isSubBoard?: boolean;
  parentId?: string;
  enabled?: boolean;
  showInAll?: boolean;
}

export interface RebangSubBoardParams {
  fid?: string;
  stid?: string;
  sort?: "hot" | "latest";
  hidePinned?: boolean;
}

export interface RebangSubBoard {
  id: string;
  providerId: "nga";
  name: string;
  subtitle: string;
  params: RebangSubBoardParams;
  color: string;
  showInAll: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RebangProviderPreset {
  key: string;
  name: string;
  subtitle: string;
  params: RebangSubBoardParams;
  requiresCookie?: boolean;
}

export interface RebangProviderMeta {
  id: "nga";
  name: string;
  color: string;
  link: string;
  cookieSite: "nga";
  description: string;
  presets: RebangProviderPreset[];
}

export interface RebangCustomSource {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  enabled: boolean;
  apiUrl: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  format: "json" | "rss";
  itemsPath: string;
  titleField: string;
  urlField: string;
  descField?: string;
  hotField?: string;
  authorField?: string;
  coverField?: string;
  timeField?: string;
  urlPrefix?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RebangCustomTab {
  id: string;
  name: string;
  platforms: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RebangUserConfig {
  tabOrder: RebangTabKey[];
  tabViewModes: Record<string, RebangViewMode>;
  favoritePlatforms: string[];
  allPlatformOrder: string[];
  customTabs: RebangCustomTab[];
  subBoards: RebangSubBoard[];
  customSources: RebangCustomSource[];
}

export interface RebangPlatformResult {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  isCustom?: boolean;
  isSubBoard?: boolean;
  parentId?: string;
  items: RebangItem[];
  updatedAt: string;
  fromCache: boolean;
  error?: string;
}

export const REBANG_PROVIDERS: RebangProviderMeta[] = [
  {
    id: "nga",
    name: "NGA玩家社区",
    color: "#b45309",
    link: "https://bbs.nga.cn/",
    cookieSite: "nga",
    description: "支持按版块 fid、合集 stid 或直接粘贴 NGA 版块链接添加独立分区榜单",
    presets: [
      { key: "fid:414", name: "NGA · 游戏综合", subtitle: "fid=414 · 游戏综合讨论", params: { fid: "414", sort: "hot", hidePinned: true } },
      { key: "fid:334", name: "NGA · 硬件茶谈", subtitle: "fid=334 · 数码装机硬件", params: { fid: "334", sort: "hot", hidePinned: true } },
      { key: "stid:47206901", name: "NGA · 股市技术分析", subtitle: "stid=47206901 · 大时代股市", params: { stid: "47206901", sort: "hot", hidePinned: true } },
      { key: "fid:7", name: "NGA · 魔兽世界", subtitle: "fid=7 · 艾泽拉斯议事厅", params: { fid: "7", sort: "hot", hidePinned: true } },
      { key: "fid:650", name: "NGA · 原神", subtitle: "fid=650 · 原神版面", params: { fid: "650", sort: "hot", hidePinned: true } },
      { key: "fid:510481", name: "NGA · 流放之路2", subtitle: "fid=510481 · POE2 专区", params: { fid: "510481", sort: "hot", hidePinned: true } },
      { key: "fid:524", name: "NGA · 漩涡书院", subtitle: "fid=524 · 网文小说讨论", params: { fid: "524", sort: "hot", hidePinned: true } },
      { key: "fid:784", name: "NGA · 安科区", subtitle: "fid=784 · 跑团安科创作", params: { fid: "784", sort: "hot", hidePinned: true } },
      { key: "fid:-7", name: "NGA · 大漩涡/晴风村", subtitle: "fid=-7 · 需 NGA Cookie", params: { fid: "-7", sort: "hot", hidePinned: true }, requiresCookie: true },
    ],
  },
];

export const DEFAULT_REBANG_TAB_ORDER: RebangDefaultTabKey[] = ["mine", "all"];

export const REBANG_CATEGORIES: { key: RebangDefaultTabKey; label: string }[] = [
  { key: "mine", label: "我的" },
  { key: "all", label: "全部平台" },
];

export const REBANG_PLATFORMS: RebangPlatformMeta[] = [
  // 综合社交
  { id: "weibo", name: "微博热搜", subtitle: "实时热搜榜", category: "social", color: "#e6162d", link: "https://s.weibo.com/top/summary/", defaultEnabled: true },
  { id: "zhihu", name: "知乎热榜", subtitle: "全站热榜", category: "social", color: "#0177d7", link: "https://www.zhihu.com/hot", defaultEnabled: true },
  { id: "baidu", name: "百度热搜", subtitle: "实时热点", category: "social", color: "#2932e1", link: "https://top.baidu.com/board?tab=realtime", defaultEnabled: true },
  { id: "toutiao", name: "今日头条", subtitle: "头条热榜", category: "social", color: "#ff4d4f", link: "https://www.toutiao.com/", defaultEnabled: true },
  { id: "douyin", name: "抖音热榜", subtitle: "实时上升热点", category: "social", color: "#111318", link: "https://www.douyin.com/", defaultEnabled: true },
  { id: "tieba", name: "百度贴吧", subtitle: "热议榜", category: "social", color: "#3385ff", link: "https://tieba.baidu.com/hottopic/browse/topicList", defaultEnabled: true },
  { id: "hupu", name: "虎扑步行街", subtitle: "热帖榜", category: "social", color: "#e84a27", link: "https://bbs.hupu.com/all-gambia", defaultEnabled: true },
  { id: "nga", name: "NGA玩家社区", subtitle: "全站热帖榜", category: "social", color: "#b45309", link: "https://bbs.nga.cn/", defaultEnabled: true },
  { id: "zhihu-daily", name: "知乎日报", subtitle: "每日推荐", category: "social", color: "#0084ff", link: "https://daily.zhihu.com/", defaultEnabled: false },

  // 科技开发
  { id: "juejin", name: "稀土掘金", subtitle: "热门文章榜", category: "tech", color: "#1e80ff", link: "https://juejin.cn/hot/articles", defaultEnabled: true },
  { id: "36kr", name: "36氪", subtitle: "科技创投热榜", category: "tech", color: "#1d70ff", link: "https://www.36kr.com/hot-list/catalog", defaultEnabled: true },
  { id: "sspai", name: "少数派", subtitle: "热门文章", category: "tech", color: "#d71a1b", link: "https://sspai.com/", defaultEnabled: true },
  { id: "ithome", name: "IT之家", subtitle: "科技热榜", category: "tech", color: "#d73502", link: "https://www.ithome.com/", defaultEnabled: true },
  { id: "csdn", name: "CSDN", subtitle: "综合热榜", category: "tech", color: "#fc5531", link: "https://blog.csdn.net/rank/list", defaultEnabled: false },
  { id: "hellogithub", name: "HelloGitHub", subtitle: "热门开源仓库", category: "tech", color: "#2b6cb0", link: "https://hellogithub.com/", defaultEnabled: true },
  { id: "hackernews", name: "Hacker News", subtitle: "Top Stories", category: "tech", color: "#ff6600", link: "https://news.ycombinator.com/", defaultEnabled: true },
  { id: "v2ex", name: "V2EX", subtitle: "最热主题", category: "tech", color: "#475569", link: "https://www.v2ex.com/", defaultEnabled: true },
  { id: "github-trending", name: "GitHub 热门", subtitle: "近期高星项目", category: "tech", color: "#24292f", link: "https://github.com/trending", defaultEnabled: true },
  { id: "qbitai", name: "量子位", subtitle: "AI 前沿快讯", category: "tech", color: "#6366f1", link: "https://www.qbitai.com/", defaultEnabled: false },
  { id: "ifanr", name: "爱范儿", subtitle: "数码前沿", category: "tech", color: "#ef4444", link: "https://www.ifanr.com/", defaultEnabled: false },
  { id: "tmtpost", name: "钛媒体", subtitle: "商业科技", category: "tech", color: "#0284c7", link: "https://www.tmtpost.com/", defaultEnabled: false },

  // 财经商业（NewsNow 风格快讯与热文）
  { id: "wallstreetcn", name: "华尔街见闻快讯", subtitle: "全球 7×24 快讯", category: "finance", color: "#0b66c3", link: "https://wallstreetcn.com/live/global", defaultEnabled: true },
  { id: "wallstreetcn-hot", name: "华尔街见闻热文", subtitle: "日榜精选", category: "finance", color: "#1d4ed8", link: "https://wallstreetcn.com/", defaultEnabled: true },
  { id: "gelonghui", name: "格隆汇快讯", subtitle: "市场动态", category: "finance", color: "#0f766e", link: "https://www.gelonghui.com/live", defaultEnabled: true },
  { id: "eastmoney", name: "东方财富快讯", subtitle: "7×24 财经电报", category: "finance", color: "#d97706", link: "https://kuaixun.eastmoney.com/", defaultEnabled: true },

  // 新闻深度
  { id: "thepaper", name: "澎湃新闻", subtitle: "时政热榜", category: "news", color: "#334155", link: "https://www.thepaper.cn/", defaultEnabled: true },
  { id: "qq-news", name: "腾讯新闻", subtitle: "热点榜", category: "news", color: "#1677ff", link: "https://news.qq.com/", defaultEnabled: true },
  { id: "netease-news", name: "网易新闻", subtitle: "热点榜", category: "news", color: "#d93025", link: "https://m.163.com/hot", defaultEnabled: true },

  // 影音消费
  { id: "bilibili", name: "B站热榜", subtitle: "全站热门视频", category: "entertainment", color: "#fb7299", link: "https://www.bilibili.com/v/popular/all", defaultEnabled: true },
  { id: "smzdm", name: "什么值得买", subtitle: "今日热门好物", category: "entertainment", color: "#e60012", link: "https://www.smzdm.com/top/", defaultEnabled: true },
  { id: "weread", name: "微信读书", subtitle: "飙升榜", category: "entertainment", color: "#22a06b", link: "https://weread.qq.com/", defaultEnabled: false },
];

const CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12_000;

interface CacheEntry {
  items: RebangItem[];
  updatedAt: string;
  expiresAt: number;
  error?: string;
}

const cache = new Map<string, CacheEntry>();
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
});

// 复用 freebie-radar 的 createHttp（curl 优先，自动规避 Node undici TLS/IPv6 异常）
const httpClient = createHttp({
  proxy: config.httpProxy || undefined,
  timeoutMs: REQUEST_TIMEOUT_MS,
  gapMs: 0,
});

async function fetchText(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<string> {
  const res = await httpClient.raw(url, {
    method: opts.method,
    headers: opts.headers,
    body: opts.body,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.body;
}

async function fetchJson<T = any>(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<T> {
  const txt = await fetchText(url, {
    ...opts,
    headers: { accept: "application/json, text/plain, */*", ...opts.headers },
  });
  return JSON.parse(txt) as T;
}

function toIso(ts: unknown): string | undefined {
  if (ts === null || ts === undefined || ts === "") return undefined;
  if (typeof ts === "number") {
    const ms = ts < 1e12 ? ts * 1000 : ts;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const d = new Date(String(ts));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function formatHotNum(n: unknown): { hot?: string; hotValue?: number } {
  if (n === null || n === undefined || n === "") return {};
  if (typeof n === "string" && /[\u4e00-\u9fa5]/.test(n)) {
    const m = n.match(/([\d.]+)/);
    const base = m?.[1] ? parseFloat(m[1]) : 0;
    const mult = n.includes("亿") ? 1e8 : n.includes("万") ? 1e4 : 1;
    return { hot: n.trim(), hotValue: base * mult };
  }
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return {};
  if (num >= 1e8) return { hot: `${(num / 1e8).toFixed(1)}亿`, hotValue: num };
  if (num >= 1e4) return { hot: `${(num / 1e4).toFixed(1)}万`, hotValue: num };
  return { hot: String(Math.round(num)), hotValue: num };
}

function stripHtml(html: string): string {
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchRssItems(
  url: string,
  fallbackLink: string,
  limit = 30,
  headers?: Record<string, string>,
): Promise<RebangItem[]> {
  const xml = await fetchText(url, headers ? { headers } : {});
  const parsed = xmlParser.parse(xml);
  const raw = parsed?.rss?.channel?.item ?? parsed?.feed?.entry;
  const list: any[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list
    .slice(0, limit)
    .map((v, i) => {
      const linkVal =
        typeof v.link === "string"
          ? v.link
          : v.link?.["@_href"] || (Array.isArray(v.link) ? v.link[0]?.["@_href"] : "") || fallbackLink;
      return {
        id: String(v.guid?.["#text"] || v.guid || v.id || linkVal || i),
        title: stripHtml(String(v.title?.["#text"] ?? v.title ?? "")),
        desc: v.description || v.summary ? stripHtml(String(v.description || v.summary)).slice(0, 140) : undefined,
        author: v.author?.name || v["dc:creator"] || undefined,
        timestamp: toIso(v.pubDate || v.updated || v.published),
        url: String(linkVal),
      };
    })
    .filter((x) => x.title);
}

type Fetcher = () => Promise<RebangItem[]>;

const FETCHERS: Record<string, Fetcher> = {
  weibo: async () => {
    const data = await fetchJson<any>("https://weibo.com/ajax/side/hotSearch", {
      headers: { referer: "https://weibo.com/" },
    });
    const list: any[] = data?.data?.realtime ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => {
        const key = v.word_scheme || `#${v.word}#`;
        return {
          id: String(v.mid || v.word || i),
          title: String(v.word || v.note || "").trim(),
          desc: v.note && v.note !== v.word ? String(v.note) : undefined,
          author: v.flag_desc || v.category || undefined,
          ...formatHotNum(v.num),
          timestamp: toIso(v.onboard_time),
          url: `https://s.weibo.com/weibo?q=${encodeURIComponent(key)}&t=31&band_rank=${i + 1}&Refer=top`,
        };
      })
      .filter((x) => x.title);
  },

  zhihu: async () => {
    const data = await fetchJson<any>("https://api.zhihu.com/topstory/hot-list?limit=30");
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => {
        const t = v.target ?? {};
        const qid = t.id ?? "";
        const rawUrl = typeof t.url === "string" ? t.url : "";
        const webUrl = rawUrl.includes("api.zhihu.com/questions/")
          ? rawUrl.replace("https://api.zhihu.com/questions/", "https://www.zhihu.com/question/")
          : qid
            ? `https://www.zhihu.com/question/${qid}`
            : "https://www.zhihu.com/hot";
        return {
          id: String(qid || v.id || i),
          title: String(t.title ?? "").trim(),
          desc: t.excerpt ? String(t.excerpt).trim() : undefined,
          cover: v.children?.[0]?.thumbnail || undefined,
          ...formatHotNum(v.detail_text ? String(v.detail_text).replace("热度", "").trim() : undefined),
          timestamp: toIso(t.created),
          url: webUrl,
        };
      })
      .filter((x) => x.title);
  },

  baidu: async () => {
    const html = await fetchText("https://top.baidu.com/board?tab=realtime", {
      headers: {
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
      },
    });
    const m = html.match(/<!--s-data:(.*?)-->/s);
    if (!m?.[1]) throw new Error("未解析到百度热搜数据");
    const parsed = JSON.parse(m[1]);
    const rawContent: any[] = parsed?.cards?.[0]?.content ?? [];
    const list: any[] = Array.isArray(rawContent[0]?.content) ? rawContent[0].content : rawContent;
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.index ?? i),
        title: String(v.word || v.query || "").trim(),
        desc: v.desc ? String(v.desc).trim() : undefined,
        cover: v.img || undefined,
        ...formatHotNum(v.hotScore),
        url: `https://www.baidu.com/s?wd=${encodeURIComponent(String(v.query || v.word || ""))}`,
      }))
      .filter((x) => x.title);
  },

  toutiao: async () => {
    const data = await fetchJson<any>("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc", {
      headers: { referer: "https://www.toutiao.com/" },
    });
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.ClusterIdStr || i),
        title: String(v.Title || "").trim(),
        cover: v.Image?.url || undefined,
        ...formatHotNum(v.HotValue),
        url: `https://www.toutiao.com/trending/${v.ClusterIdStr}/`,
      }))
      .filter((x) => x.title);
  },

  douyin: async () => {
    const data = await fetchJson<any>(
      "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1",
      { headers: { referer: "https://www.douyin.com/" } },
    );
    const list: any[] = data?.data?.word_list ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.sentence_id || i),
        title: String(v.word || "").trim(),
        ...formatHotNum(v.hot_value),
        timestamp: toIso(v.event_time),
        url: `https://www.douyin.com/hot/${v.sentence_id}`,
      }))
      .filter((x) => x.title);
  },

  tieba: async () => {
    const data = await fetchJson<any>("https://tieba.baidu.com/hottopic/browse/topicList");
    const list: any[] = data?.data?.bang_topic?.topic_list ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.topic_id || i),
        title: String(v.topic_name || "").trim(),
        desc: v.topic_desc ? String(v.topic_desc).trim() : undefined,
        cover: v.topic_pic || undefined,
        ...formatHotNum(v.discuss_num),
        timestamp: toIso(v.create_time),
        url: String(v.topic_url || "https://tieba.baidu.com/").replace(/&amp;/g, "&"),
      }))
      .filter((x) => x.title);
  },

  hupu: async () => {
    const data = await fetchJson<any>("https://m.hupu.com/api/v2/bbs/topicThreads?topicId=1&page=1");
    const list: any[] = data?.data?.topicThreads ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.tid || i),
        title: String(v.title || "").trim(),
        author: v.username || undefined,
        ...formatHotNum(v.replies),
        url: `https://bbs.hupu.com/${v.tid}.html`,
      }))
      .filter((x) => x.title);
  },

  "zhihu-daily": async () => {
    const data = await fetchJson<any>("https://daily.zhihu.com/api/4/news/latest", {
      headers: { referer: "https://daily.zhihu.com/" },
    });
    const list: any[] = (data?.stories ?? []).filter((s: any) => s.type === 0);
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.id || i),
        title: String(v.title || "").trim(),
        author: v.hint || undefined,
        cover: v.images?.[0] || undefined,
        url: String(v.url || `https://daily.zhihu.com/story/${v.id}`),
      }))
      .filter((x) => x.title);
  },

  juejin: async () => {
    const data = await fetchJson<any>(
      "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot",
    );
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.content?.content_id || i),
        title: String(v.content?.title || "").trim(),
        author: v.author?.name || undefined,
        ...formatHotNum(v.content_counter?.hot_rank),
        url: `https://juejin.cn/post/${v.content?.content_id}`,
      }))
      .filter((x) => x.title);
  },

  "36kr": async () => {
    try {
      const data = await fetchJson<any>("https://gateway.36kr.com/api/mis/nav/home/nav/rank/hot", {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          partner_id: "wap",
          param: { siteId: 1, platformId: 2 },
          timestamp: Date.now(),
        }),
      });
      const list: any[] = data?.data?.hotRankList ?? [];
      if (list.length > 0) {
        return list
          .slice(0, 30)
          .map((v, i) => {
            const m = v.templateMaterial ?? {};
            return {
              id: String(v.itemId || i),
              title: String(m.widgetTitle || "").trim(),
              author: m.authorName || undefined,
              cover: m.widgetImage || undefined,
              ...formatHotNum(m.statRead || m.statCollect),
              timestamp: toIso(v.publishTime),
              url: `https://www.36kr.com/p/${v.itemId}`,
            };
          })
          .filter((x) => x.title);
      }
    } catch {
      // 降级到 36kr 官方 RSS
    }
    return fetchRssItems("https://36kr.com/feed", "https://www.36kr.com/");
  },

  sspai: async () => {
    const data = await fetchJson<any>(
      `https://sspai.com/api/v1/article/tag/page/get?limit=30&tag=${encodeURIComponent("热门文章")}`,
    );
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.id || i),
        title: String(v.title || "").trim(),
        desc: v.summary ? String(v.summary).trim() : undefined,
        author: v.author?.nickname || undefined,
        ...formatHotNum(v.like_count),
        timestamp: toIso(v.released_time),
        url: `https://sspai.com/post/${v.id}`,
      }))
      .filter((x) => x.title);
  },

  ithome: async () => fetchRssItems("https://www.ithome.com/rss/", "https://www.ithome.com/"),

  csdn: async () => {
    const data = await fetchJson<any>("https://blog.csdn.net/phoenix/web/blog/hot-rank?page=0&pageSize=30");
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.productId || i),
        title: String(v.articleTitle || "").trim(),
        author: v.nickName || undefined,
        ...formatHotNum(v.hotRankScore),
        url: String(v.articleDetailUrl || "https://blog.csdn.net/"),
      }))
      .filter((x) => x.title);
  },

  hellogithub: async () => {
    const data = await fetchJson<any>("https://abroad.hellogithub.com/v1/?sort_by=featured&tid=&page=1");
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.item_id || i),
        title: String(v.title || "").trim(),
        desc: v.summary ? String(v.summary).trim() : undefined,
        author: v.author || undefined,
        ...formatHotNum(v.clicks_total),
        timestamp: toIso(v.updated_at),
        url: `https://hellogithub.com/repository/${v.item_id}`,
      }))
      .filter((x) => x.title);
  },

  hackernews: async () => {
    const data = await fetchJson<any>("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30");
    const list: any[] = data?.hits ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.objectID || i),
        title: String(v.title || "").trim(),
        author: v.author || undefined,
        ...formatHotNum(v.points),
        timestamp: toIso(v.created_at),
        url: v.url || `https://news.ycombinator.com/item?id=${v.objectID}`,
      }))
      .filter((x) => x.title);
  },

  v2ex: async () => {
    const list = await fetchJson<any[]>("https://www.v2ex.com/api/topics/hot.json");
    return (list ?? [])
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.id || i),
        title: String(v.title || "").trim(),
        author: v.member?.username || undefined,
        ...formatHotNum(v.replies),
        timestamp: toIso(v.created),
        url: String(v.url || `https://www.v2ex.com/t/${v.id}`),
      }))
      .filter((x) => x.title);
  },

  "github-trending": async () => {
    const since = new Date(Date.now() - 7 * 86400 * 1000).toISOString().slice(0, 10);
    const headers: Record<string, string> = { accept: "application/vnd.github+json" };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const data = await fetchJson<any>(
      `https://api.github.com/search/repositories?q=created:>${since}&sort=stars&order=desc&per_page=25`,
      { headers },
    );
    const list: any[] = data?.items ?? [];
    return list
      .slice(0, 25)
      .map((v, i) => ({
        id: String(v.id || i),
        title: `${v.full_name}${v.description ? ` — ${v.description}` : ""}`.slice(0, 140),
        desc: v.description || undefined,
        author: v.language || v.owner?.login || undefined,
        ...formatHotNum(v.stargazers_count),
        timestamp: toIso(v.created_at),
        url: String(v.html_url),
      }))
      .filter((x) => x.title);
  },

  qbitai: async () => fetchRssItems("https://www.qbitai.com/feed", "https://www.qbitai.com/", 25),
  ifanr: async () => fetchRssItems("https://www.ifanr.com/feed", "https://www.ifanr.com/", 25),
  tmtpost: async () => fetchRssItems("https://www.tmtpost.com/rss.xml", "https://www.tmtpost.com/", 25),

  wallstreetcn: async () => {
    const data = await fetchJson<any>(
      "https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&limit=30",
    );
    const list: any[] = data?.data?.items ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => {
        const plain = stripHtmlKeepNewlines(String(v.content_text || v.content || ""));
        const title = String(v.title || plain).trim().slice(0, 110);
        return {
          id: String(v.id || i),
          title,
          desc: plain && plain !== title ? plain : undefined,
          timestamp: toIso(v.display_time),
          url: v.uri || "https://wallstreetcn.com/live/global",
        };
      })
      .filter((x) => x.title);
  },

  "wallstreetcn-hot": async () => {
    const data = await fetchJson<any>(
      "https://api-one-wscn.awtmt.com/apiv1/content/articles/hot?period=day",
    );
    const list: any[] = data?.data?.day_items ?? [];
    if (list.length > 0) {
      return list
        .slice(0, 30)
        .map((v, i) => ({
          id: String(v.id || i),
          title: String(v.title || "").trim(),
          desc: v.content_short ? String(v.content_short).trim() : undefined,
          author: v.author?.display_name || undefined,
          ...formatHotNum(v.pageviews || v.comment_count),
          timestamp: toIso(v.display_time),
          url: v.uri || `https://wallstreetcn.com/articles/${v.id}`,
        }))
        .filter((x) => x.title);
    }
    return fetchRssItems("https://dedicated.wallstreetcn.com/rss.xml", "https://wallstreetcn.com/", 25);
  },

  gelonghui: async () => {
    const data = await fetchJson<any>(
      "https://www.gelonghui.com/api/live-channels/all/lives/v4?limit=30",
      { headers: { referer: "https://www.gelonghui.com/live" } },
    );
    const list: any[] = data?.result ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => {
        const rawRoute = typeof v.route === "string" ? v.route.trim() : "";
        let linkUrl = "https://www.gelonghui.com/live";
        if (rawRoute) {
          if (/^https?:\/\//i.test(rawRoute)) linkUrl = rawRoute;
          else if (/^https?\/\//i.test(rawRoute)) linkUrl = rawRoute.replace(/^(https?)\/\//i, "$1://");
          else linkUrl = `https://www.gelonghui.com${rawRoute.startsWith("/") ? "" : "/"}${rawRoute}`;
        }
        return {
          id: String(v.id || i),
          title: String(v.title || stripHtml(String(v.content || ""))).trim().slice(0, 110),
          desc: v.content ? stripHtmlKeepNewlines(String(v.content)) : undefined,
          timestamp: toIso(v.createTimestamp),
          url: linkUrl,
        };
      })
      .filter((x) => x.title);
  },

  eastmoney: async () => {
    const data = await fetchJson<any>(
      `https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=30&req_trace=${Date.now()}`,
      { headers: { referer: "https://kuaixun.eastmoney.com/" } },
    );
    const list: any[] = data?.data?.fastNewsList ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.code || i),
        title: String(v.title || v.summary || "").trim().slice(0, 110),
        desc: v.summary && v.summary !== v.title ? String(v.summary).trim() : undefined,
        author: "东方财富",
        timestamp: toIso(v.showTime),
        url: v.code ? `https://finance.eastmoney.com/a/${v.code}.html` : "https://kuaixun.eastmoney.com/",
      }))
      .filter((x) => x.title);
  },

  thepaper: async () => {
    const data = await fetchJson<any>("https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar");
    const list: any[] = data?.data?.hotNews ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.contId || i),
        title: String(v.name || "").trim(),
        cover: v.pic || undefined,
        ...formatHotNum(v.praiseTimes),
        timestamp: toIso(v.pubTimeLong),
        url: `https://www.thepaper.cn/newsDetail_forward_${v.contId}`,
      }))
      .filter((x) => x.title);
  },

  "qq-news": async () => {
    const data = await fetchJson<any>("https://r.inews.qq.com/gw/event/hot_ranking_list?page_size=40");
    const list: any[] = (data?.idlist?.[0]?.newslist ?? []).slice(1);
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.id || i),
        title: String(v.title || "").trim(),
        desc: v.abstract ? String(v.abstract).trim() : undefined,
        author: v.source || undefined,
        ...formatHotNum(v.hotEvent?.hotScore),
        timestamp: toIso(v.timestamp),
        url: `https://new.qq.com/rain/a/${v.id}`,
      }))
      .filter((x) => x.title);
  },

  "netease-news": async () => {
    const data = await fetchJson<any>("https://m.163.com/fe/api/hot/news/flow");
    const list: any[] = data?.data?.list ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.docid || i),
        title: String(v.title || "").trim(),
        author: v.source || undefined,
        timestamp: toIso(v.ptime),
        url: `https://www.163.com/dy/article/${v.docid}.html`,
      }))
      .filter((x) => x.title);
  },

  bilibili: async () => {
    const data = await fetchJson<any>("https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1", {
      headers: { referer: "https://www.bilibili.com/" },
    });
    const list: any[] = data?.data?.list ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.bvid || i),
        title: String(v.title || "").trim(),
        desc: v.desc ? String(v.desc).trim() : undefined,
        author: v.owner?.name || undefined,
        cover: typeof v.pic === "string" ? v.pic.replace(/^http:/, "https:") : undefined,
        ...formatHotNum(v.stat?.view),
        timestamp: toIso(v.pubdate),
        url: v.short_link_v2 || `https://www.bilibili.com/video/${v.bvid}`,
      }))
      .filter((x) => x.title);
  },

  smzdm: async () => {
    const data = await fetchJson<any>("https://post.smzdm.com/rank/json_more/?unit=1", {
      headers: { referer: "https://www.smzdm.com/top/" },
    });
    const list: any[] = data?.data ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => ({
        id: String(v.article_id || i),
        title: String(v.title || "").trim(),
        desc: v.content ? stripHtml(String(v.content)).slice(0, 140) : undefined,
        author: v.nickname || undefined,
        ...formatHotNum(v.collection_count),
        timestamp: toIso(v.time_sort),
        url: String(v.jump_link || "https://www.smzdm.com/top/"),
      }))
      .filter((x) => x.title);
  },

  weread: async () => {
    const data = await fetchJson<any>("https://weread.qq.com/web/bookListInCategory/rising?rank=1");
    const list: any[] = data?.books ?? [];
    return list
      .slice(0, 30)
      .map((v, i) => {
        const b = v.bookInfo ?? {};
        return {
          id: String(b.bookId || i),
          title: String(b.title || "").trim(),
          desc: b.intro ? String(b.intro).trim() : undefined,
          author: [b.author, b.category].filter(Boolean).join(" · ") || undefined,
          cover: typeof b.cover === "string" ? b.cover.replace(/^http:/, "https:") : undefined,
          ...formatHotNum(v.readingCount),
          url: `https://weread.qq.com/web/search/books?keyword=${encodeURIComponent(String(b.title || ""))}`,
        };
      })
      .filter((x) => x.title);
  },

  nga: async () => {
    const ngaCookie = getCookieHeaderForSite("nga");
    const data = await fetchJson<any>(
      "https://ngabbs.com/nuke.php?__lib=load_topic&__act=load_topic_reply_ladder2&opt=1&all=1",
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-user-agent": "Nga_Official",
          referer: "https://ngabbs.com/",
          ...(ngaCookie ? { cookie: ngaCookie.header } : {}),
        },
        body: "__output=14",
      },
    );
    const list: any[] = data?.result?.[0] ?? [];
    const attachPre: string = data?.result?.[3]?.attach_pre || "https://img.nga.cn/attachments/";
    return list
      .slice(0, 30)
      .map((v, i) => {
        const forum = v.parent?.["2"] ? String(v.parent["2"]).trim() : "";
        const authorName = v.author ? String(v.author).trim() : "";
        const author = [forum, authorName].filter(Boolean).join(" · ") || undefined;
        const firstAttach = v.attachs?.[0]?.attachurl ? String(v.attachs[0].attachurl) : "";
        const cover = firstAttach
          ? /^https?:\/\//i.test(firstAttach)
            ? firstAttach
            : `${attachPre}${firstAttach.replace(/^\/+/, "")}`
          : undefined;
        const repliesNum = Number(v.replies);
        const descParts: string[] = [];
        if (forum) descParts.push(`版块：${forum}`);
        if (Number.isFinite(repliesNum) && repliesNum > 0) descParts.push(`回复数：${repliesNum}`);
        const tpcurl = v.tpcurl ? String(v.tpcurl) : `/read.php?tid=${v.tid}`;
        const url = /^https?:\/\//i.test(tpcurl) ? tpcurl : `https://bbs.nga.cn${tpcurl}`;
        return {
          id: String(v.tid || i),
          title: stripHtml(String(v.subject || "")).trim(),
          desc: descParts.length ? descParts.join(" · ") : undefined,
          author,
          cover,
          ...formatHotNum(v._ladder_score ?? v.replies),
          timestamp: toIso(v.lastpost ?? v.postdate),
          url,
        };
      })
      .filter((x) => x.title);
  },
};

const PLATFORM_MAP = new Map(REBANG_PLATFORMS.map((p) => [p.id, p]));
const REBANG_CONFIG_KEY = "rebang_user_config";
const PROTECTED_TAB_SET = new Set<string>(DEFAULT_REBANG_TAB_ORDER);
const VALID_CUSTOM_CATEGORIES = new Set<RebangCustomCategory>([
  "custom",
  "social",
  "tech",
  "finance",
  "news",
  "entertainment",
]);

function normalizeTabOrder(input?: unknown, customTabs: RebangCustomTab[] = []): RebangTabKey[] {
  const validSet = new Set<string>([...DEFAULT_REBANG_TAB_ORDER, ...customTabs.map((t) => t.id)]);
  const out: RebangTabKey[] = [];
  if (Array.isArray(input)) {
    for (const raw of input) {
      if (typeof raw === "string" && validSet.has(raw) && !out.includes(raw)) {
        out.push(raw);
      }
    }
  }
  for (const key of DEFAULT_REBANG_TAB_ORDER) {
    if (!out.includes(key)) out.push(key);
  }
  for (const tab of customTabs) {
    if (!out.includes(tab.id)) out.push(tab.id);
  }
  return out;
}

function normalizeTabViewModes(
  input: unknown,
  customTabs: RebangCustomTab[] = [],
): Record<string, RebangViewMode> {
  const validTabSet = new Set<string>([...DEFAULT_REBANG_TAB_ORDER, ...customTabs.map((t) => t.id)]);
  const out: Record<string, RebangViewMode> = {};
  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (validTabSet.has(k) && (v === "compact" || v === "grid2" || v === "grid3")) {
        out[k] = v;
      }
    }
  }
  return out;
}

function normalizePlatformIdList(input: unknown, extraValidSet: Set<string>): string[] {
  const out: string[] = [];
  if (Array.isArray(input)) {
    for (const id of input) {
      if (typeof id === "string" && (PLATFORM_MAP.has(id) || extraValidSet.has(id)) && !out.includes(id)) {
        out.push(id);
      }
    }
  }
  return out;
}

function parseNgaTargetInput(raw: {
  fid?: unknown;
  stid?: unknown;
  url?: unknown;
}): { fid?: string; stid?: string } {
  let fid = raw.fid !== undefined && raw.fid !== null ? String(raw.fid).trim() : "";
  let stid = raw.stid !== undefined && raw.stid !== null ? String(raw.stid).trim() : "";
  const urlStr = raw.url !== undefined && raw.url !== null ? String(raw.url).trim() : "";

  if (urlStr) {
    try {
      const u = new URL(urlStr);
      const uFid = u.searchParams.get("fid");
      const uStid = u.searchParams.get("stid");
      if (!fid && uFid) fid = uFid.trim();
      if (!stid && uStid) stid = uStid.trim();
    } catch {
      // 也兼容用户直接输入 fid=334 或 stid=47206901 或纯数字 -7 / 334
      const mFid = urlStr.match(/fid=(-?\d+)/i);
      const mStid = urlStr.match(/stid=(\d+)/i);
      if (!fid && mFid?.[1]) fid = mFid[1];
      if (!stid && mStid?.[1]) stid = mStid[1];
      if (!fid && !stid && /^-?\d+$/.test(urlStr)) fid = urlStr;
    }
  }

  if (fid && !/^-?\d+$/.test(fid)) {
    throw new Error("NGA 版块 ID (fid) 必须为整数（例如 414、334 或 -7）");
  }
  if (stid && !/^\d+$/.test(stid)) {
    throw new Error("NGA 合集 ID (stid) 必须为正整数");
  }
  if (!fid && !stid) {
    throw new Error("请填写 NGA 版块 ID (fid)、合集 ID (stid)，或粘贴版块网址");
  }
  return stid ? { stid } : { fid };
}

function normalizeSubBoardInput(
  raw: Record<string, unknown>,
  existing?: RebangSubBoard,
): RebangSubBoard {
  const now = new Date().toISOString();
  const providerId = "nga" as const;
  const rawParams = (raw.params && typeof raw.params === "object" ? raw.params : raw) as Record<string, unknown>;
  const target = existing && rawParams.fid === undefined && rawParams.stid === undefined && rawParams.url === undefined
    ? { fid: existing.params.fid, stid: existing.params.stid }
    : parseNgaTargetInput({
        fid: rawParams.fid,
        stid: rawParams.stid,
        url: rawParams.url ?? raw.url,
      });

  const id = existing?.id || (target.stid ? `nga:stid:${target.stid}` : `nga:fid:${target.fid}`);
  const defaultName = target.stid ? `NGA · 合集 ${target.stid}` : `NGA · 版块 ${target.fid}`;
  const name = String(raw.name ?? existing?.name ?? defaultName).trim().slice(0, 36) || defaultName;
  const sortRaw = String(rawParams.sort ?? existing?.params.sort ?? "hot").toLowerCase();
  const sort: "hot" | "latest" = sortRaw === "latest" ? "latest" : "hot";
  const hidePinned =
    rawParams.hidePinned !== undefined
      ? Boolean(rawParams.hidePinned)
      : (existing?.params.hidePinned ?? true);
  const defaultSub = `${target.stid ? `stid=${target.stid}` : `fid=${target.fid}`} · ${sort === "hot" ? "热评" : "最新"}`;
  const subtitle = String(raw.subtitle ?? existing?.subtitle ?? defaultSub).trim().slice(0, 48) || defaultSub;
  const colorRaw = String(raw.color ?? existing?.color ?? "#b45309").trim();
  const color = /^#[0-9a-fA-F]{3,8}$/.test(colorRaw) ? colorRaw : "#b45309";

  return {
    id,
    providerId,
    name,
    subtitle,
    params: {
      ...(target.fid ? { fid: target.fid } : {}),
      ...(target.stid ? { stid: target.stid } : {}),
      sort,
      hidePinned,
    },
    color,
    showInAll: raw.showInAll !== undefined ? Boolean(raw.showInAll) : (existing?.showInAll ?? false),
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : (existing?.enabled ?? true),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

function normalizeSubBoards(input: unknown): RebangSubBoard[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: RebangSubBoard[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    try {
      const obj = raw as Record<string, unknown>;
      const existingId = typeof obj.id === "string" ? obj.id.trim() : "";
      const normalized = normalizeSubBoardInput(obj);
      const finalId = existingId || normalized.id;
      if (seen.has(finalId)) continue;
      seen.add(finalId);
      out.push({ ...normalized, id: finalId });
    } catch {
      // skip invalid legacy entry
    }
  }
  return out;
}

function subBoardToMeta(s: RebangSubBoard): RebangPlatformMeta {
  const link = s.params.stid
    ? `https://bbs.nga.cn/thread.php?stid=${encodeURIComponent(s.params.stid)}`
    : `https://bbs.nga.cn/thread.php?fid=${encodeURIComponent(s.params.fid ?? "")}`;
  return {
    id: s.id,
    name: s.name,
    subtitle: s.subtitle,
    category: "social",
    color: s.color || "#b45309",
    link,
    defaultEnabled: s.showInAll && s.enabled,
    isSubBoard: true,
    parentId: s.providerId,
    enabled: s.enabled,
    showInAll: s.showInAll,
  };
}

// 同一论坛并发限流队列：避免同一 Tab 内多个 NGA 分区同时刷新触发风控
const providerQueues = new Map<string, { active: number; lastRunAt: number; waiters: (() => void)[] }>();

async function runWithProviderLimit<T>(providerId: string, fn: () => Promise<T>, maxConcurrency = 2, gapMs = 180): Promise<T> {
  let state = providerQueues.get(providerId);
  if (!state) {
    state = { active: 0, lastRunAt: 0, waiters: [] };
    providerQueues.set(providerId, state);
  }
  if (state.active >= maxConcurrency) {
    await new Promise<void>((resolve) => state!.waiters.push(resolve));
  }
  state.active += 1;
  try {
    const waitMs = Math.max(0, state.lastRunAt + gapMs - Date.now());
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    state.lastRunAt = Date.now();
    return await fn();
  } finally {
    state.active -= 1;
    const next = state.waiters.shift();
    if (next) next();
  }
}

async function fetchNgaSubBoardItems(subBoard: RebangSubBoard): Promise<RebangItem[]> {
  return runWithProviderLimit("nga", async () => {
    const ngaCookie = getCookieHeaderForSite("nga");
    const body = subBoard.params.stid
      ? `stid=${encodeURIComponent(subBoard.params.stid)}&page=1`
      : `fid=${encodeURIComponent(subBoard.params.fid ?? "")}&page=1`;
    const data = await fetchJson<any>("https://ngabbs.com/app_api.php?__lib=subject&__act=list", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-user-agent": "Nga_Official",
        referer: "https://ngabbs.com/",
        ...(ngaCookie ? { cookie: ngaCookie.header } : {}),
      },
      body,
    });

    if (data?.code === 12 || String(data?.msg || "").includes("未登录")) {
      throw new Error("该分区需要登录，请在左侧「数据源运维 → Cookie 托管」配置 NGA Cookie");
    }
    if (data?.code !== 0) {
      throw new Error(String(data?.msg || `NGA 接口返回 code=${String(data?.code)}`));
    }

    const rawList: any[] = Array.isArray(data?.result?.data)
      ? data.result.data
      : Array.isArray(data?.result)
        ? data.result
        : [];
    const maxLastPost = rawList.reduce((acc, v) => Math.max(acc, Number(v?.lastpost ?? 0)), 0);
    const hidePinned = subBoard.params.hidePinned !== false;

    let mapped = rawList
      .map((v, idx) => {
        const title = stripHtml(String(v.subject || "")).trim();
        const repliesNum = Number(v.replies ?? 0);
        const typeBits = Number(v.type ?? 0);
        const lastpost = Number(v.lastpost ?? 0);
        const postdate = Number(v.postdate ?? 0);
        const isLockedZeroReply = (typeBits & 1024) !== 0 && repliesNum === 0;
        const isNoticePrefix = /^\[(?:置顶|版务公告|版务|版规|公告)\]/.test(title);
        const isStaleTopPin = idx < 6 && lastpost > 0 && maxLastPost - lastpost > 3 * 86400;
        const isPinned = isLockedZeroReply || isNoticePrefix || isStaleTopPin;

        const authorName = v.author ? String(v.author).trim() : "";
        const forumName = v.parent?.["2"] ? String(v.parent["2"]).trim() : "";
        const author = [forumName, authorName].filter(Boolean).join(" · ") || undefined;
        const descParts: string[] = [];
        if (forumName) descParts.push(`版块：${forumName}`);
        if (Number.isFinite(repliesNum) && repliesNum > 0) descParts.push(`回复数：${repliesNum}`);

        const tpcurl = v.tpcurl ? String(v.tpcurl) : `/read.php?tid=${v.tid}`;
        const url = /^https?:\/\//i.test(tpcurl) ? tpcurl : `https://bbs.nga.cn${tpcurl}`;
        return {
          id: String(v.tid || idx),
          title,
          desc: descParts.length ? descParts.join(" · ") : undefined,
          author,
          ...formatHotNum(repliesNum),
          timestamp: toIso(lastpost || postdate),
          url,
          _isPinned: isPinned,
          _replies: repliesNum,
          _lastpost: lastpost || postdate,
        };
      })
      .filter((x) => x.title);

    if (hidePinned) {
      const nonPinned = mapped.filter((x) => !x._isPinned);
      if (nonPinned.length > 0) mapped = nonPinned;
    }

    if (subBoard.params.sort !== "latest") {
      mapped.sort((a, b) => b._replies - a._replies || b._lastpost - a._lastpost);
    }

    return mapped.slice(0, 30).map(({ _isPinned, _replies, _lastpost, ...item }) => item);
  });
}

export interface NgaDirectoryForum {
  id: string;
  name: string;
  subtitle: string;
  category: string;
  group: string;
  params: RebangSubBoardParams;
  recommended?: boolean;
  requiresCookie?: boolean;
}

interface NgaDirectoryCache {
  forums: NgaDirectoryForum[];
  categories: { name: string; count: number }[];
  cachedAt: string;
  expiresAt: number;
  fromLive: boolean;
}

const NGA_DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000;
let ngaDirectoryCache: NgaDirectoryCache | null = null;

function buildPresetFallbackNgaDirectory(): NgaDirectoryCache {
  const ngaProvider = REBANG_PROVIDERS.find((p) => p.id === "nga");
  const forums: NgaDirectoryForum[] = (ngaProvider?.presets ?? []).map((p) => {
    const id = p.params.stid ? `nga:stid:${p.params.stid}` : `nga:fid:${p.params.fid}`;
    return {
      id,
      name: p.name.replace(/^NGA\s*[·・]\s*/, ""),
      subtitle: p.subtitle,
      category: "常用推荐",
      group: "精选分区",
      params: p.params,
      recommended: true,
      requiresCookie: p.requiresCookie,
    };
  });
  return {
    forums,
    categories: [{ name: "常用推荐", count: forums.length }],
    cachedAt: new Date().toISOString(),
    expiresAt: Date.now() + 5 * 60 * 1000,
    fromLive: false,
  };
}

async function fetchNgaFullDirectory(force = false): Promise<NgaDirectoryCache> {
  if (!force && ngaDirectoryCache && ngaDirectoryCache.expiresAt > Date.now()) {
    return ngaDirectoryCache;
  }

  const ngaProvider = REBANG_PROVIDERS.find((p) => p.id === "nga");
  const presetMap = new Map<string, RebangProviderPreset>();
  for (const p of ngaProvider?.presets ?? []) {
    const pid = p.params.stid ? `nga:stid:${p.params.stid}` : `nga:fid:${p.params.fid}`;
    presetMap.set(pid, p);
  }

  try {
    const ngaCookie = getCookieHeaderForSite("nga");
    const data = await fetchJson<{
      code?: number;
      result?: Array<{
        name?: string;
        groups?: Array<{
          name?: string;
          forums?: Array<{
            fid?: string | number;
            stid?: string | number;
            name?: string;
            info?: string;
          }>;
        }>;
      }>;
    }>("https://ngabbs.com/app_api.php?__lib=home&__act=category", {
      method: "POST",
      headers: {
        "x-user-agent": "Nga_Official",
        "content-type": "application/x-www-form-urlencoded",
        referer: "https://ngabbs.com/",
        ...(ngaCookie ? { cookie: ngaCookie.header } : {}),
      },
      body: "__output=14",
    });

    const categoriesRaw = Array.isArray(data?.result) ? data.result : [];
    if (categoriesRaw.length === 0) {
      throw new Error("NGA 论坛目录返回为空");
    }

    const seen = new Set<string>();
    const forums: NgaDirectoryForum[] = [];
    const catCountMap = new Map<string, number>();

    for (const cat of categoriesRaw) {
      const catName = String(cat?.name || "其他").trim() || "其他";
      for (const grp of cat?.groups ?? []) {
        const grpName = String(grp?.name || catName).trim() || catName;
        for (const f of grp?.forums ?? []) {
          const rawName = stripHtml(String(f?.name || "")).trim();
          if (!rawName) continue;
          const stidStr =
            f?.stid !== undefined && f?.stid !== null && String(f.stid).trim() !== "" && String(f.stid).trim() !== "0"
              ? String(f.stid).trim()
              : "";
          const fidStr =
            f?.fid !== undefined && f?.fid !== null && String(f.fid).trim() !== ""
              ? String(f.fid).trim()
              : "";
          if (!stidStr && !fidStr) continue;

          const id = stidStr ? `nga:stid:${stidStr}` : `nga:fid:${fidStr}`;
          if (seen.has(id)) continue;
          seen.add(id);

          const preset = presetMap.get(id);
          const info = stripHtml(String(f?.info || "")).trim();
          const params: RebangSubBoardParams = stidStr
            ? { stid: stidStr, sort: "hot", hidePinned: true }
            : { fid: fidStr, sort: "hot", hidePinned: true };

          forums.push({
            id,
            name: rawName,
            subtitle: info || (grpName !== catName ? grpName : catName),
            category: catName,
            group: grpName,
            params,
            recommended: Boolean(preset),
            requiresCookie: preset?.requiresCookie || (!stidStr && fidStr === "-7"),
          });
          catCountMap.set(catName, (catCountMap.get(catName) ?? 0) + 1);
        }
      }
    }

    // 补充官方目录中未直出但实测有效的精选合集（如股市技术分析 stid=47206901）
    for (const [pid, preset] of presetMap.entries()) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const catName = "网事杂谈";
      forums.unshift({
        id: pid,
        name: preset.name.replace(/^NGA\s*[·・]\s*/, ""),
        subtitle: preset.subtitle,
        category: catName,
        group: "精选合集",
        params: preset.params,
        recommended: true,
        requiresCookie: preset.requiresCookie,
      });
      catCountMap.set(catName, (catCountMap.get(catName) ?? 0) + 1);
    }

    const categories = Array.from(catCountMap.entries()).map(([name, count]) => ({ name, count }));
    ngaDirectoryCache = {
      forums,
      categories,
      cachedAt: new Date().toISOString(),
      expiresAt: Date.now() + NGA_DIRECTORY_TTL_MS,
      fromLive: true,
    };
    return ngaDirectoryCache;
  } catch {
    if (ngaDirectoryCache) return ngaDirectoryCache;
    return buildPresetFallbackNgaDirectory();
  }
}

function normalizeCustomTabs(input: unknown, customSet: Set<string>): RebangCustomTab[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: RebangCustomTab[] = [];
  const now = new Date().toISOString();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 24) : "";
    if (!id || !name || PROTECTED_TAB_SET.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      platforms: normalizePlatformIdList(obj.platforms, customSet),
      createdAt: typeof obj.createdAt === "string" ? obj.createdAt : now,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : now,
    });
  }
  return out;
}

function applyAllPlatformOrder(ids: string[], allPlatformOrder: string[]): string[] {
  if (!allPlatformOrder.length) return ids;
  const orderIndex = new Map(allPlatformOrder.map((id, idx) => [id, idx]));
  return [...ids].sort((a, b) => {
    const ia = orderIndex.get(a);
    const ib = orderIndex.get(b);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return 0;
  });
}

function sanitizeHeaders(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || v === undefined || v === null) continue;
    out[key] = String(v).trim();
  }
  return out;
}

function normalizeCustomSourceInput(
  raw: Record<string, unknown>,
  existing?: RebangCustomSource,
): RebangCustomSource {
  const now = new Date().toISOString();
  const apiUrl = String(raw.apiUrl ?? existing?.apiUrl ?? "").trim();
  if (!/^https?:\/\//i.test(apiUrl)) {
    throw new Error("API 地址必须以 http:// 或 https:// 开头");
  }
  const name = String(raw.name ?? existing?.name ?? "").trim();
  if (!name) {
    throw new Error("请填写平台名称");
  }

  let link = String(raw.link ?? existing?.link ?? "").trim();
  if (!link) {
    try {
      const u = new URL(apiUrl);
      link = u.origin;
    } catch {
      link = apiUrl;
    }
  }

  const rawCat = String(raw.category ?? existing?.category ?? "custom").trim();
  const category: RebangCustomCategory = VALID_CUSTOM_CATEGORIES.has(rawCat as RebangCustomCategory)
    ? (rawCat as RebangCustomCategory)
    : "custom";

  const method = String(raw.method ?? existing?.method ?? "GET").toUpperCase() === "POST" ? "POST" : "GET";
  const format = String(raw.format ?? existing?.format ?? "json").toLowerCase() === "rss" ? "rss" : "json";
  const colorRaw = String(raw.color ?? existing?.color ?? "#6366f1").trim();
  const color = /^#[0-9a-fA-F]{3,8}$/.test(colorRaw) ? colorRaw : "#6366f1";

  const id =
    existing?.id ||
    `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    id,
    name: name.slice(0, 48),
    subtitle: String(raw.subtitle ?? existing?.subtitle ?? (format === "rss" ? "自定义 RSS" : "自定义接口")).trim().slice(0, 60) || "自定义源",
    category,
    color,
    link,
    enabled: raw.enabled === undefined ? (existing?.enabled ?? true) : Boolean(raw.enabled),
    apiUrl,
    method,
    headers: raw.headers !== undefined ? sanitizeHeaders(raw.headers) : (existing?.headers ?? {}),
    body: raw.body !== undefined ? String(raw.body || "").trim() || undefined : existing?.body,
    format,
    itemsPath: String(raw.itemsPath ?? existing?.itemsPath ?? "").trim(),
    titleField: String(raw.titleField ?? existing?.titleField ?? "title,name,word,text").trim() || "title,name,word,text",
    urlField: String(raw.urlField ?? existing?.urlField ?? "url,link,mobileUrl,href").trim() || "url,link,mobileUrl,href",
    descField: String(raw.descField ?? existing?.descField ?? "desc,description,summary,excerpt").trim() || undefined,
    hotField: String(raw.hotField ?? existing?.hotField ?? "hot,hotValue,score,views,num").trim() || undefined,
    authorField: String(raw.authorField ?? existing?.authorField ?? "author,source,owner").trim() || undefined,
    coverField: String(raw.coverField ?? existing?.coverField ?? "pic,cover,image,img").trim() || undefined,
    timeField: String(raw.timeField ?? existing?.timeField ?? "timestamp,publishedAt,time,created_at").trim() || undefined,
    urlPrefix: String(raw.urlPrefix ?? existing?.urlPrefix ?? "").trim() || undefined,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

function resolveRebangConfigKey(c?: Context): string {
  if (!c) return REBANG_CONFIG_KEY;
  try {
    const id = resolveIdentity(c);
    if (id.user) {
      return `${REBANG_CONFIG_KEY}:u:${id.user.id}`;
    }
  } catch {
    // 静默降级至全局配置
  }
  return REBANG_CONFIG_KEY;
}

function isRebangAdmin(c: Context): boolean {
  try {
    return resolveIdentity(c).isAdmin;
  } catch {
    return false;
  }
}

/** 对非管理员访客脱敏自定义源配置，避免暴露私有接口地址、请求头或认证凭据 */
function sanitizeRebangConfigForViewer(cfg: RebangUserConfig, isAdmin: boolean): RebangUserConfig {
  if (isAdmin) return cfg;
  return {
    ...cfg,
    customSources: cfg.customSources.map((s) => ({
      ...s,
      apiUrl: "",
      headers: {},
      body: undefined,
    })),
  };
}

/** 读取全站自定义 API 源（仅管理员维护，永不落盘到普通用户的个人配置行中） */
function loadGlobalCustomSources(): RebangCustomSource[] {
  try {
    const row = dbGet<{ value: string }>("SELECT value FROM settings WHERE key = ?", REBANG_CONFIG_KEY);
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value) as Partial<RebangUserConfig>;
    return Array.isArray(parsed.customSources)
      ? parsed.customSources.filter((s): s is RebangCustomSource => Boolean(s && typeof s.id === "string" && typeof s.apiUrl === "string"))
      : [];
  } catch {
    return [];
  }
}

function loadRebangUserConfig(configKey: string = REBANG_CONFIG_KEY): RebangUserConfig {
  const isPersonal = configKey !== REBANG_CONFIG_KEY;
  const globalCustomSources = isPersonal ? loadGlobalCustomSources() : null;
  try {
    let row = dbGet<{ value: string }>("SELECT value FROM settings WHERE key = ?", configKey);
    if (!row?.value && isPersonal) {
      row = dbGet<{ value: string }>("SELECT value FROM settings WHERE key = ?", REBANG_CONFIG_KEY);
    }
    if (!row?.value) {
      return {
        tabOrder: [...DEFAULT_REBANG_TAB_ORDER],
        tabViewModes: {},
        favoritePlatforms: [],
        allPlatformOrder: [],
        customTabs: [],
        subBoards: [],
        customSources: globalCustomSources ?? [],
      };
    }
    const parsed = JSON.parse(row.value) as Partial<RebangUserConfig>;
    const customSources: RebangCustomSource[] = isPersonal
      ? (globalCustomSources ?? [])
      : Array.isArray(parsed.customSources)
        ? parsed.customSources.filter((s): s is RebangCustomSource => Boolean(s && typeof s.id === "string" && typeof s.apiUrl === "string"))
        : [];
    const subBoards = normalizeSubBoards(parsed.subBoards);
    const extraSet = new Set<string>([...customSources.map((s) => s.id), ...subBoards.map((s) => s.id)]);
    const favoritePlatforms = normalizePlatformIdList(parsed.favoritePlatforms, extraSet);
    const allPlatformOrder = normalizePlatformIdList(parsed.allPlatformOrder, extraSet);
    const customTabs = normalizeCustomTabs(parsed.customTabs, extraSet);
    return {
      tabOrder: normalizeTabOrder(parsed.tabOrder, customTabs),
      tabViewModes: normalizeTabViewModes(parsed.tabViewModes, customTabs),
      favoritePlatforms,
      allPlatformOrder,
      customTabs,
      subBoards,
      customSources,
    };
  } catch {
    return {
      tabOrder: [...DEFAULT_REBANG_TAB_ORDER],
      tabViewModes: {},
      favoritePlatforms: [],
      allPlatformOrder: [],
      customTabs: [],
      subBoards: [],
      customSources: globalCustomSources ?? [],
    };
  }
}

function saveRebangUserConfig(next: RebangUserConfig, configKey: string = REBANG_CONFIG_KEY): RebangUserConfig {
  const isPersonal = configKey !== REBANG_CONFIG_KEY;
  const effectiveCustomSources = isPersonal ? loadGlobalCustomSources() : next.customSources;
  const subBoards = normalizeSubBoards(next.subBoards);
  const extraSet = new Set<string>([...effectiveCustomSources.map((s) => s.id), ...subBoards.map((s) => s.id)]);
  const customTabs = normalizeCustomTabs(next.customTabs, extraSet);
  const base = {
    tabOrder: normalizeTabOrder(next.tabOrder, customTabs),
    tabViewModes: normalizeTabViewModes(next.tabViewModes, customTabs),
    favoritePlatforms: normalizePlatformIdList(next.favoritePlatforms, extraSet),
    allPlatformOrder: normalizePlatformIdList(next.allPlatformOrder, extraSet),
    customTabs,
    subBoards,
  };
  const persisted: RebangUserConfig = {
    ...base,
    // 个人配置行永远不保存管理员的自定义 API 源（防止凭据复制或普通用户注入）
    customSources: isPersonal ? [] : effectiveCustomSources,
  };
  const now = new Date().toISOString();
  dbRun(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    configKey,
    JSON.stringify(persisted),
    now,
  );
  return {
    ...base,
    customSources: effectiveCustomSources,
  };
}

function getByPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  const parts = path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .map((p) => p.trim())
    .filter(Boolean);
  let cur: any = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function pickField(obj: unknown, fieldSpec?: string): unknown {
  if (!fieldSpec) return undefined;
  const candidates = fieldSpec
    .split(/[,，|]/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const path of candidates) {
    const val = getByPath(obj, path);
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return val;
    }
  }
  return undefined;
}

function extractArrayFromJson(data: unknown, itemsPath: string): { list: any[]; detectedKeys: string[] } {
  const detectedKeys =
    data && typeof data === "object" && !Array.isArray(data)
      ? Object.keys(data as Record<string, unknown>).slice(0, 20)
      : [];

  if (itemsPath) {
    const target = getByPath(data, itemsPath);
    if (Array.isArray(target)) return { list: target, detectedKeys };
    throw new Error(`路径 "${itemsPath}" 未找到数组数据（顶层字段: ${detectedKeys.join(", ") || "非对象"}）`);
  }

  if (Array.isArray(data)) return { list: data, detectedKeys };
  const autoPaths = [
    "data",
    "data.list",
    "data.items",
    "data.realtime",
    "data.hotList",
    "items",
    "list",
    "results",
    "records",
    "result",
    "result.list",
  ];
  for (const p of autoPaths) {
    const v = getByPath(data, p);
    if (Array.isArray(v)) return { list: v, detectedKeys };
  }
  throw new Error(`未自动识别到数组字段，请手动填写「数据列表路径」（顶层字段: ${detectedKeys.join(", ") || "无"}）`);
}

function resolveItemUrl(rawUrl: unknown, source: RebangCustomSource): string {
  const str = String(rawUrl ?? "").trim();
  if (!str) return source.link || source.apiUrl;
  if (/^https?:\/\//i.test(str)) return str;
  if (str.startsWith("//")) return `https:${str}`;
  if (source.urlPrefix) {
    return `${source.urlPrefix}${str}`;
  }
  try {
    return new URL(str, source.link || source.apiUrl).toString();
  } catch {
    return source.link || source.apiUrl;
  }
}

async function fetchCustomSourceItems(
  source: RebangCustomSource,
): Promise<{ items: RebangItem[]; detectedKeys: string[] }> {
  const headers: Record<string, string> = { ...source.headers };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === "cookie")) {
    try {
      const site = detectCookieSiteFromHost(new URL(source.apiUrl).hostname);
      const hosted = site ? getCookieHeaderForSite(site) : null;
      if (hosted) headers.cookie = hosted.header;
    } catch {
      // ignore invalid URL
    }
  }
  if (source.method === "POST" && source.body && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }

  if (source.format === "rss") {
    const items = await fetchRssItems(source.apiUrl, source.link || source.apiUrl, 30, headers);
    return { items, detectedKeys: ["rss/atom"] };
  }

  const data = await fetchJson<unknown>(source.apiUrl, {
    method: source.method,
    headers,
    body: source.method === "POST" ? source.body : undefined,
  });

  const { list, detectedKeys } = extractArrayFromJson(data, source.itemsPath);
  const firstKeys =
    list[0] && typeof list[0] === "object" && !Array.isArray(list[0])
      ? Object.keys(list[0] as Record<string, unknown>).slice(0, 20)
      : [];

  const items: RebangItem[] = list
    .slice(0, 40)
    .map((entry, idx) => {
      const titleRaw = pickField(entry, source.titleField);
      const title = stripHtml(String(titleRaw ?? "")).trim();
      const urlVal = resolveItemUrl(pickField(entry, source.urlField), source);
      const descRaw = pickField(entry, source.descField);
      const hotRaw = pickField(entry, source.hotField);
      const authorRaw = pickField(entry, source.authorField);
      const coverRaw = pickField(entry, source.coverField);
      const timeRaw = pickField(entry, source.timeField);
      const idRaw = pickField(entry, "id,_id,uid,guid") ?? `${idx}`;
      return {
        id: String(idRaw),
        title,
        url: urlVal,
        desc: descRaw ? stripHtml(String(descRaw)).slice(0, 160) : undefined,
        author: authorRaw ? String(authorRaw).trim().slice(0, 60) : undefined,
        cover: coverRaw && /^https?:\/\//i.test(String(coverRaw).trim()) ? String(coverRaw).trim() : undefined,
        timestamp: toIso(timeRaw),
        ...formatHotNum(hotRaw),
      };
    })
    .filter((it) => Boolean(it.title));

  return { items, detectedKeys: firstKeys.length ? firstKeys : detectedKeys };
}

function customSourceToMeta(s: RebangCustomSource): RebangPlatformMeta {
  return {
    id: s.id,
    name: s.name,
    subtitle: s.subtitle,
    category: s.category,
    color: s.color,
    link: s.link,
    defaultEnabled: s.enabled,
    isCustom: true,
    enabled: s.enabled,
  };
}

async function fetchPlatform(
  id: string,
  forceRefresh = false,
  customMap?: Map<string, RebangCustomSource>,
  subBoardMap?: Map<string, RebangSubBoard>,
): Promise<RebangPlatformResult> {
  const builtInMeta = PLATFORM_MAP.get(id);
  const loadedCfg = !builtInMeta && (!customMap || !subBoardMap) ? loadRebangUserConfig() : null;
  const customSource = builtInMeta
    ? undefined
    : (customMap ?? new Map((loadedCfg?.customSources ?? []).map((s) => [s.id, s]))).get(id);
  const subBoard = builtInMeta || customSource
    ? undefined
    : (subBoardMap ?? new Map((loadedCfg?.subBoards ?? []).map((s) => [s.id, s]))).get(id);
  const meta: RebangPlatformMeta | undefined =
    builtInMeta ?? (customSource ? customSourceToMeta(customSource) : subBoard ? subBoardToMeta(subBoard) : undefined);

  if (!meta) {
    return {
      id,
      name: id,
      subtitle: "未知平台",
      category: "social",
      color: "#64748b",
      link: "#",
      items: [],
      updatedAt: new Date().toISOString(),
      fromCache: false,
      error: "不支持的平台 ID",
    };
  }

  const now = Date.now();
  const cacheKey = subBoard
    ? `${id}|${subBoard.params.sort ?? "hot"}|${subBoard.params.hidePinned !== false ? "1" : "0"}`
    : id;
  const cached = cache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return {
      ...meta,
      items: cached.items,
      updatedAt: cached.updatedAt,
      fromCache: true,
      error: cached.error,
    };
  }

  const fetcher: Fetcher | undefined = customSource
    ? async () => (await fetchCustomSourceItems(customSource)).items
    : subBoard
      ? async () => await fetchNgaSubBoardItems(subBoard)
      : FETCHERS[id];

  if (!fetcher) {
    return {
      ...meta,
      items: [],
      updatedAt: new Date().toISOString(),
      fromCache: false,
      error: "未实现该平台适配器",
    };
  }

  try {
    const items = await fetcher();
    const updatedAt = new Date().toISOString();
    cache.set(cacheKey, {
      items,
      updatedAt,
      expiresAt: now + CACHE_TTL_MS,
    });
    return {
      ...meta,
      items,
      updatedAt,
      fromCache: false,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (cached && cached.items.length > 0) {
      return {
        ...meta,
        items: cached.items,
        updatedAt: cached.updatedAt,
        fromCache: true,
        error: `刷新失败（已展示缓存）: ${message}`,
      };
    }
    const updatedAt = new Date().toISOString();
    cache.set(cacheKey, {
      items: [],
      updatedAt,
      expiresAt: now + 60_000,
      error: message,
    });
    return {
      ...meta,
      items: [],
      updatedAt,
      fromCache: false,
      error: message,
    };
  }
}

interface PreviewRelatedNews {
  title: string;
  abstract?: string;
  source?: string;
  time?: string;
  url: string;
  image?: string;
}

type PreviewBlock =
  | { type: "text"; text: string }
  | { type: "image"; url: string };

interface PreviewReply {
  pid?: string;
  lou?: number;
  author: string;
  isAuthor?: boolean;
  date?: string;
  content: string;
  blocks?: PreviewBlock[];
  images?: string[];
}

interface PreviewPayload {
  title?: string;
  summary?: string;
  content?: string;
  contentBlocks?: PreviewBlock[];
  image?: string;
  images?: string[];
  stats?: string[];
  repliesTitle?: string;
  replies?: PreviewReply[];
  page?: number;
  totalPage?: number;
  totalReplies?: number;
  relatedNews?: PreviewRelatedNews[];
  credentialUsed?: "hosted_cookie";
  expiresAt: number;
}

const previewCache = new Map<string, PreviewPayload>();

function isBlockedPreviewHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^fc|^fd|^fe80:|^::ffff:/i.test(h) ||
    /^(\d+|0x[0-9a-f]+)$/i.test(h)
  ) {
    return true;
  }
  return false;
}

function isSearchOrLoginWallUrl(u: URL): boolean {
  const host = u.hostname.toLowerCase();
  if (host === "s.weibo.com" || host === "weibo.com" || host === "m.weibo.cn") return true;
  if ((host === "www.baidu.com" || host === "m.baidu.com") && u.pathname.startsWith("/s")) return true;
  if (host.includes("douyin.com")) return true;
  if (host === "so.toutiao.com" || host === "www.toutiao.com") return true;
  return false;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : "";
    });
}

function stripHtmlKeepNewlines(html: string): string {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ");
  const decoded = decodeHtmlEntities(withBreaks);
  return decoded
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeNgaImageUrl(raw: string): string | null {
  let trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//")) trimmed = `https:${trimmed}`;
  let full = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith("./")
      ? `https://img.nga.cn/attachments/${trimmed.slice(2)}`
      : `https://img.nga.cn/attachments/${trimmed.replace(/^\/+/, "")}`;
  full = full.replace(/^http:\/\/(img\d*\.nga\.(?:cn|178\.com))/i, "https://$1");
  return /^https?:\/\//i.test(full) ? full : null;
}

function parseNgaBbcode(
  raw: string,
  attachs?: any[],
): { text: string; images: string[]; blocks: PreviewBlock[] } {
  const images: string[] = [];
  const imgSeen = new Set<string>();
  const pushImg = (u: string | null): string | null => {
    if (!u || images.length >= 50) return null;
    if (!imgSeen.has(u)) {
      imgSeen.add(u);
      images.push(u);
    }
    return u;
  };

  // 将 [img] 和 <img src="..."> 替换为占位符，以便按原文图文顺序拆分 blocks
  const imgTokens: string[] = [];
  let s = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\[img\]([\s\S]*?)\[\/img\]/gi, (_m, inner: string) => {
      const full = pushImg(normalizeNgaImageUrl(inner));
      if (!full) return "";
      const tokenIdx = imgTokens.length;
      imgTokens.push(full);
      return `\n__IMG_TOKEN_${tokenIdx}__\n`;
    })
    .replace(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, (_m, src: string) => {
      const full = pushImg(normalizeNgaImageUrl(src));
      if (!full) return "";
      const tokenIdx = imgTokens.length;
      imgTokens.push(full);
      return `\n__IMG_TOKEN_${tokenIdx}__\n`;
    })
    .replace(/\[collapse=([^\]]+)\]/gi, "\n【$1】\n")
    .replace(/\[collapse\]/gi, "\n")
    .replace(/\[\/collapse\]/gi, "\n")
    .replace(/\[quote\]([\s\S]*?)\[\/quote\]/gi, (_m, q: string) => {
      const cleanedQ = stripHtmlKeepNewlines(
        q.replace(/\[[^\]]+\]/g, ""),
      ).slice(0, 160);
      return cleanedQ ? `\n> ${cleanedQ.replace(/\n+/g, " ")}\n` : "";
    })
    .replace(/\[s:[^\]]+\]/gi, "")
    .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, (_m, href: string, label: string) => {
      const cleanHref = decodeHtmlEntities(href).trim();
      const cleanLabel = label.trim();
      return cleanLabel && cleanLabel !== cleanHref ? `${cleanLabel} (${cleanHref})` : cleanHref;
    })
    .replace(/\[url\]([\s\S]*?)\[\/url\]/gi, "$1")
    .replace(/\[\/?(?:b|i|u|del|color|size|font|align|code|list|\*|h|l|r|flash|pid|tid|uid|table|tr|td|dice|randomblock|headline|sup|sub)[^\]]*\]/gi, "");

  const blocks: PreviewBlock[] = [];
  const textParts: string[] = [];
  const segments = s.split(/__IMG_TOKEN_(\d+)__/g);
  for (let i = 0; i < segments.length; i++) {
    if (i % 2 === 1) {
      const idx = Number(segments[i]);
      const url = imgTokens[idx];
      if (url) blocks.push({ type: "image", url });
    } else {
      const cleaned = stripHtmlKeepNewlines(segments[i] ?? "");
      if (cleaned) {
        blocks.push({ type: "text", text: cleaned });
        textParts.push(cleaned);
      }
    }
  }

  // 补充未通过 [img] 显式插入正文但存在于附件列表 attachs 中的图片
  if (Array.isArray(attachs)) {
    for (const att of attachs) {
      const urlCandidate = att?.attachurl || att?.url;
      if (!urlCandidate) continue;
      const ext = String(urlCandidate).toLowerCase();
      if (att?.type && att.type !== "img" && !/\.(?:png|jpe?g|gif|webp|avif)(?:\?|$)/i.test(ext)) continue;
      const full = normalizeNgaImageUrl(String(urlCandidate));
      if (full && !imgSeen.has(full) && images.length < 50) {
        imgSeen.add(full);
        images.push(full);
        blocks.push({ type: "image", url: full });
      }
    }
  }

  return {
    text: textParts.join("\n\n").trim(),
    images,
    blocks,
  };
}

async function fetchNgaThreadPreview(
  tid: string,
  page = 1,
  cookieHeader?: string,
): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const safePage = Math.max(1, Math.min(50, Math.floor(page) || 1));
  const data = await fetchJson<any>("https://ngabbs.com/app_api.php?__lib=post&__act=list", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-user-agent": "Nga_Official",
      referer: "https://ngabbs.com/",
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
    body: `tid=${encodeURIComponent(tid)}&page=${safePage}`,
  });
  const posts: any[] = Array.isArray(data?.result) ? data.result : [];
  if (!posts.length) return null;

  const totalPage = Math.max(1, Number(data?.totalPage || 1));
  const totalReplies = typeof data?.vrows === "number" ? Math.max(0, data.vrows - 1) : undefined;
  const main = safePage === 1 ? posts[0] : null;
  const mainAuthorId = main?.author?.uid ?? main?.authorid ?? data?.tauthorid;
  const parsedMain = main
    ? parseNgaBbcode(String(main.content || ""), Array.isArray(main.attachs) ? main.attachs : undefined)
    : null;

  const replyPosts = safePage === 1 ? posts.slice(1) : posts;
  const replies: PreviewReply[] = replyPosts
    .map((p) => {
      const cleaned = parseNgaBbcode(String(p.content || ""), Array.isArray(p.attachs) ? p.attachs : undefined);
      const postUid = p.author?.uid ?? p.authorid;
      const authorName = String(p.author?.username || `UID:${postUid || ""}`);
      return {
        pid: p.pid ? String(p.pid) : undefined,
        lou: typeof p.lou === "number" ? p.lou : undefined,
        author: authorName,
        isAuthor: Boolean(mainAuthorId && postUid && String(postUid) === String(mainAuthorId)),
        date: p.postdate ? String(p.postdate) : undefined,
        content: cleaned.text.slice(0, 50_000),
        blocks: cleaned.blocks.length ? cleaned.blocks : undefined,
        images: cleaned.images.length ? cleaned.images : undefined,
      };
    })
    .filter((r) => r.content.length > 0 || (r.images && r.images.length > 0));

  return {
    title: main?.subject ? String(main.subject) : undefined,
    content: parsedMain?.text.slice(0, 50_000) || undefined,
    contentBlocks: parsedMain?.blocks.length ? parsedMain.blocks : undefined,
    image: parsedMain?.images[0],
    images: parsedMain?.images.length ? parsedMain.images : undefined,
    repliesTitle: "帖子楼层",
    replies,
    page: safePage,
    totalPage,
    totalReplies,
    credentialUsed: cookieHeader ? "hosted_cookie" : undefined,
  };
}

async function fetchWeiboTopicPreview(
  query: string,
  cookieHeader: string,
): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const cleanQuery = query.replace(/^#([^#]+)#$/, "$1").trim().slice(0, 60);
  if (!cleanQuery) return null;
  const containerId = `100103type=1&q=${cleanQuery}`;
  const raw = await fetchText(
    `https://m.weibo.cn/api/container/getIndex?containerid=${encodeURIComponent(containerId)}&page_type=searchall`,
    {
      headers: {
        cookie: cookieHeader,
        referer: "https://m.weibo.cn/",
        "x-requested-with": "XMLHttpRequest",
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    },
  );
  if (!raw.trim().startsWith("{")) return null;
  const data = JSON.parse(raw) as any;
  const cards: any[] = data?.data?.cards ?? [];
  const mblogs: any[] = [];
  for (const card of cards) {
    if (card?.mblog) mblogs.push(card.mblog);
    if (Array.isArray(card?.card_group)) {
      for (const sub of card.card_group) {
        if (sub?.mblog) mblogs.push(sub.mblog);
      }
    }
  }
  if (!mblogs.length) return null;

  const images: string[] = [];
  const replies: PreviewReply[] = [];
  for (const m of mblogs.slice(0, 6)) {
    const text = stripHtml(String(m.longText?.longTextContent || m.text || "")).trim();
    if (!text) continue;
    const pics: any[] = Array.isArray(m.pics) ? m.pics : [];
    const replyImgs: string[] = [];
    for (const pic of pics) {
      const u = pic?.large?.url || pic?.url;
      if (u && /^https?:\/\//i.test(String(u))) {
        const sUrl = String(u);
        if (!replyImgs.includes(sUrl) && replyImgs.length < 9) replyImgs.push(sUrl);
        if (images.length < 9 && !images.includes(sUrl)) images.push(sUrl);
      }
    }
    const metaParts: string[] = [];
    if (m.attitudes_count) metaParts.push(`赞 ${formatHotNum(m.attitudes_count).hot ?? m.attitudes_count}`);
    if (m.comments_count) metaParts.push(`评 ${formatHotNum(m.comments_count).hot ?? m.comments_count}`);
    if (m.reposts_count) metaParts.push(`转 ${formatHotNum(m.reposts_count).hot ?? m.reposts_count}`);
    replies.push({
      author: String(m.user?.screen_name || "微博用户"),
      date: [m.created_at ? String(m.created_at) : "", metaParts.join(" · ")].filter(Boolean).join(" · "),
      content: stripHtmlKeepNewlines(String(m.longText?.longTextContent || m.text || "")).slice(0, 4000),
      images: replyImgs.length ? replyImgs : undefined,
    });
  }
  if (!replies.length) return null;
  return {
    summary: replies[0]!.content,
    image: images[0],
    images,
    repliesTitle: "微博热门讨论",
    replies,
    credentialUsed: "hosted_cookie",
  };
}

async function fetchZhihuQuestionPreview(
  questionId: string,
  cookieHeader: string,
): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const raw = await fetchText(
    `https://www.zhihu.com/api/v4/questions/${encodeURIComponent(questionId)}/answers?limit=4&offset=0&sort_by=default&include=content,voteup_count,comment_count`,
    {
      headers: {
        cookie: cookieHeader,
        referer: `https://www.zhihu.com/question/${questionId}`,
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      },
    },
  );
  if (!raw.trim().startsWith("{")) return null;
  const data = JSON.parse(raw) as any;
  const list: any[] = data?.data ?? [];
  if (!list.length) return null;

  const replies: PreviewReply[] = list
    .map((ans, idx) => {
      const votes = Number(ans.voteup_count ?? 0);
      const comments = Number(ans.comment_count ?? 0);
      const meta = [
        votes > 0 ? `${formatHotNum(votes).hot ?? votes} 赞同` : "",
        comments > 0 ? `${comments} 评论` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        lou: idx + 1,
        author: String(ans.author?.name || "知乎用户"),
        date: meta || undefined,
        content: stripHtmlKeepNewlines(String(ans.content || ans.excerpt || "")).slice(0, 8000),
      };
    })
    .filter((r) => r.content.length > 0);
  if (!replies.length) return null;
  return {
    content: replies[0]!.content,
    repliesTitle: "知乎高赞回答",
    replies: replies.slice(1),
    credentialUsed: "hosted_cookie",
  };
}

async function fetchBilibiliPreview(bvid: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const data = await fetchJson<any>(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
    headers: { referer: "https://www.bilibili.com/" },
  });
  const v = data?.data;
  if (!v) return null;
  const stat = v.stat ?? {};
  const stats: string[] = [];
  if (stat.view) stats.push(`播放 ${formatHotNum(stat.view).hot ?? stat.view}`);
  if (stat.like) stats.push(`点赞 ${formatHotNum(stat.like).hot ?? stat.like}`);
  if (stat.coin) stats.push(`投币 ${formatHotNum(stat.coin).hot ?? stat.coin}`);
  if (stat.reply) stats.push(`评论 ${formatHotNum(stat.reply).hot ?? stat.reply}`);
  return {
    title: v.title ? String(v.title) : undefined,
    summary: v.dynamic ? String(v.dynamic).trim() : undefined,
    content: v.desc ? String(v.desc).trim().slice(0, 1500) : undefined,
    image: v.pic ? String(v.pic).replace(/^http:/, "https:") : undefined,
    stats,
  };
}

async function fetchV2exPreview(topicId: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const [topics, rawReplies] = await Promise.all([
    fetchJson<any[]>(`https://www.v2ex.com/api/topics/show.json?id=${encodeURIComponent(topicId)}`).catch(() => []),
    fetchJson<any[]>(`https://www.v2ex.com/api/replies/show.json?topic_id=${encodeURIComponent(topicId)}`).catch(() => []),
  ]);
  const t = topics?.[0];
  if (!t) return null;
  const replies: PreviewReply[] = (Array.isArray(rawReplies) ? rawReplies : [])
    .slice(0, 20)
    .map((r, i) => ({
      lou: i + 1,
      author: String(r.member?.username || "V2EX 用户"),
      date: toIso(r.created),
      content: stripHtmlKeepNewlines(String(r.content || "")).slice(0, 4000),
    }))
    .filter((r) => r.content.length > 0);
  return {
    title: t.title ? String(t.title) : undefined,
    content: stripHtmlKeepNewlines(String(t.content || "")).slice(0, 12_000) || undefined,
    stats: t.replies ? [`回复 ${t.replies}`] : undefined,
    replies,
  };
}

async function fetchGithubRepoPreview(owner: string, repo: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (config.githubToken) headers.authorization = `Bearer ${config.githubToken}`;
  const [data, rawReadme] = await Promise.all([
    fetchJson<any>(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
      headers,
    }),
    fetchText(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`, {
      headers: {
        ...headers,
        accept: "application/vnd.github.raw+json",
      },
    }).catch(() => ""),
  ]);
  if (!data?.full_name) return null;
  const stats: string[] = [];
  if (data.stargazers_count) stats.push(`★ ${formatHotNum(data.stargazers_count).hot ?? data.stargazers_count}`);
  if (data.forks_count) stats.push(`Fork ${formatHotNum(data.forks_count).hot ?? data.forks_count}`);
  if (data.language) stats.push(String(data.language));
  const topics = Array.isArray(data.topics) && data.topics.length ? `标签：${data.topics.slice(0, 8).join(" / ")}` : "";
  const headerParts = [data.description, topics, data.homepage ? `项目主页：${data.homepage}` : ""].filter(Boolean);

  const readmeCleaned = rawReadme
    ? rawReadme
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g, "")
        .replace(/<img\b[^>]*>/gi, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
        .replace(/\r\n?/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, 8000)
    : "";

  const contentParts = [...headerParts, readmeCleaned ? `--- README ---\n${readmeCleaned}` : ""].filter(Boolean);
  return {
    title: String(data.full_name),
    summary: data.description ? String(data.description) : undefined,
    content: contentParts.join("\n\n") || undefined,
    stats,
  };
}

async function fetchZhihuDailyPreview(storyId: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const data = await fetchJson<any>(`https://news-at.zhihu.com/api/4/news/${encodeURIComponent(storyId)}`, {
    headers: { referer: "https://daily.zhihu.com/" },
  });
  if (!data?.body && !data?.title) return null;
  const parsed = parseHtmlToPreviewBlocks(String(data.body || ""));
  const cover =
    data.image && /^https?:\/\//i.test(String(data.image))
      ? String(data.image).replace(/^http:/, "https:")
      : undefined;
  const mergedImages = [
    ...(cover ? [cover] : []),
    ...parsed.images.filter((u) => u !== cover),
  ];
  return {
    title: data.title ? String(data.title) : undefined,
    content: parsed.content,
    contentBlocks: parsed.contentBlocks.length ? parsed.contentBlocks : undefined,
    image: mergedImages[0],
    images: mergedImages.length ? mergedImages : undefined,
  };
}

async function fetchWallstreetcnLivePreview(liveId: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const data = await fetchJson<any>(
    `https://api-one-wscn.awtmt.com/apiv1/content/lives/${encodeURIComponent(liveId)}`,
    { headers: { referer: "https://wallstreetcn.com/" } },
  );
  const item = data?.data;
  if (!item) return null;
  const parsed = item.content ? parseHtmlToPreviewBlocks(String(item.content)) : null;
  const plain = item.content_text ? stripHtmlKeepNewlines(String(item.content_text)) : parsed?.content;
  const rawImgs: string[] = Array.isArray(item.images)
    ? item.images
        .map((x: any) => (typeof x === "string" ? x : x?.uri || x?.url))
        .filter((u: any): u is string => typeof u === "string" && /^https?:\/\//i.test(u))
    : [];
  const mergedImages = [...rawImgs, ...(parsed?.images ?? []).filter((u) => !rawImgs.includes(u))];
  if (!plain && !mergedImages.length) return null;
  return {
    title: item.title ? String(item.title) : undefined,
    content: plain || undefined,
    contentBlocks: parsed?.contentBlocks.length ? parsed.contentBlocks : undefined,
    image: mergedImages[0],
    images: mergedImages.length ? mergedImages : undefined,
  };
}

async function fetchHelloGithubPreview(itemId: string): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const data = await fetchJson<any>(
    `https://abroad.hellogithub.com/v1/repository/detail/${encodeURIComponent(itemId)}`,
  );
  const d = data?.data;
  if (!d) return null;
  const stats: string[] = [];
  if (d.stars_str || d.stars) stats.push(`★ ${d.stars_str || d.stars}`);
  if (d.forks) stats.push(`Fork ${d.forks}`);
  if (d.primary_lang) stats.push(String(d.primary_lang));
  if (d.license) stats.push(String(d.license));
  if (d.score_str) stats.push(`评分 ${d.score_str}`);

  const imgRaw = typeof d.image_path === "string" ? d.image_path.trim() : "";
  const imgUrl = imgRaw
    ? /^https?:\/\//i.test(imgRaw)
      ? imgRaw
      : `https://img.hellogithub.com/${imgRaw.replace(/^\/+/, "")}`
    : undefined;

  const blocks: PreviewBlock[] = [];
  const textParts: string[] = [];
  const addText = (t?: string) => {
    const clean = t ? stripHtmlKeepNewlines(t) : "";
    if (!clean) return;
    blocks.push({ type: "text", text: clean });
    textParts.push(clean);
  };
  addText(d.summary ? String(d.summary) : undefined);
  if (d.description && String(d.description).trim() !== String(d.summary || "").trim()) {
    addText(`项目简介：${String(d.description).trim()}`);
  }
  if (imgUrl) blocks.push({ type: "image", url: imgUrl });
  if (d.code) addText(`示例片段：\n${String(d.code).trim().slice(0, 1500)}`);
  const linkLines = [
    d.url ? `GitHub 仓库：${d.url}` : "",
    d.homepage ? `项目主页：${d.homepage}` : "",
    d.document ? `文档地址：${d.document}` : "",
  ].filter(Boolean);
  if (linkLines.length) addText(linkLines.join("\n"));

  return {
    title: d.full_name ? `${d.full_name}${d.title ? ` — ${d.title}` : ""}` : d.title ? String(d.title) : undefined,
    summary: d.summary ? String(d.summary) : undefined,
    content: textParts.join("\n\n") || undefined,
    contentBlocks: blocks.length ? blocks : undefined,
    image: imgUrl,
    images: imgUrl ? [imgUrl] : undefined,
    stats: stats.length ? stats : undefined,
  };
}

async function fetchTopicRelatedNews(query: string): Promise<PreviewRelatedNews[]> {
  const cleanQuery = query.replace(/^#([^#]+)#$/, "$1").trim().slice(0, 60);
  if (!cleanQuery) return [];
  const results: PreviewRelatedNews[] = [];

  try {
    const data = await fetchJson<any>(
      `https://i.news.qq.com/gw/pc_search/result?query=${encodeURIComponent(cleanQuery)}&page=0&is_pc=1&hippy_custom_version=25&search_type=all&search_count_limit=10&appver=15.5_qqnews_7.1.80`,
      {
        headers: {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          referer: "https://news.qq.com/",
        },
      },
    );
    const articles: any[] = (data?.secList ?? []).flatMap((s: any) => s?.newsList ?? []);
    const seen = new Set<string>();
    for (const a of articles) {
      const title = stripHtml(String(a.title || "")).trim();
      const url = String(a.url || a.surl || "").trim();
      if (!title || !url || seen.has(title)) continue;
      seen.add(title);
      const rawImg = a.thumbnails?.[0] || a.picList?.[0] || a.img;
      results.push({
        title,
        abstract: a.abstract ? stripHtml(String(a.abstract)).trim().slice(0, 220) : undefined,
        source: a.source ? String(a.source).trim() : undefined,
        time: a.time ? String(a.time).trim() : undefined,
        url,
        image: rawImg && /^https?:\/\//i.test(String(rawImg)) ? String(rawImg) : undefined,
      });
      if (results.length >= 5) break;
    }
  } catch {
    // ignore and try fallback
  }

  if (results.length === 0) {
    try {
      const items = await fetchRssItems(
        `https://news.google.com/rss/search?q=${encodeURIComponent(cleanQuery)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`,
        "https://news.google.com/",
        5,
      );
      for (const it of items) {
        results.push({
          title: it.title,
          abstract: it.desc,
          source: it.author,
          time: it.timestamp,
          url: it.url,
        });
      }
    } catch {
      // ignore
    }
  }

  return results;
}

function extractMetaContent(html: string, names: string[]): string | undefined {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const r1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      "i",
    );
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      "i",
    );
    const m = html.match(r1) ?? html.match(r2);
    if (m?.[1]) {
      const cleaned = stripHtml(m[1]).trim();
      if (cleaned) return cleaned;
    }
  }
  return undefined;
}

function extractImgSrcFromTag(tag: string): string | null {
  const pick = (attr: string): string | null => {
    const m = tag.match(new RegExp(`(?:^|\\s)${attr}=["']([^"']+)["']`, "i"));
    if (!m?.[1]) return null;
    let u = decodeHtmlEntities(m[1]).trim();
    if (!u || u.startsWith("data:")) return null;
    if (u.startsWith("//")) u = `https:${u}`;
    if (!/^https?:\/\//i.test(u)) return null;
    if (/avatar|icon|logo|emoji|spacer|1x1|haowen_loading|placeholder/i.test(u)) return null;
    return u;
  };
  return pick("data-original") ?? pick("data-src") ?? pick("src");
}

function parseHtmlToPreviewBlocks(
  html: string,
  maxChars = 25_000,
): { content?: string; contentBlocks: PreviewBlock[]; images: string[] } {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(?:nav|header|footer|aside)[\s\S]*?<\/(?:nav|header|footer|aside)>/gi, " ");

  const articleMatch = withoutNoise.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const scope = articleMatch && articleMatch[1] && articleMatch[1].length > 200 ? articleMatch[1] : withoutNoise;

  const blocks: PreviewBlock[] = [];
  const textParts: string[] = [];
  const images: string[] = [];
  const seenText = new Set<string>();
  const seenImg = new Set<string>();
  let totalChars = 0;

  const pushImage = (u: string | null) => {
    if (!u || seenImg.has(u) || images.length >= 24) return;
    seenImg.add(u);
    images.push(u);
    blocks.push({ type: "image", url: u });
  };

  // 按文档顺序遍历段落、标题、引用、列表项与独立图片，保留图文穿插结构
  const tokenRe = /<(h[1-4]|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>|<img\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(scope)) !== null) {
    if (totalChars >= maxChars) break;
    const whole = m[0];
    if (/^<img\b/i.test(whole)) {
      pushImage(extractImgSrcFromTag(whole));
      continue;
    }
    const tag = (m[1] || "").toLowerCase();
    const inner = m[2] || "";

    // 提取段落内部的图片
    const innerImgs: string[] = [];
    const innerImgRe = /<img\b[^>]*>/gi;
    let im: RegExpExecArray | null;
    while ((im = innerImgRe.exec(inner)) !== null) {
      const u = extractImgSrcFromTag(im[0]);
      if (u) innerImgs.push(u);
    }

    const cleaned = stripHtmlKeepNewlines(inner).trim();
    const minLen = tag.startsWith("h") ? 2 : 8;
    if (
      cleaned.length >= minLen &&
      !/copyright|备案|京ICP|免责声明|登录后查看|Sina Visitor|下载APP|打开客户端/i.test(cleaned) &&
      !seenText.has(cleaned)
    ) {
      seenText.add(cleaned);
      const formatted = tag.startsWith("h") ? `【${cleaned}】` : tag === "li" ? `• ${cleaned}` : cleaned;
      blocks.push({ type: "text", text: formatted });
      textParts.push(formatted);
      totalChars += formatted.length;
    }

    for (const u of innerImgs) {
      pushImage(u);
    }
  }

  return {
    content: textParts.length ? textParts.join("\n\n").slice(0, maxChars) : undefined,
    contentBlocks: blocks,
    images,
  };
}

async function fetchWallstreetcnArticlePreview(
  articleId: string,
): Promise<Omit<PreviewPayload, "expiresAt"> | null> {
  const data = await fetchJson<any>(
    `https://api-one-wscn.awtmt.com/apiv1/content/articles/${encodeURIComponent(articleId)}?extract=0`,
    { headers: { referer: "https://wallstreetcn.com/" } },
  );
  const art = data?.data;
  if (!art) return null;
  const parsed = parseHtmlToPreviewBlocks(String(art.content || ""));
  const cover = art.image?.uri && /^https?:\/\//i.test(String(art.image.uri)) ? String(art.image.uri) : undefined;
  const mergedImages = [
    ...(cover ? [cover] : []),
    ...parsed.images.filter((u) => u !== cover),
  ];
  return {
    title: art.title ? String(art.title) : undefined,
    summary: art.content_short ? stripHtmlKeepNewlines(String(art.content_short)) : undefined,
    content: parsed.content,
    contentBlocks: parsed.contentBlocks.length ? parsed.contentBlocks : undefined,
    image: mergedImages[0],
    images: mergedImages.length ? mergedImages : undefined,
  };
}

export function registerRebangRoutes(app: Hono): void {
  app.get("/api/rebang/preview", async (c) => {
    const rawUrl = (c.req.query("url") || "").trim();
    const rawTitle = (c.req.query("title") || "").trim();
    const pageNum = Math.max(1, Math.min(50, Number(c.req.query("page") || "1") || 1));
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return c.json({ ok: false, error: "无效链接" }, 400);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return c.json({ ok: false, error: "仅支持 HTTP(S) 链接" }, 400);
    }
    if (isBlockedPreviewHost(parsedUrl.hostname)) {
      return c.json({ ok: false, error: "不允许预览内网地址" }, 403);
    }

    const isAdmin = isRebangAdmin(c);
    const host = parsedUrl.hostname.toLowerCase();
    const cookieSite = detectCookieSiteFromHost(host);
    const hostedCookie = isAdmin && cookieSite ? getCookieHeaderForSite(cookieSite) : null;
    const cookieStamp = hostedCookie ? `${cookieSite}:${hostedCookie.updatedAt}` : "anon";

    const cacheKey = `${rawUrl}::${rawTitle}::p${pageNum}::${cookieStamp}`;
    const now = Date.now();
    const cached = previewCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ ok: true, ...cached, fromCache: true });
    }

    try {
      let result: Omit<PreviewPayload, "expiresAt"> | null = null;

      // 1) 平台专用原生详情适配器（自动静默复用左侧 Cookie 托管凭证，失败无感降级）
      const ngaTid =
        (host.includes("nga.cn") || host.includes("ngabbs.com") || host.includes("nga.178.com"))
          ? parsedUrl.searchParams.get("tid")
          : null;
      const zhihuQid = host.includes("zhihu.com")
        ? parsedUrl.pathname.match(/\/question\/(\d+)/)?.[1]
        : null;
      const biliBv =
        host.includes("bilibili.com") || host === "b23.tv"
          ? parsedUrl.pathname.match(/(BV[0-9A-Za-z]+)/)?.[1]
          : null;
      const v2exTid = host.includes("v2ex.com")
        ? parsedUrl.pathname.match(/\/t\/(\d+)/)?.[1]
        : null;
      const wscnArticleId = host.includes("wallstreetcn.com")
        ? parsedUrl.pathname.match(/\/articles\/(\d+)/)?.[1]
        : null;
      const wscnLiveId = host.includes("wallstreetcn.com")
        ? parsedUrl.pathname.match(/\/livenews\/(\d+)/)?.[1]
        : null;
      const zhihuDailyId = host === "daily.zhihu.com"
        ? parsedUrl.pathname.match(/\/story\/(\d+)/)?.[1]
        : null;
      const helloGhId = host.includes("hellogithub.com")
        ? parsedUrl.pathname.match(/\/repository\/([0-9a-zA-Z_-]+)/)?.[1]
        : null;
      const ghRepo = host === "github.com"
        ? parsedUrl.pathname.match(/^\/([^/]+)\/([^/]+)\/?$/)
        : null;

      if (ngaTid) {
        result = await fetchNgaThreadPreview(ngaTid, pageNum, hostedCookie?.header).catch(() => null);
        if (!result && hostedCookie) {
          // 托管 Cookie 失效时静默降级至免登录公开拉取
          result = await fetchNgaThreadPreview(ngaTid, pageNum).catch(() => null);
        }
      } else if (cookieSite === "weibo" && hostedCookie && rawTitle) {
        result = await fetchWeiboTopicPreview(rawTitle, hostedCookie.header).catch(() => null);
      } else if (zhihuDailyId) {
        result = await fetchZhihuDailyPreview(zhihuDailyId).catch(() => null);
      } else if (zhihuQid && hostedCookie) {
        result = await fetchZhihuQuestionPreview(zhihuQid, hostedCookie.header).catch(() => null);
      } else if (biliBv) {
        result = await fetchBilibiliPreview(biliBv).catch(() => null);
      } else if (v2exTid) {
        result = await fetchV2exPreview(v2exTid).catch(() => null);
      } else if (wscnArticleId) {
        result = await fetchWallstreetcnArticlePreview(wscnArticleId).catch(() => null);
      } else if (wscnLiveId) {
        result = await fetchWallstreetcnLivePreview(wscnLiveId).catch(() => null);
      } else if (helloGhId) {
        result = await fetchHelloGithubPreview(helloGhId).catch(() => null);
      } else if (ghRepo?.[1] && ghRepo?.[2] && !["trending", "topics", "explore", "search"].includes(ghRepo[1])) {
        result = await fetchGithubRepoPreview(ghRepo[1], ghRepo[2]).catch(() => null);
      }

      // 2) 直接网页正文提取（跳过纯热词搜索页/强登录墙站点，不伪造自引用 Referer 以避免触发 SMZDM 等站点 WAF）
      if (!result && pageNum === 1 && (!isSearchOrLoginWallUrl(parsedUrl) || Boolean(hostedCookie))) {
        try {
          const fetchArticleHtml = async (withReferer: boolean) =>
            httpClient.raw(rawUrl, {
              timeoutMs: 9000,
              headers: {
                accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
                ...(withReferer ? { referer: parsedUrl.origin + "/" } : {}),
                ...(hostedCookie ? { cookie: hostedCookie.header } : {}),
              },
            });

          let res = await fetchArticleHtml(false);
          if (res.status >= 400 || res.body.length < 1500) {
            const retry = await fetchArticleHtml(true).catch(() => null);
            if (retry && retry.status >= 200 && retry.status < 400 && retry.body.length > res.body.length) {
              res = retry;
            }
          }

          if (res.status >= 200 && res.status < 400) {
            const html = res.body.slice(0, 450_000);
            if (!/Sina Visitor System|安全验证|请先登录/i.test(html.slice(0, 2000))) {
              const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
              const title =
                extractMetaContent(html, ["og:title", "twitter:title"]) ??
                (titleMatch?.[1] ? stripHtml(titleMatch[1]).trim() : undefined);
              const summary = extractMetaContent(html, ["og:description", "description", "twitter:description"]);
              const rawImg = extractMetaContent(html, ["og:image", "twitter:image"]);
              const metaImage = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : undefined;
              const extracted = parseHtmlToPreviewBlocks(html);
              const mergedImages = [
                ...(metaImage ? [metaImage] : []),
                ...extracted.images.filter((u) => u !== metaImage),
              ];
              if (summary || extracted.content) {
                result = {
                  title,
                  summary,
                  content: extracted.content,
                  contentBlocks: extracted.contentBlocks.length ? extracted.contentBlocks : undefined,
                  image: mergedImages[0],
                  images: mergedImages.length ? mergedImages : undefined,
                  credentialUsed: hostedCookie ? "hosted_cookie" : undefined,
                };
              }
            }
          }
        } catch {
          // 静默降级至全网热点报道
        }
      }

      // 3) 热搜词条 / 反爬或 Cookie 失效：无感降级自动聚合全网最新相关报道与摘要
      if (rawTitle && (!result || (!result.content && !result.summary && !(result.replies?.length)))) {
        const relatedNews = await fetchTopicRelatedNews(rawTitle);
        if (relatedNews.length > 0) {
          const bestWithAbstract = relatedNews.find((n) => n.abstract);
          const bestWithImage = relatedNews.find((n) => n.image);
          result = {
            ...(result ?? {}),
            summary: result?.summary || bestWithAbstract?.abstract,
            image: result?.image || bestWithImage?.image,
            relatedNews,
          };
        }
      }

      const payload: PreviewPayload = {
        ...(result ?? {}),
        expiresAt: now + 10 * 60_000,
      };
      previewCache.set(cacheKey, payload);
      return c.json({ ok: true, ...payload, fromCache: false });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/rebang/config", (c) => {
    return c.json(sanitizeRebangConfigForViewer(loadRebangUserConfig(resolveRebangConfigKey(c)), isRebangAdmin(c)));
  });

  const clearPlatformCache = (platformId: string) => {
    cache.delete(platformId);
    const prefix = `${platformId}|`;
    for (const k of cache.keys()) {
      if (k.startsWith(prefix)) cache.delete(k);
    }
  };

  app.put("/api/rebang/config", async (c) => {
    const configKey = resolveRebangConfigKey(c);
    const body = (await c.req.json().catch(() => ({}))) as Partial<RebangUserConfig>;
    const current = loadRebangUserConfig(configKey);
    const extraSet = new Set<string>([
      ...current.customSources.map((s) => s.id),
      ...current.subBoards.map((s) => s.id),
    ]);
    const favoritePlatforms = Array.isArray(body.favoritePlatforms)
      ? normalizePlatformIdList(body.favoritePlatforms, extraSet)
      : current.favoritePlatforms;
    const allPlatformOrder = Array.isArray(body.allPlatformOrder)
      ? normalizePlatformIdList(body.allPlatformOrder, extraSet)
      : current.allPlatformOrder;
    const updated = saveRebangUserConfig(
      {
        tabOrder: body.tabOrder ? normalizeTabOrder(body.tabOrder, current.customTabs) : current.tabOrder,
        tabViewModes:
          body.tabViewModes !== undefined
            ? normalizeTabViewModes({ ...current.tabViewModes, ...body.tabViewModes }, current.customTabs)
            : current.tabViewModes,
        favoritePlatforms,
        allPlatformOrder,
        customTabs: current.customTabs,
        subBoards: current.subBoards,
        customSources: current.customSources,
      },
      configKey,
    );
    return c.json(sanitizeRebangConfigForViewer(updated, isRebangAdmin(c)));
  });

  app.get("/api/rebang/providers", (c) => {
    return c.json({ providers: REBANG_PROVIDERS });
  });

  app.get("/api/rebang/providers/nga/directory", async (c) => {
    const force = c.req.query("refresh") === "1" && isRebangAdmin(c);
    const dir = await fetchNgaFullDirectory(force);
    return c.json({
      ok: true,
      total: dir.forums.length,
      categories: dir.categories,
      forums: dir.forums,
      cachedAt: dir.cachedAt,
      fromLive: dir.fromLive,
    });
  });

  app.post("/api/rebang/sub-boards/test", async (c) => {
    const id = resolveIdentity(c);
    if (id.user && !isRebangAdmin(c)) {
      const limited = limitUserAction(c, id.user.id, "rebang-subboard-test", 10, 60_000);
      if (limited) return limited;
    }
    const t0 = Date.now();
    try {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const draft = normalizeSubBoardInput(body);
      const items = await fetchNgaSubBoardItems(draft);
      return c.json({
        ok: true,
        id: draft.id,
        params: draft.params,
        count: items.length,
        sample: items.slice(0, 6),
        durationMs: Date.now() - t0,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({
        ok: false,
        count: 0,
        sample: [],
        requiresLogin: msg.includes("需要登录"),
        durationMs: Date.now() - t0,
        error: msg,
      });
    }
  });

  app.post("/api/rebang/sub-boards", async (c) => {
    try {
      const configKey = resolveRebangConfigKey(c);
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const subBoard = normalizeSubBoardInput(body);
      const current = loadRebangUserConfig(configKey);
      const existsIdx = current.subBoards.findIndex((s) => s.id === subBoard.id);
      const subBoards =
        existsIdx >= 0
          ? current.subBoards.map((s, idx) => (idx === existsIdx ? { ...subBoard, createdAt: s.createdAt } : s))
          : [...current.subBoards, subBoard];

      // 自动加入目标 Tab（默认加入「我的」；如果传了自定义 Tab ID，则加入该 Tab）
      const targetTabId = typeof body.targetTabId === "string" ? body.targetTabId.trim() : "mine";
      let favoritePlatforms = current.favoritePlatforms;
      let customTabs = current.customTabs;
      if (targetTabId === "mine" || !targetTabId) {
        if (!favoritePlatforms.includes(subBoard.id)) {
          favoritePlatforms = [...favoritePlatforms, subBoard.id];
        }
      } else if (targetTabId !== "all") {
        customTabs = customTabs.map((t) =>
          t.id === targetTabId && !t.platforms.includes(subBoard.id)
            ? { ...t, platforms: [...t.platforms, subBoard.id], updatedAt: new Date().toISOString() }
            : t,
        );
      }

      const saved = saveRebangUserConfig(
        {
          ...current,
          subBoards,
          favoritePlatforms,
          customTabs,
        },
        configKey,
      );
      clearPlatformCache(subBoard.id);
      return c.json({ subBoard, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) }, existsIdx >= 0 ? 200 : 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put("/api/rebang/sub-boards/:id", async (c) => {
    try {
      const configKey = resolveRebangConfigKey(c);
      const id = decodeURIComponent(c.req.param("id"));
      const current = loadRebangUserConfig(configKey);
      const existing = current.subBoards.find((s) => s.id === id);
      if (!existing) {
        return c.json({ error: `未找到分区: ${id}` }, 404);
      }
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const updatedBoard = normalizeSubBoardInput(body, existing);
      const subBoards = current.subBoards.map((s) => (s.id === id ? updatedBoard : s));
      const saved = saveRebangUserConfig({ ...current, subBoards }, configKey);
      clearPlatformCache(id);
      return c.json({ subBoard: updatedBoard, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/rebang/sub-boards/:id", (c) => {
    const configKey = resolveRebangConfigKey(c);
    const id = decodeURIComponent(c.req.param("id"));
    const current = loadRebangUserConfig(configKey);
    if (!current.subBoards.some((s) => s.id === id)) {
      return c.json({ error: `未找到分区: ${id}` }, 404);
    }
    const saved = saveRebangUserConfig(
      {
        ...current,
        subBoards: current.subBoards.filter((s) => s.id !== id),
        favoritePlatforms: current.favoritePlatforms.filter((pid) => pid !== id),
        allPlatformOrder: current.allPlatformOrder.filter((pid) => pid !== id),
        customTabs: current.customTabs.map((t) => ({
          ...t,
          platforms: t.platforms.filter((pid) => pid !== id),
        })),
      },
      configKey,
    );
    clearPlatformCache(id);
    return c.json({ ok: true, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) });
  });

  app.post("/api/rebang/tabs", async (c) => {
    try {
      const configKey = resolveRebangConfigKey(c);
      const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; platforms?: unknown };
      const name = String(body.name ?? "").trim().slice(0, 24);
      if (!name) return c.json({ error: "请填写标签页名称" }, 400);
      if (name === "我的" || name === "全部平台") {
        return c.json({ error: "不能与默认标签页「我的」「全部平台」重名" }, 400);
      }
      const current = loadRebangUserConfig(configKey);
      if (current.customTabs.some((t) => t.name === name)) {
        return c.json({ error: `已存在同名标签页「${name}」` }, 400);
      }
      const extraSet = new Set<string>([
        ...current.customSources.map((s) => s.id),
        ...current.subBoards.map((s) => s.id),
      ]);
      const now = new Date().toISOString();
      const tab: RebangCustomTab = {
        id: `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        platforms: normalizePlatformIdList(body.platforms, extraSet),
        createdAt: now,
        updatedAt: now,
      };
      const customTabs = [...current.customTabs, tab];
      const saved = saveRebangUserConfig(
        {
          ...current,
          customTabs,
          tabOrder: [...current.tabOrder, tab.id],
        },
        configKey,
      );
      return c.json({ tab, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put("/api/rebang/tabs/:id", async (c) => {
    try {
      const configKey = resolveRebangConfigKey(c);
      const id = c.req.param("id");
      if (PROTECTED_TAB_SET.has(id)) {
        return c.json({ error: "默认标签页「我的」「全部平台」受保护，不可重命名或删除" }, 400);
      }
      const current = loadRebangUserConfig(configKey);
      const existing = current.customTabs.find((t) => t.id === id);
      if (!existing) {
        return c.json({ error: `未找到自定义标签页: ${id}` }, 404);
      }
      const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; platforms?: unknown };
      let nextName = existing.name;
      if (body.name !== undefined) {
        nextName = String(body.name ?? "").trim().slice(0, 24);
        if (!nextName) return c.json({ error: "标签页名称不能为空" }, 400);
        if (nextName === "我的" || nextName === "全部平台") {
          return c.json({ error: "不能与默认标签页「我的」「全部平台」重名" }, 400);
        }
        if (current.customTabs.some((t) => t.id !== id && t.name === nextName)) {
          return c.json({ error: `已存在同名标签页「${nextName}」` }, 400);
        }
      }
      const extraSet = new Set<string>([
        ...current.customSources.map((s) => s.id),
        ...current.subBoards.map((s) => s.id),
      ]);
      const nextPlatforms = Array.isArray(body.platforms)
        ? normalizePlatformIdList(body.platforms, extraSet)
        : existing.platforms;
      const updatedTab: RebangCustomTab = {
        ...existing,
        name: nextName,
        platforms: nextPlatforms,
        updatedAt: new Date().toISOString(),
      };
      const customTabs = current.customTabs.map((t) => (t.id === id ? updatedTab : t));
      const saved = saveRebangUserConfig(
        {
          ...current,
          customTabs,
        },
        configKey,
      );
      return c.json({ tab: updatedTab, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/rebang/tabs/:id", (c) => {
    const configKey = resolveRebangConfigKey(c);
    const id = c.req.param("id");
    if (PROTECTED_TAB_SET.has(id)) {
      return c.json({ error: "默认标签页「我的」「全部平台」受保护，不可删除" }, 400);
    }
    const current = loadRebangUserConfig(configKey);
    if (!current.customTabs.some((t) => t.id === id)) {
      return c.json({ error: `未找到自定义标签页: ${id}` }, 404);
    }
    const customTabs = current.customTabs.filter((t) => t.id !== id);
    const saved = saveRebangUserConfig(
      {
        ...current,
        customTabs,
        tabOrder: current.tabOrder.filter((tid) => tid !== id),
      },
      configKey,
    );
    return c.json({ ok: true, config: sanitizeRebangConfigForViewer(saved, isRebangAdmin(c)) });
  });

  app.post("/api/rebang/custom-sources/test", async (c) => {
    const t0 = Date.now();
    try {
      const body = (await c.req.json()) as Record<string, unknown>;
      const draft = normalizeCustomSourceInput(body);
      const { items, detectedKeys } = await fetchCustomSourceItems(draft);
      return c.json({
        ok: true,
        count: items.length,
        sample: items.slice(0, 6),
        detectedKeys,
        durationMs: Date.now() - t0,
      });
    } catch (err) {
      return c.json(
        {
          ok: false,
          count: 0,
          sample: [],
          detectedKeys: [],
          durationMs: Date.now() - t0,
          error: err instanceof Error ? err.message : String(err),
        },
        200,
      );
    }
  });

  app.post("/api/rebang/custom-sources", async (c) => {
    try {
      const body = (await c.req.json()) as Record<string, unknown>;
      const source = normalizeCustomSourceInput(body);
      // 自定义 API 源始终属于全站配置（仅管理员可维护）
      const globalCurrent = loadRebangUserConfig(REBANG_CONFIG_KEY);
      const customSources = [...globalCurrent.customSources, source];
      const favoritePlatforms = globalCurrent.favoritePlatforms.includes(source.id)
        ? globalCurrent.favoritePlatforms
        : [...globalCurrent.favoritePlatforms, source.id];
      saveRebangUserConfig(
        {
          ...globalCurrent,
          customSources,
          favoritePlatforms,
        },
        REBANG_CONFIG_KEY,
      );
      clearPlatformCache(source.id);
      const viewerConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
      return c.json({ source, config: sanitizeRebangConfigForViewer(viewerConfig, isRebangAdmin(c)) }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put("/api/rebang/custom-sources/:id", async (c) => {
    try {
      const id = c.req.param("id");
      const globalCurrent = loadRebangUserConfig(REBANG_CONFIG_KEY);
      const existing = globalCurrent.customSources.find((s) => s.id === id);
      if (!existing) {
        return c.json({ error: `未找到自定义数据源: ${id}` }, 404);
      }
      const body = (await c.req.json()) as Record<string, unknown>;
      const updatedSource = normalizeCustomSourceInput(body, existing);
      const customSources = globalCurrent.customSources.map((s) => (s.id === id ? updatedSource : s));
      saveRebangUserConfig(
        {
          ...globalCurrent,
          customSources,
        },
        REBANG_CONFIG_KEY,
      );
      clearPlatformCache(id);
      const viewerConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
      return c.json({ source: updatedSource, config: sanitizeRebangConfigForViewer(viewerConfig, isRebangAdmin(c)) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/rebang/custom-sources/:id", (c) => {
    const id = c.req.param("id");
    const globalCurrent = loadRebangUserConfig(REBANG_CONFIG_KEY);
    const exists = globalCurrent.customSources.some((s) => s.id === id);
    if (!exists) {
      return c.json({ error: `未找到自定义数据源: ${id}` }, 404);
    }
    saveRebangUserConfig(
      {
        ...globalCurrent,
        customSources: globalCurrent.customSources.filter((s) => s.id !== id),
        favoritePlatforms: globalCurrent.favoritePlatforms.filter((pid) => pid !== id),
        allPlatformOrder: globalCurrent.allPlatformOrder.filter((pid) => pid !== id),
        customTabs: globalCurrent.customTabs.map((t) => ({
          ...t,
          platforms: t.platforms.filter((pid) => pid !== id),
        })),
      },
      REBANG_CONFIG_KEY,
    );
    clearPlatformCache(id);
    const viewerConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
    return c.json({ ok: true, config: sanitizeRebangConfigForViewer(viewerConfig, isRebangAdmin(c)) });
  });

  app.get("/api/rebang/platforms", (c) => {
    const userConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
    const builtIn = REBANG_PLATFORMS.map((p) => {
      const cached = cache.get(p.id);
      return {
        ...p,
        isCustom: false,
        isSubBoard: false,
        enabled: true,
        cachedCount: cached?.items.length ?? 0,
        updatedAt: cached?.updatedAt ?? null,
      };
    });
    const subBoards = userConfig.subBoards.map((s) => {
      const subCacheKey = `${s.id}|${s.params.sort ?? "hot"}|${s.params.hidePinned !== false ? "1" : "0"}`;
      const cached = cache.get(subCacheKey) ?? cache.get(s.id);
      return {
        ...subBoardToMeta(s),
        cachedCount: cached?.items.length ?? 0,
        updatedAt: cached?.updatedAt ?? null,
      };
    });
    const custom = userConfig.customSources.map((s) => {
      const cached = cache.get(s.id);
      return {
        ...customSourceToMeta(s),
        cachedCount: cached?.items.length ?? 0,
        updatedAt: cached?.updatedAt ?? null,
      };
    });
    const platforms = [...builtIn, ...subBoards, ...custom];
    return c.json({
      categories: REBANG_CATEGORIES,
      providers: REBANG_PROVIDERS,
      platforms,
      total: platforms.length,
      config: sanitizeRebangConfigForViewer(userConfig, isRebangAdmin(c)),
    });
  });

  app.get("/api/rebang/all", async (c) => {
    const category = c.req.query("category") || "all";
    const platformsParam = c.req.query("platforms");
    const forceRefresh = c.req.query("refresh") === "1" && isRebangAdmin(c);
    const userConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
    const customMap = new Map(userConfig.customSources.map((s) => [s.id, s]));
    const subBoardMap = new Map(userConfig.subBoards.map((s) => [s.id, s]));

    const isEnabledId = (id: string): boolean => {
      if (PLATFORM_MAP.has(id)) return true;
      const custom = customMap.get(id);
      if (custom) return custom.enabled;
      const sub = subBoardMap.get(id);
      if (sub) return sub.enabled;
      return false;
    };

    let targetIds: string[];
    const customTab = userConfig.customTabs.find((t) => t.id === category);
    if (platformsParam) {
      targetIds = platformsParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => PLATFORM_MAP.has(s) || customMap.has(s) || subBoardMap.has(s));
    } else if (category === "mine") {
      targetIds = userConfig.favoritePlatforms.filter(isEnabledId);
    } else if (customTab) {
      targetIds = customTab.platforms.filter(isEnabledId);
    } else {
      const builtInIds = REBANG_PLATFORMS.filter((p) => p.defaultEnabled).map((p) => p.id);
      const subBoardIds = userConfig.subBoards.filter((s) => s.enabled && s.showInAll).map((s) => s.id);
      const customIds = userConfig.customSources.filter((s) => s.enabled).map((s) => s.id);
      targetIds = applyAllPlatformOrder([...builtInIds, ...subBoardIds, ...customIds], userConfig.allPlatformOrder);
    }

    const settled = await Promise.allSettled(
      targetIds.map((id) => fetchPlatform(id, forceRefresh, customMap, subBoardMap)),
    );
    const boards: RebangPlatformResult[] = settled.map((res, idx) => {
      if (res.status === "fulfilled") return res.value;
      const id = targetIds[idx]!;
      const custom = customMap.get(id);
      const sub = subBoardMap.get(id);
      const fallbackMeta =
        PLATFORM_MAP.get(id) ??
        (custom ? customSourceToMeta(custom) : sub ? subBoardToMeta(sub) : REBANG_PLATFORMS[0]!);
      return {
        ...fallbackMeta,
        items: [],
        updatedAt: new Date().toISOString(),
        fromCache: false,
        error: String(res.reason),
      };
    });

    const totalItems = boards.reduce((sum, b) => sum + b.items.length, 0);
    return c.json({
      categories: REBANG_CATEGORIES,
      boards,
      totalBoards: boards.length,
      totalItems,
      updatedAt: new Date().toISOString(),
    });
  });

  let rebangWarmupPromise: Promise<void> | null = null;
  const triggerRebangWarmup = (
    ids: string[],
    customMap: Map<string, RebangCustomSource>,
    subBoardMap: Map<string, RebangSubBoard>,
  ): Promise<void> => {
    if (!rebangWarmupPromise) {
      rebangWarmupPromise = Promise.allSettled(
        ids.map((id) => fetchPlatform(id, false, customMap, subBoardMap)),
      )
        .then(() => undefined)
        .finally(() => {
          rebangWarmupPromise = null;
        });
    }
    return rebangWarmupPromise;
  };

  app.get("/api/rebang/search", async (c) => {
    const rawQ = (c.req.query("q") || "").trim().slice(0, 300);
    const limit = Math.min(Math.max(Math.floor(Number(c.req.query("limit") ?? 8)) || 8, 1), 30);
    const warm = c.req.query("warm") === "1";

    const userConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
    const customMap = new Map(userConfig.customSources.map((s) => [s.id, s]));
    const subBoardMap = new Map(userConfig.subBoards.map((s) => [s.id, s]));

    const builtInIds = REBANG_PLATFORMS.filter((p) => p.defaultEnabled).map((p) => p.id);
    const subBoardIds = userConfig.subBoards.filter((s) => s.enabled).map((s) => s.id);
    const customIds = userConfig.customSources.filter((s) => s.enabled).map((s) => s.id);
    const targetIds = Array.from(
      new Set(applyAllPlatformOrder([...builtInIds, ...subBoardIds, ...customIds], userConfig.allPlatformOrder)),
    );

    if (!rawQ) {
      return c.json({
        q: "",
        total: 0,
        cachedBoards: 0,
        totalBoards: targetIds.length,
        warming: false,
        items: [],
      });
    }

    const resolveMetaAndKey = (id: string) => {
      const subBoard = subBoardMap.get(id);
      const custom = customMap.get(id);
      const meta = PLATFORM_MAP.get(id) ?? (custom ? customSourceToMeta(custom) : subBoard ? subBoardToMeta(subBoard) : null);
      if (!meta) return null;
      const cacheKey = subBoard
        ? `${id}|${subBoard.params.sort ?? "hot"}|${subBoard.params.hidePinned !== false ? "1" : "0"}`
        : id;
      return { meta, cacheKey };
    };

    const countCached = () => {
      let n = 0;
      for (const id of targetIds) {
        const entry = resolveMetaAndKey(id);
        if (!entry) continue;
        const cached = cache.get(entry.cacheKey);
        if (cached && cached.items.length > 0) n += 1;
      }
      return n;
    };

    let cachedBoards = countCached();
    let warming = false;
    if (cachedBoards === 0 && warm && targetIds.length > 0) {
      const p = triggerRebangWarmup(targetIds, customMap, subBoardMap);
      await Promise.race([p, new Promise<void>((resolve) => setTimeout(resolve, 1800))]);
      cachedBoards = countCached();
      warming = rebangWarmupPromise !== null;
    } else if (rebangWarmupPromise !== null) {
      warming = true;
    }

    const tokens = rawQ.split(/\s+/).filter(Boolean);
    const includes: string[] = [];
    const excludes: string[] = [];
    for (const tok of tokens) {
      if (tok.startsWith("-") && tok.length > 1) {
        excludes.push(tok.slice(1).toLowerCase());
      } else {
        includes.push(tok.toLowerCase());
      }
    }

    if (includes.length === 0) {
      return c.json({
        q: rawQ,
        total: 0,
        cachedBoards,
        totalBoards: targetIds.length,
        warming,
        items: [],
      });
    }

    const matches: Array<{
      id: string;
      title: string;
      desc?: string;
      url: string;
      hot?: string;
      boardId: string;
      boardName: string;
      boardColor: string;
      boardCategory: string;
      rank: number;
    }> = [];
    const seen = new Set<string>();

    for (const id of targetIds) {
      const entry = resolveMetaAndKey(id);
      if (!entry) continue;
      const cached = cache.get(entry.cacheKey);
      if (!cached || cached.items.length === 0) continue;
      const { meta } = entry;
      const boardNameLower = meta.name.toLowerCase();

      for (let i = 0; i < cached.items.length; i++) {
        const it = cached.items[i]!;
        const haystack = `${it.title}\n${it.desc ?? ""}\n${boardNameLower}`.toLowerCase();
        if (!includes.every((w) => haystack.includes(w))) continue;
        if (excludes.some((w) => haystack.includes(w))) continue;

        const dedupKey = `${meta.id}:${it.url || it.title}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        matches.push({
          id: it.id || `${meta.id}-${i}`,
          title: it.title,
          desc: it.desc,
          url: it.url,
          hot: it.hot !== undefined && it.hot !== null ? String(it.hot) : undefined,
          boardId: meta.id,
          boardName: meta.name,
          boardColor: meta.color,
          boardCategory: meta.category,
          rank: i + 1,
        });
      }
    }

    matches.sort((a, b) => a.rank - b.rank);
    return c.json({
      q: rawQ,
      total: matches.length,
      cachedBoards,
      totalBoards: targetIds.length,
      warming,
      items: matches.slice(0, limit),
    });
  });

  app.get("/api/rebang/:platform", async (c) => {
    const platform = decodeURIComponent(c.req.param("platform"));
    const userConfig = loadRebangUserConfig(resolveRebangConfigKey(c));
    const customMap = new Map(userConfig.customSources.map((s) => [s.id, s]));
    const subBoardMap = new Map(userConfig.subBoards.map((s) => [s.id, s]));
    if (!PLATFORM_MAP.has(platform) && !customMap.has(platform) && !subBoardMap.has(platform)) {
      return c.json({ error: `未找到平台: ${platform}` }, 404);
    }
    const forceRefresh = c.req.query("refresh") === "1" && isRebangAdmin(c);
    const board = await fetchPlatform(platform, forceRefresh, customMap, subBoardMap);
    return c.json(board);
  });
}
