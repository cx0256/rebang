// ==UserScript==
// @name         资源雷达 · 热榜浏览器登录态无感增强
// @namespace    https://github.com/ZiChuanLan/freebie-radar
// @version      1.0.0
// @description  在本地/自建资源雷达热榜右侧抽屉中，无感复用浏览器已登录的微博/知乎/NGA 会话拉取完整正文与讨论，凭证完全留在本地浏览器，不上传服务器。
// @match        http://127.0.0.1:8788/*
// @match        http://localhost:8788/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      m.weibo.cn
// @connect      www.zhihu.com
// @connect      ngabbs.com
// @connect      bbs.nga.cn
// @run-at       document-start
// ==/UserScript==

(function () {
  "use strict";

  function gmRequest(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: opts.method || "GET",
        url: opts.url,
        headers: opts.headers || {},
        data: opts.data,
        timeout: opts.timeout || 3200,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) resolve(res.responseText);
          else reject(new Error("HTTP " + res.status));
        },
        onerror: () => reject(new Error("network_error")),
        ontimeout: () => reject(new Error("timeout")),
      });
    });
  }

  function stripHtml(html) {
    return String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function fetchWeibo(title) {
    const clean = String(title || "").replace(/^#([^#]+)#$/, "$1").trim().slice(0, 60);
    if (!clean) return null;
    const cid = "100103type=1&q=" + clean;
    const raw = await gmRequest({
      url: "https://m.weibo.cn/api/container/getIndex?containerid=" + encodeURIComponent(cid) + "&page_type=searchall",
      headers: { Referer: "https://m.weibo.cn/", "X-Requested-With": "XMLHttpRequest" },
    });
    if (!raw.trim().startsWith("{")) return null;
    const data = JSON.parse(raw);
    const cards = (data && data.data && data.data.cards) || [];
    const mblogs = [];
    for (const c of cards) {
      if (c && c.mblog) mblogs.push(c.mblog);
      if (c && Array.isArray(c.card_group)) {
        for (const sub of c.card_group) {
          if (sub && sub.mblog) mblogs.push(sub.mblog);
        }
      }
    }
    if (!mblogs.length) return null;
    const images = [];
    const replies = [];
    for (const m of mblogs.slice(0, 6)) {
      const text = stripHtml((m.longText && m.longText.longTextContent) || m.text || "");
      if (!text) continue;
      if (Array.isArray(m.pics)) {
        for (const p of m.pics) {
          const u = (p && p.large && p.large.url) || (p && p.url);
          if (u && images.length < 4 && !images.includes(u)) images.push(u);
        }
      }
      replies.push({
        author: (m.user && m.user.screen_name) || "微博用户",
        date: m.created_at || "",
        content: text.slice(0, 320),
      });
    }
    if (!replies.length) return null;
    return {
      ok: true,
      summary: replies[0].content,
      image: images[0],
      images,
      repliesTitle: "微博热门讨论",
      replies,
      credentialUsed: "browser_bridge",
    };
  }

  async function fetchZhihu(qid) {
    const raw = await gmRequest({
      url:
        "https://www.zhihu.com/api/v4/questions/" +
        encodeURIComponent(qid) +
        "/answers?limit=4&offset=0&sort_by=default&include=content,voteup_count,comment_count",
      headers: { Referer: "https://www.zhihu.com/question/" + qid },
    });
    if (!raw.trim().startsWith("{")) return null;
    const data = JSON.parse(raw);
    const list = (data && data.data) || [];
    if (!list.length) return null;
    const replies = list
      .map((a, idx) => ({
        lou: idx + 1,
        author: (a.author && a.author.name) || "知乎用户",
        date: a.voteup_count ? a.voteup_count + " 赞同" : "",
        content: stripHtml(a.content || a.excerpt || "").slice(0, 520),
      }))
      .filter((r) => r.content.length > 0);
    if (!replies.length) return null;
    return {
      ok: true,
      content: replies[0].content,
      repliesTitle: "知乎高赞回答",
      replies: replies.slice(1),
      credentialUsed: "browser_bridge",
    };
  }

  const targetWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  targetWin.__REBANG_BROWSER_BRIDGE__ = {
    async fetchPreview({ url, title }) {
      try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host.includes("weibo.com") || host.includes("weibo.cn")) {
          return await fetchWeibo(title);
        }
        const zhihuMatch = host.includes("zhihu.com") ? u.pathname.match(/\/question\/(\d+)/) : null;
        if (zhihuMatch && zhihuMatch[1]) {
          return await fetchZhihu(zhihuMatch[1]);
        }
      } catch {
        return null;
      }
      return null;
    },
  };
})();
