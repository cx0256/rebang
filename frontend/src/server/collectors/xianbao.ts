import { cleanText } from "../enrich/normalize.ts";
import type { Collector, RawItem } from "./types.ts";

/**
 * 线报酷（new.xianbao.fun）官方公开接口采集器。
 *
 * 实测（2026-11-30）全部只读接口均免登录、免 Cookie、无反爬：
 * 1. `https://new.xianbao.fun/plus/json/push.json`：最新 20 条实时线报，自带 `content_html`（含商品图、直达下单链接与淘口令）、`price`、`catename`。
 * 2. `https://new.xianbao.fun/api/v1/feed?page=1&pageSize=30`：官方 v1 标准分页接口，覆盖最新 30 条全站线报。
 * 3. `https://new.xianbao.fun/api/v1/shenghuo?page=1`：官方生活优惠（外卖/闪购无门槛红包等长期实物生活福利）。
 *
 * 按用户需求统一归入「实物福利（offline）」模块，后续由 DeepSeek 大模型完成价值分级与去噪筛选。
 */

type XianbaoConfig = {
  /** 单次采集上限，默认 40 */
  limit?: number;
  /** 是否同时拉取官方 /api/v1/shenghuo 生活福利红包，默认 true */
  includeShenghuo?: boolean;
  /** 分类提示，默认 offline */
  categoryHint?: string;
};

type PushJsonItem = {
  id?: number | string;
  title?: string;
  content?: string;
  content_html?: string;
  shijianchuo?: number;
  datetime?: string;
  shorttime?: string;
  cateid?: string | number;
  catename?: string;
  price?: number | string | null;
  comments?: number;
  louzhu?: string;
  url?: string;
};

type V1FeedItem = {
  id?: number | string;
  title?: string;
  content?: string;
  url?: string;
  category?: { id?: number | string; name?: string };
  price?: number | string | null;
  published_at?: number;
  published_text?: string;
  author?: string;
  comments?: number;
};

type ShenghuoItem = {
  act_id?: number | string;
  act_name?: string;
  cate_name?: string;
  desc?: string;
  img?: string;
  icon?: string;
  start_date?: string;
  end_date?: string;
  h5?: string;
};

function toAbsoluteUrl(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "https://new.xianbao.fun/";
  if (/^https?:\/\//i.test(s)) return s;
  return `https://new.xianbao.fun${s.startsWith("/") ? "" : "/"}${s}`;
}

function extractFirstImage(html: string | undefined): string | null {
  if (!html) return null;
  const m = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  const src = m?.[1]?.trim();
  if (!src) return null;
  if (src.startsWith("//")) return `https:${src}`;
  return /^https?:\/\//i.test(src) ? src : null;
}

function htmlToReadableContent(html: string | undefined, fallbackText: string | undefined): string | null {
  if (!html) {
    const t = cleanText(fallbackText ?? "", 1600);
    return t || null;
  }
  const withLinks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, "").trim();
      const cleanHref = href.trim();
      if (!cleanHref || cleanHref.startsWith("javascript:")) return label;
      return label && label !== cleanHref ? `${label} (${cleanHref})` : cleanHref;
    })
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  // 顺手提取淘口令 data-tkl，方便移动端复制
  const tkls = [...html.matchAll(/data-tkl=["']([^"']+)["']/gi)]
    .map((m) => m[1]?.trim())
    .filter((v): v is string => Boolean(v));

  const decoded = withLinks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const full = tkls.length ? `${decoded}\n\n口令：${[...new Set(tkls)].join(" / ")}` : decoded;
  return full ? full.slice(0, 2400) : null;
}

