import { all, run, tx } from "../db.ts";
import { classifyDealFacets } from "../../shared/deal-facets.ts";

/**
 * 启动时一次性回填历史实物福利条目的 deal_platform / deal_channel，
 * 已填充的条目跳过，增量新条目在入库时即时计算，无任何性能开销。
 */
export function ensureDealFacetsBootstrapped(): number {
  const rows = all<{
    id: number;
    source_id: string;
    raw: string | null;
    title: string;
    summary: string | null;
    url: string;
    tags: string | null;
    price_platform: string | null;
  }>(
    `SELECT id, source_id, raw, title, summary, url, tags, price_platform
       FROM items
      WHERE category = 'offline' AND (deal_platform IS NULL OR deal_channel IS NULL)`,
  );
  if (!rows.length) return 0;

  tx(() => {
    for (const r of rows) {
      const { platform, channel } = classifyDealFacets({
        sourceId: r.source_id,
        raw: r.raw,
        title: r.title,
        summary: r.summary,
        url: r.url,
        tags: r.tags,
        pricePlatform: r.price_platform,
      });
      run(
        "UPDATE items SET deal_platform = ?, deal_channel = ? WHERE id = ?",
        platform,
        channel,
        r.id,
      );
    }
  });
  return rows.length;
}