function toIsoSeconds(ts: number | undefined): string | null {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return null;
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const xianbaoCollector: Collector = {
  kind: "xianbao",
  label: "线报酷（实物福利）",
  defaults: {
    config: {
      fixedCategory: "offline",
      categoryHint: "offline",
      limit: 40,
      includeShenghuo: true,
    },
  },
  async collect(ctx) {
    const cfg = ctx.config as Partial<XianbaoConfig>;
    const limit = Math.min(Math.max(Number(cfg.limit ?? 40), 10), Math.min(ctx.maxItems, 80));
    const includeShenghuo = cfg.includeShenghuo !== false;
    const categoryHint = typeof cfg.categoryHint === "string" && cfg.categoryHint.trim() ? cfg.categoryHint.trim() : "offline";

    const byId = new Map<string, RawItem>();
    const warnings: string[] = [];

    // 1) push.json（含完整 content_html、商品图、价格、下单直链）
    try {
      const pushRes = await ctx.http.json<PushJsonItem[]>("https://new.xianbao.fun/plus/json/push.json", {
        headers: { referer: "https://new.xianbao.fun/" },
      });
      const pushList = pushRes.data;
      if (Array.isArray(pushList)) {
        for (const it of pushList) {
          const id = it?.id !== undefined && it?.id !== null ? String(it.id).trim() : "";
          const title = cleanText(String(it?.title ?? ""), 200);
          if (!id || !title) continue;
          const catename = cleanText(String(it?.catename ?? ""), 40);
          const summaryParts: string[] = [];
          if (catename) summaryParts.push(`[${catename}]`);
          const plain = cleanText(String(it?.content ?? ""), 280);
          if (plain) summaryParts.push(plain);
          const content = htmlToReadableContent(it?.content_html, it?.content);
          const imageUrl = extractFirstImage(it?.content_html);
          byId.set(id, {
            externalId: id,
            url: toAbsoluteUrl(it?.url),
            title,
            summary: summaryParts.join(" ").slice(0, 320) || null,
            content,
            imageUrl,
            author: it?.louzhu ? cleanText(String(it.louzhu), 40) : catename || "线报酷",
            publishedAt: toIsoSeconds(it?.shijianchuo),
            tags: ["xianbao", ...(catename ? [catename] : [])],
            categoryHint,
            raw: {
              source: "push.json",
              cateid: it?.cateid,
              catename,
              price: it?.price ?? null,
              comments: it?.comments ?? 0,
            },
          });
        }
      }
    } catch (err) {
      warnings.push(`push.json 失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 2) 官方 /api/v1/feed（补齐更多最新全站条目）
    try {
      const feedRes = await ctx.http.json<{ code?: number; data?: { items?: V1FeedItem[] } }>(
        `https://new.xianbao.fun/api/v1/feed?page=1&pageSize=${Math.min(limit, 30)}`,
        { headers: { referer: "https://new.xianbao.fun/" } },
      );
      const list = feedRes.data?.data?.items;
      if (Array.isArray(list)) {
        for (const it of list) {
          const id = it?.id !== undefined && it?.id !== null ? String(it.id).trim() : "";
          const title = cleanText(String(it?.title ?? ""), 200);
          if (!id || !title || byId.has(id)) continue;
          const catename = cleanText(String(it?.category?.name ?? ""), 40);
          const plain = cleanText(String(it?.content ?? ""), 320);
          const summary = [catename ? `[${catename}]` : "", plain].filter(Boolean).join(" ").slice(0, 320);
          byId.set(id, {
            externalId: id,
            url: toAbsoluteUrl(it?.url),
            title,
            summary: summary || null,
            content: plain || null,
            author: it?.author ? cleanText(String(it.author), 40) : catename || "线报酷",
            publishedAt: toIsoSeconds(it?.published_at),
            tags: ["xianbao", ...(catename ? [catename] : [])],
            categoryHint,
            raw: {
              source: "v1/feed",
              cateid: it?.category?.id,
              catename,
              price: it?.price ?? null,
              comments: it?.comments ?? 0,
            },
          });
        }
      }
    } catch (err) {
      warnings.push(`v1/feed 失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 3) 官方 /api/v1/shenghuo（外卖/闪购无门槛红包等高性价比生活福利）
    if (includeShenghuo) {
      try {
        const shRes = await ctx.http.json<{ code?: number; data?: { items?: ShenghuoItem[] } }>(
          "https://new.xianbao.fun/api/v1/shenghuo?page=1",
          { headers: { referer: "https://new.xianbao.fun/" } },
        );
        const list = shRes.data?.data?.items;
        if (Array.isArray(list)) {
          for (const it of list.slice(0, 10)) {
            const actId = it?.act_id !== undefined && it?.act_id !== null ? String(it.act_id).trim() : "";
            const title = cleanText(String(it?.act_name ?? ""), 200);
            if (!actId || !title) continue;
            const extId = `shenghuo-${actId}`;
            if (byId.has(extId)) continue;
            const cateName = cleanText(String(it?.cate_name ?? "生活优惠"), 30);
            const desc = cleanText(String(it?.desc ?? ""), 260);
            const img = it?.img && /^https?:\/\//i.test(it.img) ? it.img : null;
            const url = it?.h5 && /^https?:\/\//i.test(it.h5) ? it.h5 : "https://new.xianbao.fun/";
            byId.set(extId, {
              externalId: extId,
              url,
              title: `[${cateName}] ${title}`,
              summary: desc ? `${desc}（免费领取生活红包/优惠券）` : `${cateName} 免费领取生活福利`,
              content: [desc, it?.h5 ? `直达领取：${it.h5}` : ""].filter(Boolean).join("\n\n") || null,
              imageUrl: img,
              author: `线报酷 · ${cateName}`,
              publishedAt: new Date().toISOString(),
              tags: ["xianbao", "生活优惠", cateName],
              categoryHint,
              raw: {
                source: "v1/shenghuo",
                act_id: actId,
                cate_name: cateName,
                end_date: it?.end_date ?? null,
              },
            });
          }
        }
      } catch (err) {
        warnings.push(`v1/shenghuo 失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const items = [...byId.values()].slice(0, limit);
    if (!items.length && warnings.length) {
      throw new Error(warnings.join("；"));
    }
    return {
      items,
      degraded: warnings.length ? warnings.join("；") : undefined,
    };
  },
};

/* ------------------------------------------------------------------ *
 * 2 秒极速增量轮询（基于 push.json ETag 304 + 10s v1/feed 补齐，零 429 风险）
 * ------------------------------------------------------------------ */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const realtimeState = {
  pushEtag: "",
  pushLastModified: "",
  seenIds: new Set<string>(),
  lastFeedAt: 0,
  backoffUntil: 0,
};

function mapPushItemToRaw(it: PushJsonItem): RawItem | null {
  const id = it?.id !== undefined && it?.id !== null ? String(it.id).trim() : "";
  const title = cleanText(String(it?.title ?? ""), 200);
  if (!id || !title) return null;
  const catename = cleanText(String(it?.catename ?? ""), 40);
  const summaryParts: string[] = [];
  if (catename) summaryParts.push(`[${catename}]`);
  const plain = cleanText(String(it?.content ?? ""), 280);
  if (plain) summaryParts.push(plain);
  const content = htmlToReadableContent(it?.content_html, it?.content);
  const imageUrl = extractFirstImage(it?.content_html);
  return {
    externalId: id,
    url: toAbsoluteUrl(it?.url),
    title,
    summary: summaryParts.join(" ").slice(0, 320) || null,
    content,
    imageUrl,
    author: it?.louzhu ? cleanText(String(it.louzhu), 40) : catename || "线报酷",
    publishedAt: toIsoSeconds(it?.shijianchuo),
    tags: ["xianbao", ...(catename ? [catename] : [])],
    categoryHint: "offline",
    raw: {
      source: "push.json",
      cateid: it?.cateid,
      catename,
      price: it?.price ?? null,
      comments: it?.comments ?? 0,
    },
  };
}

function mapFeedItemToRaw(it: V1FeedItem): RawItem | null {
  const id = it?.id !== undefined && it?.id !== null ? String(it.id).trim() : "";
  const title = cleanText(String(it?.title ?? ""), 200);
  if (!id || !title) return null;
  const catename = cleanText(String(it?.category?.name ?? ""), 40);
  const plain = cleanText(String(it?.content ?? ""), 320);
  const summary = [catename ? `[${catename}]` : "", plain].filter(Boolean).join(" ").slice(0, 320);
  return {
    externalId: id,
    url: toAbsoluteUrl(it?.url),
    title,
    summary: summary || null,
    content: plain || null,
    author: it?.author ? cleanText(String(it.author), 40) : catename || "线报酷",
    publishedAt: toIsoSeconds(it?.published_at),
    tags: ["xianbao", ...(catename ? [catename] : [])],
    categoryHint: "offline",
    raw: {
      source: "v1/feed",
      cateid: it?.category?.id,
      catename,
      price: it?.price ?? null,
      comments: it?.comments ?? 0,
    },
  };
}

/**
 * 极速增量拉取（设计给每 2 秒调用一次）：
 * - push.json 走 ETag / If-Modified-Since 条件请求，无更新直接 304 零开销返回；
 * - 每满 10 秒顺带拉一次 /api/v1/feed（每分钟仅 6 次，远低于官方 60次/分钟限流）；
 * - 仅返回内存中尚未见过的新条目，避免反复走数据库去重。
 */
export async function fetchXianbaoRealtimeDelta(): Promise<RawItem[]> {
  const now = Date.now();
  if (now < realtimeState.backoffUntil) return [];

  const fresh: RawItem[] = [];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    // 1) push.json（每 2s 条件请求，304 零流量）
    const pushHeaders: Record<string, string> = {
      "user-agent": UA,
      referer: "https://new.xianbao.fun/",
      accept: "application/json,*/*",
    };
    if (realtimeState.pushEtag) pushHeaders["if-none-match"] = realtimeState.pushEtag;
    if (realtimeState.pushLastModified) pushHeaders["if-modified-since"] = realtimeState.pushLastModified;

    const pushRes = await fetch("https://new.xianbao.fun/plus/json/push.json", {
      headers: pushHeaders,
      signal: ac.signal,
    });
    if (pushRes.status === 429) {
      realtimeState.backoffUntil = Date.now() + 15_000;
      return [];
    }
    if (pushRes.status === 200) {
      const etag = pushRes.headers.get("etag");
      const lm = pushRes.headers.get("last-modified");
      if (etag) realtimeState.pushEtag = etag;
      if (lm) realtimeState.pushLastModified = lm;
      const list = (await pushRes.json().catch(() => null)) as PushJsonItem[] | null;
      if (Array.isArray(list)) {
        for (const it of list) {
          const raw = mapPushItemToRaw(it);
          if (!raw || realtimeState.seenIds.has(raw.externalId)) continue;
          realtimeState.seenIds.add(raw.externalId);
          fresh.push(raw);
        }
      }
    }

    // 2) 每 10 秒顺带拉一次 /api/v1/feed（官方 10s 缓存，60次/分上限，仅占 10% 配额）
    if (now - realtimeState.lastFeedAt >= 10_000) {
      realtimeState.lastFeedAt = now;
      const feedRes = await fetch("https://new.xianbao.fun/api/v1/feed?page=1&pageSize=20", {
        headers: {
          "user-agent": UA,
          referer: "https://new.xianbao.fun/",
          accept: "application/json,*/*",
        },
        signal: ac.signal,
      });
      if (feedRes.status === 429) {
        realtimeState.backoffUntil = Date.now() + 15_000;
      } else if (feedRes.ok) {
        const j = (await feedRes.json().catch(() => null)) as { data?: { items?: V1FeedItem[] } } | null;
        const list = j?.data?.items;
        if (Array.isArray(list)) {
          for (const it of list) {
            const raw = mapFeedItemToRaw(it);
            if (!raw || realtimeState.seenIds.has(raw.externalId)) continue;
            realtimeState.seenIds.add(raw.externalId);
            fresh.push(raw);
          }
        }
      }
    }

    // 控制内存去重集大小（保留最近 600 个 ID）
    if (realtimeState.seenIds.size > 600) {
      const keep = [...realtimeState.seenIds].slice(-300);
      realtimeState.seenIds = new Set(keep);
    }
  } catch {
    /* 瞬时网络抖动静默忽略，2s 后自动重试 */
  } finally {
    clearTimeout(timer);
  }
  return fresh;
}
