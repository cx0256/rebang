import { getAiSettings, getLastAiFailover, reviewItems, toPublicProfiles, type AiVerdict } from "./ai-settings.ts";
import type { AiFailoverNotice, PublicAiModelProfile } from "../../shared/ai-models.ts";
import { normalizeAiTags } from "./ai-settings.ts";
import { dedupeKeptItemsWithAi } from "./ai-dedup.ts";
import { demoteEditorialGoods, demoteOfflineCategory, enforceFreebieEvidence, FREEBIE_ONLY_SOURCES, isCategory, resolveKind, type ContentKind } from "./index.ts";
import { calibrateScoreByObtain } from "./alias.ts";
import type { RawItem } from "../collectors/types.ts";
import { all, get, run } from "../db.ts";
import { finishAiJob, recordAiBatch, startAiJob } from "./ai-telemetry.ts";
import { getSourceHints, applyManualClassification } from "../source-settings.ts";
import { categoryForSource } from "../../shared/source-classification.ts";
import { isSharedResource } from "./evidence.ts";
import { readEvidence, shouldQueueForReview } from "./classify.ts";
import { extractPrice } from "./pricing.ts";
import { recordAiAuditMetrics, shouldAdaptiveQueueReview } from "./ai-learning.ts";
import { normalizeModelId } from "./ai-normalizer.ts";
import { resolveDealTier, type DealTier } from "../../shared/deal-tier.ts";
import {
  DEAL_CHANNELS,
  DEAL_PLATFORMS,
  isDealChannel,
  isDealPlatform,
  type DealChannel,
  type DealPlatform,
} from "../../shared/deal-facets.ts";
import { hasActiveTierOverrides, resolveTiersForItems } from "../tier-engine.ts";
import { recordItemPriceObservation } from "./price-history.ts";

const VALID_OBTAIN = new Set(["free", "conditional", "lottery", "trial", "promo", "paid"]);

function parseCodes(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
/**
 * AI 异步审核队列：
 * - 支持「极速抢码先推后审」模式在后台补齐 AI 结论
 * - 支持「推送前先审」模式消化超过同步上限的剩余新条目
 * - 审核通过（aiKeep=true）且尚未推送的条目，可通过回调触发补推（进即时或攒批队列）
 */

export type AiQueueJob = {
  itemId: number;
  sourceId?: string;
  url: string;
  title: string;
  summary: string;
  content?: string | null;
  pushOnApprove?: boolean;
};

type PostReviewHandler = (sourceId: string, itemIds: number[]) => Promise<unknown>;

const queue: AiQueueJob[] = [];
let running = false;
let processed = 0;
let dropped = 0;
const MAX_QUEUE = 500;
let postReviewHandler: PostReviewHandler | null = null;

export function setPostReviewHandler(handler: PostReviewHandler | null): void {
  postReviewHandler = handler;
}

/** 采集侧调用：把新条目排进队列，立刻返回。 */
export function enqueueForAi(items: AiQueueJob[]): void {
  if (!items.length) return;
  const existingIds = new Set(queue.map((q) => q.itemId));
  const fresh = items.filter((it) => !existingIds.has(it.itemId));
  if (!fresh.length) return;
  if (queue.length + fresh.length > MAX_QUEUE) {
    const overflow = queue.length + fresh.length - MAX_QUEUE;
    queue.splice(0, overflow);
    dropped += overflow;
  }
  queue.push(...fresh);
  void drain();
}

export function aiQueueStats(): { queued: number; processed: number; dropped: number; running: boolean } {
  return { queued: queue.length, processed, dropped, running };
}

export type AppliedVerdict = {
  aiKeep: boolean;
  kind: ContentKind;
  category: string | null;
  obtain: string | null;
  score: number;
  reason: string | null;
  needsReview: boolean;
  model: string;
  dealTier: DealTier | null;
};

function applyVerdictToItem(itemId: number, verdict: AiVerdict, fallbackModel = ""): AppliedVerdict | null {
  const nextCategory = isCategory(verdict.category) ? verdict.category : null;
  const nextObtain = verdict.obtain && VALID_OBTAIN.has(verdict.obtain) ? verdict.obtain : null;
  const nextQuality =
    typeof verdict.quality === "number" && Number.isFinite(verdict.quality)
      ? Math.min(5, Math.max(1, Math.round(verdict.quality)))
      : null;
  try {
    const cur = get<{
      score: number;
      base_score: number | null;
      ai_keep: number | null;
      obtain: string | null;
      category: string | null;
      title: string;
      summary: string | null;
      source_id: string;
      is_free: number;
      price: number | null;
      published_at: string | null;
      codes: string | null;
      content: string | null;
      url: string;
      tags: string | null;
      status: string;
    }>(
      "SELECT score, base_score, ai_keep, obtain, category, title, summary, source_id, is_free, price, published_at, codes, content, url, tags, status FROM items WHERE id = ?",
      itemId,
    );
    if (!cur) return null;
    const priceInfo = extractPrice(cur.title, cur.summary);
    const hints = getSourceHints(cur.source_id);
    const rawCategory = categoryForSource(cur.source_id, isSharedResource(cur.title, cur.summary ?? "", cur.content ?? "", cur.url) ? "pan" : nextCategory ?? cur.category ?? null, hints);
    const effectiveObtain = nextObtain ?? cur?.obtain ?? null;
    const autoKind = resolveKind(verdict.kind, verdict.keep, {
      title: cur?.title ?? "",
      summary: cur?.summary ?? "",
      sourceId: cur?.source_id,
      category: rawCategory,
      obtain: effectiveObtain,
      isFree: priceInfo.isFree,
      price: priceInfo.price,
      freebieOnlySource: Boolean(cur?.source_id && FREEBIE_ONLY_SOURCES.has(cur.source_id)),
      kindHint: hints.kindHint,
      guardEnabled: hints.guardEnabled,
    });
    // 白嫖证据校验：抽奖 → lottery，明确标价 → deal
    const evidenced = enforceFreebieEvidence(autoKind, effectiveObtain, cur?.title ?? "", rawCategory, {
      summary: cur?.summary ?? "",
      price: priceInfo.price,
      isFree: priceInfo.isFree,
      codes: parseCodes(cur?.codes),
      sourceId: cur?.source_id,
    });
    const finalKind = evidenced.kind;
    const finalObtain = evidenced.obtain === undefined ? effectiveObtain : evidenced.obtain;
    const finalCategoryHint = evidenced.category ?? rawCategory;
    // 资讯/水帖不许落进实物福利：AI 标错时统一降级到兜底分类
    const autoCategory = categoryForSource(cur.source_id, demoteEditorialGoods(
      demoteOfflineCategory(
        finalCategoryHint,
        finalKind,
        cur?.title ?? "",
        cur?.summary ?? "",
      ),
      finalKind,
      { title: cur?.title ?? "", summary: cur?.summary ?? "", obtain: finalObtain, price: cur?.price ?? null },
    ), hints);
    const { kind: effectiveKind, category: effectiveCategory } = applyManualClassification(itemId, autoCategory, finalKind);
    const effectiveKeep = finalKind === "noise" ? false : verdict.keep;
    // AI 说是福利、证据里却没有任何可领取对象（领取动作/赠送/兑换码/权益/项目）时不上公开站：
    // 这正是「讨论帖判 freebie」那批幻觉的特征。进 review 等人工看一眼，不直接丢也不直接发。
    // 已有人工分类的条目以人工为准，不进队列。
    const evidence = readEvidence({
      title: cur.title,
      summary: cur.summary ?? "",
      url: cur.url,
      sourceId: cur.source_id,
      category: effectiveCategory,
      obtain: finalObtain,
      isFree: priceInfo.isFree,
      price: priceInfo.price,
      codeCount: parseCodes(cur.codes).length,
    });
    const hasManualOverride = Boolean(get("SELECT 1 FROM item_classification_overrides WHERE item_id = ?", itemId));
    const verdictModel = normalizeModelId(verdict.model || fallbackModel || getAiSettings().model);
    const verdictConfidence =
      typeof verdict.confidence === "number" && Number.isFinite(verdict.confidence)
        ? Math.min(5, Math.max(1, Math.round(verdict.confidence)))
        : 4;
    const baseNeedsReview =
      cur.source_id === "xianbao-fun" || cur.source_id === "zhetaoke-qun"
        ? false
        : shouldQueueForReview({
            keep: effectiveKeep,
            kind: effectiveKind,
            status: cur.status,
            hasManualOverride,
            evidence,
          });
    const needsReview = shouldAdaptiveQueueReview({
      model: verdictModel,
      sourceId: cur.source_id,
      confidence: verdictConfidence,
      keep: effectiveKeep,
      quality: nextQuality,
      hasManualOverride,
      baseNeedsReview,
    });
    let nextStatus = cur.status;
    if (cur.status === "active" && needsReview) nextStatus = "review";
    else if (cur.status === "review" && !needsReview) nextStatus = effectiveKeep ? "active" : "ignored";
    const keep = effectiveKeep ? 1 : 0;
    const nextScore = cur
      ? calibrateScoreByObtain(
          cur.base_score ?? cur.score,
          finalObtain,
          effectiveKeep,
          nextQuality,
          effectiveKind,
          {
            title: cur.title,
            summary: cur.summary ?? "",
            publishedAt: cur.published_at ?? null,
            sourceId: cur.source_id,
codes: parseCodes(cur.codes),
            price: priceInfo.price,
          },
        )
      : 0;
    // AI 语义标签放前面，历史关键词标签保留在后，去重后最多 8 个
    let curTags: string[] = [];
    try {
      curTags = JSON.parse(cur.tags ?? "[]") as string[];
    } catch {
      curTags = [];
    }
    const mergedTags = JSON.stringify([...new Set([...normalizeAiTags(verdict.tags), ...(Array.isArray(curTags) ? curTags : [])])].slice(0, 8));
    const dealTier: DealTier | null = resolveDealTier({
      keep: effectiveKeep,
      kind: effectiveKind,
      aiTier: verdict.tier ?? undefined,
      quality: nextQuality,
      confidence: verdictConfidence,
      obtain: finalObtain,
      title: cur.title,
      reason: verdict.reason,
      codeCount: parseCodes(cur.codes).length,
    });
    run(
      `UPDATE items
          SET ai = ?,
              ai_keep = ?,
              kind = ?,
              ai_quality = COALESCE(?, ai_quality),
              ai_confidence = ?,
              ai_model = ?,
              deal_tier = ?,
              obtain = COALESCE(?, obtain),
              category = COALESCE(?, category),
              score = ?,
              price = ?,
              is_free = ?,
              tags = ?,
              status = ?,
              ai_reviewed_at = ?
        WHERE id = ?`,
      JSON.stringify({
        ...verdict,
        keep: effectiveKeep,
        kind: finalKind,
        category: autoCategory,
        obtain: finalObtain,
        confidence: verdictConfidence,
        model: verdictModel,
        ...(dealTier ? { tier: dealTier } : {}),
      }),
      keep,
      effectiveKind,
      nextQuality,
      verdictConfidence,
      verdictModel,
      dealTier,
      finalObtain,
      effectiveCategory,
      nextScore,
      priceInfo.price,
      priceInfo.isFree ? 1 : 0,
      mergedTags,
      nextStatus,
      new Date().toISOString(),
      itemId,
    );
    if (effectiveKeep) {
      try {
        recordItemPriceObservation({
          itemId,
          sourceId: cur.source_id,
          title: cur.title,
          summary: cur.summary,
          url: cur.url,
          price: priceInfo.price,
          isFree: priceInfo.isFree,
          category: effectiveCategory,
          observedAt: cur.published_at || new Date().toISOString(),
        });
      } catch {
        /* 历史低价沉淀异常不阻塞审核 */
      }
    }
    return {
      aiKeep: effectiveKeep,
      kind: effectiveKind,
      category: effectiveCategory,
      obtain: finalObtain,
      score: nextScore,
      reason: typeof verdict.reason === "string" && verdict.reason.trim() ? verdict.reason.trim() : null,
      needsReview,
      model: verdictModel,
      dealTier,
    };
  } catch {
    return null;
  }
}

/** 推送前同步审核：把本轮待推送新条目先送模型判定并写库，返回各 itemId 的最新结论。 */
export async function reviewFreshNow(
  items: AiQueueJob[],
  outMeta?: { error?: string; failover?: AiFailoverNotice | null },
): Promise<Map<number, AppliedVerdict>> {
  const out = new Map<number, AppliedVerdict>();
  if (!items.length) return out;
  const s = getAiSettings();
  const raws = items.map((j) => ({
    externalId: String(j.itemId),
    sourceId: j.sourceId,
    url: j.url,
    title: j.title,
    summary: j.summary,
    content: j.content ?? null,
  })) as (RawItem & { sourceId?: string })[];
  const tStart = Date.now();
  const srcId = items[0]?.sourceId;
  const jobId = startAiJob({
    stage: "sync",
    label: srcId ? `${srcId} · 推送前同步审核` : "推送前同步审核",
    sourceId: srcId,
    model: s.model,
    total: items.length,
    totalBatches: Math.ceil(items.length / s.batchSize),
  });
  let batchErr: string | undefined;
  let failoverNotice: AiFailoverNotice | null = null;
  try {
    const map = await reviewItems(raws, { ...s, maxItems: Math.max(s.maxItems, items.length) }, {
      onFailover: (notice) => {
        failoverNotice = notice;
      },
      onBatch: (ev) => {
        if (ev.error) batchErr = ev.error;
        let kept = 0;
        let rejected = 0;
        const events = [];
        for (let i = 0; i < ev.items.length; i += 1) {
          const v = ev.verdicts?.get(ev.start + i);
          if (!v) continue;
          const keep = Boolean(v.keep);
          if (keep) kept += 1;
          else rejected += 1;
          events.push({
            title: ev.items[i]!.title,
            keep,
            kind: v.kind ?? (keep ? "freebie" : "noise"),
            category: v.category ?? "-",
            quality: typeof v.quality === "number" ? v.quality : null,
            reason: v.reason ?? "",
            at: new Date().toISOString(),
          });
        }
        recordAiBatch(jobId, {
          events,
          kept,
          rejected,
          failed: ev.verdicts ? 0 : ev.count,
          ttfbMs: ev.ttfbMs,
        });
      },
    });
    if (outMeta) {
      outMeta.failover = failoverNotice;
      if (batchErr) outMeta.error = batchErr;
    }
    if (!map) {
      const errMsg = (failoverNotice as AiFailoverNotice | null)?.message ?? batchErr ?? "模型未返回有效结论";
      if (outMeta) outMeta.error = errMsg;
      finishAiJob(jobId, { error: errMsg });
      return out;
    }
    const latestModel = getAiSettings().model || s.model;
    const keptIds: number[] = [];
    const metricBuckets = new Map<string, { model: string; sourceId: string; reviewed: number; needsReview: number }>();
    for (const [idx, verdict] of map) {
      const job = items[idx];
      if (!job) continue;
      const applied = applyVerdictToItem(job.itemId, verdict, verdict.model || latestModel);
      if (applied) {
        processed += 1;
        out.set(job.itemId, applied);
        if (applied.aiKeep) keptIds.push(job.itemId);
        const key = `${applied.model}::${job.sourceId ?? "all"}`;
        const b = metricBuckets.get(key) ?? { model: applied.model, sourceId: job.sourceId ?? "all", reviewed: 0, needsReview: 0 };
        b.reviewed += 1;
        if (applied.needsReview) b.needsReview += 1;
        metricBuckets.set(key, b);
      } else {
        dropped += 1;
      }
    }
    const elapsedMs = Date.now() - tStart;
    for (const b of metricBuckets.values()) {
      recordAiAuditMetrics({
        model: b.model,
        sourceId: b.sourceId,
        reviewedCount: b.reviewed,
        needsReviewCount: b.needsReview,
        batchMs: elapsedMs,
      });
    }
    if (keptIds.length) {
      try {
        await dedupeKeptItemsWithAi(keptIds);
      } catch (err) {
        console.log("[ai-queue] 语义去重失败:", err instanceof Error ? err.message : String(err));
      }
    }
    finishAiJob(jobId);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (outMeta) outMeta.error = errMsg;
    finishAiJob(jobId, { error: errMsg });
  }
  return out;
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const s = getAiSettings();
      const waveSize = Math.min(Math.max(s.batchSize * s.concurrency, 12), 48);
      const batch = queue.splice(0, waveSize);
      const raws = batch.map((j) => ({
        externalId: String(j.itemId),
        sourceId: j.sourceId,
        url: j.url,
        title: j.title,
        summary: j.summary,
        content: j.content ?? null,
      })) as (RawItem & { sourceId?: string })[];
      const tStart = Date.now();

      const jobId = startAiJob({
        stage: "queue",
        label: "异步队列波次",
        sourceId: batch[0]?.sourceId,
        model: s.model,
        total: batch.length,
        totalBatches: Math.ceil(batch.length / s.batchSize),
      });
      let map;
      let batchErr: string | undefined;
      try {
        map = await reviewItems(raws, { ...s, maxItems: batch.length }, {
          onBatch: (ev) => {
            if (ev.error) batchErr = ev.error;
            let kept = 0;
            let rejected = 0;
            const events = [];
            for (let i = 0; i < ev.items.length; i += 1) {
              const v = ev.verdicts?.get(ev.start + i);
              if (!v) continue;
              const keep = Boolean(v.keep);
              if (keep) kept += 1;
              else rejected += 1;
              events.push({
                title: ev.items[i]!.title,
                keep,
                kind: v.kind ?? (keep ? "freebie" : "noise"),
                category: v.category ?? "-",
                quality: typeof v.quality === "number" ? v.quality : null,
                reason: v.reason ?? "",
                at: new Date().toISOString(),
              });
            }
            recordAiBatch(jobId, {
              events,
              kept,
              rejected,
              failed: ev.verdicts ? 0 : ev.count,
              ttfbMs: ev.ttfbMs,
            });
          },
        });
      } catch (err) {
        dropped += batch.length;
        finishAiJob(jobId, { error: err instanceof Error ? err.message : String(err) });
        continue;
      }
      if (!map) {
        dropped += batch.length;
        finishAiJob(jobId, { error: batchErr ?? "模型未返回有效结论" });
        continue;
      }
      finishAiJob(jobId);
      const latestModel = getAiSettings().model || s.model;
      const keptIds: number[] = [];
      const approvedBySource = new Map<string, number[]>();
      const metricBuckets = new Map<string, { model: string; sourceId: string; reviewed: number; needsReview: number }>();
      for (const [idx, verdict] of map) {
        const job = batch[idx];
        if (!job) continue;
        const applied = applyVerdictToItem(job.itemId, verdict, verdict.model || latestModel);
        if (applied) {
          processed += 1;
          if (applied.aiKeep) keptIds.push(job.itemId);
          if (applied.aiKeep && job.pushOnApprove && job.sourceId) {
            const list = approvedBySource.get(job.sourceId) ?? [];
            list.push(job.itemId);
            approvedBySource.set(job.sourceId, list);
          }
          const key = `${applied.model}::${job.sourceId ?? "all"}`;
          const b = metricBuckets.get(key) ?? { model: applied.model, sourceId: job.sourceId ?? "all", reviewed: 0, needsReview: 0 };
          b.reviewed += 1;
          if (applied.needsReview) b.needsReview += 1;
          metricBuckets.set(key, b);
        } else {
          dropped += 1;
        }
      }
      const elapsedMs = Date.now() - tStart;
      for (const b of metricBuckets.values()) {
        recordAiAuditMetrics({
          model: b.model,
          sourceId: b.sourceId,
          reviewedCount: b.reviewed,
          needsReviewCount: b.needsReview,
          batchMs: elapsedMs,
        });
      }

      // 先聚类去重再补推：避免同一活动被多个源各推一次（B站大会员 / 喜加一 尤甚）
      if (keptIds.length) {
        try {
          await dedupeKeptItemsWithAi(keptIds);
        } catch (err) {
          console.error("[ai-queue] 语义去重失败:", err instanceof Error ? err.message : String(err));
        }
      }

      if (postReviewHandler && approvedBySource.size) {
        for (const [sourceId, ids] of approvedBySource) {
          try {
            await postReviewHandler(sourceId, ids);
          } catch (err) {
            console.error("[ai-queue] 补审补推回调失败:", err instanceof Error ? err.message : String(err));
          }
        }
      }
    }
  } finally {
    running = false;
  }
}

export type OfflineAiStats = {
  total: number;
  kept: number;
  urgentCount: number;
  /** 近 24 小时新发布的紧急神车数（用于前端轻提示，避免历史累计数字失真） */
  urgentRecentCount: number;
  highCount: number;
  dailyCount: number;
  lowPriceCount: number;
  highValue: number;
  freeCount: number;
  rejected: number;
  pending: number;
  latestId: number;
  pollIntervalSec: number;
  aiReady: boolean;
  model: string;
  activeProfileId: string;
  autoFallbackOnError?: boolean;
  lastFailover?: AiFailoverNotice | null;
  profiles: PublicAiModelProfile[];
  byPlatform: Record<DealPlatform, number>;
  byChannel: Record<DealChannel, number>;
};

export type OfflineStatsFilter = {
  mode?: string;
  dealPlatform?: string;
  dealChannel?: string;
  lowPriceOnly?: boolean;
  userId?: number | null;
};

function modeClause(mode?: string): string {
  switch (mode) {
    case "urgent":
      return "AND status = 'active' AND ai_keep = 1 AND deal_tier = 'urgent'";
    case "high":
      return "AND status = 'active' AND ai_keep = 1 AND deal_tier IN ('urgent', 'high')";
    case "daily":
      return "AND status = 'active' AND ai_keep = 1 AND (deal_tier = 'daily' OR deal_tier IS NULL)";
    case "low_price":
      return "AND status = 'active' AND ai_keep = 1 AND price_signal IN ('record_low', 'great_deal')";
    case "rejected":
      return "AND status IN ('active', 'ignored') AND ai_keep = 0";
    case "all":
      return "AND status = 'active' AND ai_keep IS NOT 0";
    case "kept":
    default:
      return "AND status = 'active' AND ai_keep = 1";
  }
}

/** 统计「实物福利（offline）」模块的 AI 智能筛选、5 级生效档位与「平台/渠道」交叉分布（支持逗号多选）。 */
export function offlineAiStats(filter: OfflineStatsFilter = {}): OfflineAiStats {
  const s = getAiSettings();
  const activePlatforms: DealPlatform[] = String(filter.dealPlatform ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter((x): x is DealPlatform => isDealPlatform(x));
  const activeChannels: DealChannel[] = String(filter.dealChannel ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter((x): x is DealChannel => isDealChannel(x));
  const activeChannelSet = new Set<DealChannel>(activeChannels);
  const lowPriceOnly = Boolean(filter.lowPriceOnly);
  const userId = filter.userId ?? null;
  const recentCutoff = new Date(Date.now() - 24 * 3_600_000).toISOString();

  // 若存在 P1/P2/P3/P4 分层调级覆盖，基于有效档位做精确内存统计（<8ms，确保胶囊数字与列表 100% 一致）
  if (hasActiveTierOverrides(userId)) {
    const rows = all<{
      id: number;
      status: string;
      title: string;
      summary: string | null;
      category: string | null;
      kind: string | null;
      ai_keep: number | null;
      ai_quality: number | null;
      obtain: string | null;
      deal_tier: string | null;
      deal_platform: string | null;
      deal_channel: string | null;
      product_key: string | null;
      price_signal: string | null;
      published_at: string | null;
      first_seen_at: string;
    }>(
      `SELECT id, status, title, SUBSTR(summary, 1, 240) AS summary, category, kind, ai_keep, ai_quality,
              obtain, deal_tier, deal_platform, deal_channel, product_key, price_signal,
              published_at, first_seen_at
         FROM items
        WHERE category = 'offline' AND (status = 'active' OR (status = 'ignored' AND ai_keep = 0))`,
    );
    const tierMap = resolveTiersForItems(rows, userId);

    const hasAnyPlatform = (raw: string | null, targets: DealPlatform[]): boolean => {
      if (!targets.length) return true;
      const parts = String(raw || "other")
        .split(",")
        .map((x) => x.trim());
      return targets.some((t) => parts.includes(t));
    };

    const matchesMode = (
      r: (typeof rows)[number],
      effTier: string | null,
      mode?: string,
    ): boolean => {
      const isLow = r.price_signal === "record_low" || r.price_signal === "great_deal";
      if (lowPriceOnly && mode !== "rejected" && !isLow) return false;
      switch (mode) {
        case "urgent":
          return r.status === "active" && r.ai_keep === 1 && effTier === "urgent";
        case "high":
          return r.status === "active" && r.ai_keep === 1 && (effTier === "urgent" || effTier === "high");
        case "daily":
          return r.status === "active" && r.ai_keep === 1 && (effTier === "daily" || effTier === null);
        case "low_price":
          return r.status === "active" && r.ai_keep === 1 && isLow;
        case "rejected":
          return (r.status === "active" || r.status === "ignored") && r.ai_keep === 0;
        case "all":
          return r.status === "active" && r.ai_keep !== 0;
        case "kept":
        default:
          return r.status === "active" && r.ai_keep === 1;
      }
    };

    let total = 0;
    let kept = 0;
    let urgentCount = 0;
    let urgentRecentCount = 0;
    let highCount = 0;
    let dailyCount = 0;
    let lowPriceCount = 0;
    let highValue = 0;
    let freeCount = 0;
    let rejected = 0;
    let pending = 0;
    let latestId = 0;
    const byPlatform: Record<DealPlatform, number> = { jd: 0, taobao: 0, pdd: 0, waimai: 0, other: 0 };
    const byChannel: Record<DealChannel, number> = {
      haodan: 0,
      zhetaoke: 0,
      weibo: 0,
      coolapk: 0,
      zhuanke: 0,
      xiaodigu: 0,
      douban: 0,
      other: 0,
    };

    for (const r of rows) {
      const effTier = tierMap.get(r.id)?.effectiveTier ?? r.deal_tier ?? null;
      const platOk = hasAnyPlatform(r.deal_platform, activePlatforms);
      const chanKey: DealChannel = isDealChannel(r.deal_channel) ? r.deal_channel : "other";
      const chanOk = activeChannelSet.size === 0 || activeChannelSet.has(chanKey);
      const isLow = r.price_signal === "record_low" || r.price_signal === "great_deal";

      if (platOk && chanOk) {
        total += 1;
        if (r.id > latestId) latestId = r.id;
        if (r.status === "active" && r.ai_keep === 1) {
          if (isLow) lowPriceCount += 1;
          if (!lowPriceOnly || isLow) {
            kept += 1;
            if (effTier === "urgent") {
              urgentCount += 1;
              if ((r.published_at ?? r.first_seen_at) >= recentCutoff) urgentRecentCount += 1;
            }
            if (effTier === "urgent" || effTier === "high") highCount += 1;
            if (effTier === "daily" || effTier === null) dailyCount += 1;
            if (effTier === "urgent" || effTier === "high" || Number(r.ai_quality ?? 0) >= 4) highValue += 1;
            if (r.obtain === "free" || r.obtain === "conditional") freeCount += 1;
          }
        } else if (r.ai_keep === 0) {
          rejected += 1;
        } else if (r.status === "active") {
          pending += 1;
        }
      }

      if (matchesMode(r, effTier, filter.mode)) {
        if (chanOk) {
          const parts = String(r.deal_platform || "other")
            .split(",")
            .map((x) => x.trim());
          let matchedAny = false;
          for (const part of parts) {
            if (isDealPlatform(part)) {
              byPlatform[part] += 1;
              matchedAny = true;
            }
          }
          if (!matchedAny) byPlatform.other += 1;
        }
        if (platOk) {
          byChannel[chanKey] += 1;
        }
      }
    }

    return {
      total,
      kept,
      urgentCount,
      urgentRecentCount,
      highCount,
      dailyCount,
      lowPriceCount,
      highValue,
      freeCount,
      rejected,
      pending,
      latestId,
      pollIntervalSec: 2,
      aiReady: Boolean(s.enabled && s.baseUrl && s.model),
      model: s.model || "",
      activeProfileId: s.activeProfileId,
      autoFallbackOnError: Boolean(s.autoFallbackOnError),
      lastFailover: getLastAiFailover(),
      profiles: toPublicProfiles(s.profiles),
      byPlatform,
      byChannel,
    };
  }

  const baseWhere: string[] = ["category = 'offline'", "(status = 'active' OR (status = 'ignored' AND ai_keep = 0))"];
  const baseParams: string[] = [];
  if (activePlatforms.length) {
    baseWhere.push(`(${activePlatforms.map(() => "(',' || COALESCE(deal_platform, 'other') || ',') LIKE ?").join(" OR ")})`);
    for (const p of activePlatforms) baseParams.push(`%,${p},%`);
  }
  if (activeChannels.length) {
    baseWhere.push(`COALESCE(deal_channel, 'other') IN (${activeChannels.map(() => "?").join(",")})`);
    baseParams.push(...activeChannels);
  }
  const lpCond = lowPriceOnly ? "AND price_signal IN ('record_low','great_deal')" : "";

  const row = get<{
    total: number;
    kept: number;
    urgent_count: number;
    urgent_recent_count: number;
    high_count: number;
    daily_count: number;
    low_price_count: number;
    high_value: number;
    free_count: number;
    rejected: number;
    pending: number;
    latest_id: number | null;
  }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 ${lpCond} THEN 1 ELSE 0 END) AS kept,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND deal_tier = 'urgent' ${lpCond} THEN 1 ELSE 0 END) AS urgent_count,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND deal_tier = 'urgent' AND COALESCE(published_at, first_seen_at) >= ? ${lpCond} THEN 1 ELSE 0 END) AS urgent_recent_count,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND deal_tier IN ('urgent', 'high') ${lpCond} THEN 1 ELSE 0 END) AS high_count,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND (deal_tier = 'daily' OR deal_tier IS NULL) ${lpCond} THEN 1 ELSE 0 END) AS daily_count,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND price_signal IN ('record_low','great_deal') THEN 1 ELSE 0 END) AS low_price_count,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND (deal_tier IN ('urgent','high') OR COALESCE(ai_quality, 0) >= 4) ${lpCond} THEN 1 ELSE 0 END) AS high_value,
            SUM(CASE WHEN status = 'active' AND ai_keep = 1 AND obtain IN ('free','conditional') ${lpCond} THEN 1 ELSE 0 END) AS free_count,
            SUM(CASE WHEN ai_keep = 0 THEN 1 ELSE 0 END) AS rejected,
            SUM(CASE WHEN status = 'active' AND ai_keep IS NULL THEN 1 ELSE 0 END) AS pending,
            MAX(id) AS latest_id
       FROM items
      WHERE ${baseWhere.join(" AND ")}`,
    recentCutoff,
    ...baseParams,
  );

  // 交叉分面统计：
  // - 平台分布：按当前「档位 + 渠道 (+ 破史低)」统计（不按当前平台自限，方便多选）
  // - 渠道分布：按当前「档位 + 平台 (+ 破史低)」统计（不按当前渠道自限，方便多选）
  const mc = modeClause(filter.mode);
  const facetLp = lowPriceOnly && filter.mode !== "rejected" ? "AND price_signal IN ('record_low','great_deal')" : "";
  const platRows = all<{ p: string; n: number }>(
    `SELECT COALESCE(deal_platform, 'other') AS p, COUNT(*) AS n
       FROM items
      WHERE category = 'offline' ${mc} ${facetLp}
        ${activeChannels.length ? `AND COALESCE(deal_channel, 'other') IN (${activeChannels.map(() => "?").join(",")})` : ""}
      GROUP BY p`,
    ...activeChannels,
  );
  const byPlatform: Record<DealPlatform, number> = { jd: 0, taobao: 0, pdd: 0, waimai: 0, other: 0 };
  for (const r of platRows) {
    const parts = String(r.p || "other").split(",").map((x) => x.trim());
    let matchedAny = false;
    for (const part of parts) {
      if (isDealPlatform(part)) {
        byPlatform[part] += Number(r.n ?? 0);
        matchedAny = true;
      }
    }
    if (!matchedAny) byPlatform.other += Number(r.n ?? 0);
  }
  for (const p of DEAL_PLATFORMS) {
    if (typeof byPlatform[p.key] !== "number") byPlatform[p.key] = 0;
  }

  const chanRows = all<{ c: string; n: number }>(
    `SELECT COALESCE(deal_channel, 'other') AS c, COUNT(*) AS n
       FROM items
      WHERE category = 'offline' ${mc} ${facetLp}
        ${activePlatforms.length ? `AND (${activePlatforms.map(() => "(',' || COALESCE(deal_platform, 'other') || ',') LIKE ?").join(" OR ")})` : ""}
      GROUP BY c`,
    ...activePlatforms.map((p) => `%,${p},%`),
  );
  const byChannel: Record<DealChannel, number> = {
    haodan: 0,
    zhetaoke: 0,
    weibo: 0,
    coolapk: 0,
    zhuanke: 0,
    xiaodigu: 0,
    douban: 0,
    other: 0,
  };
  for (const r of chanRows) {
    const k = isDealChannel(r.c) ? r.c : "other";
    byChannel[k] += Number(r.n ?? 0);
  }
  for (const c of DEAL_CHANNELS) {
    if (typeof byChannel[c.key] !== "number") byChannel[c.key] = 0;
  }

  return {
    total: Number(row?.total ?? 0),
    kept: Number(row?.kept ?? 0),
    urgentCount: Number(row?.urgent_count ?? 0),
    urgentRecentCount: Number(row?.urgent_recent_count ?? 0),
    highCount: Number(row?.high_count ?? 0),
    dailyCount: Number(row?.daily_count ?? 0),
    lowPriceCount: Number(row?.low_price_count ?? 0),
    highValue: Number(row?.high_value ?? 0),
    freeCount: Number(row?.free_count ?? 0),
    rejected: Number(row?.rejected ?? 0),
    pending: Number(row?.pending ?? 0),
    latestId: Number(row?.latest_id ?? 0),
    pollIntervalSec: 2,
    aiReady: Boolean(s.enabled && s.baseUrl && s.model),
    model: s.model || "",
    activeProfileId: s.activeProfileId,
    autoFallbackOnError: Boolean(s.autoFallbackOnError),
    lastFailover: getLastAiFailover(),
    profiles: toPublicProfiles(s.profiles),
    byPlatform,
    byChannel,
  };
}

/** 定向使用配置好的大模型（DeepSeek 等）对「实物福利（offline）」条目执行智能筛选与星级打分。 */
export async function reviewOfflineWithAi(
  limit = 60,
  mode: "pending" | "recent" = "pending",
): Promise<{
  ok: boolean;
  scanned: number;
  kept: number;
  highValue: number;
  rejected: number;
  stats: OfflineAiStats;
  error?: string;
  failover?: AiFailoverNotice | null;
}> {
  const s = getAiSettings();
  if (!s.enabled || !s.baseUrl || !s.model) {
    return {
      ok: false,
      scanned: 0,
      kept: 0,
      highValue: 0,
      rejected: 0,
      stats: offlineAiStats(),
      error: "AI 引擎未启用或未配置模型，请先在左侧「AI 引擎」中配置",
    };
  }
  const safeLimit = Math.min(Math.max(Math.round(limit), 1), 120);
  const whereExtra = mode === "recent" ? "" : "AND ai_keep IS NULL";
  const rows = all<{
    id: number;
    source_id: string;
    url: string;
    title: string;
    summary: string | null;
    content: string | null;
  }>(
    `SELECT id, source_id, url, title, summary, content
       FROM items
      WHERE status = 'active' AND category = 'offline' ${whereExtra}
      ORDER BY COALESCE(published_at, first_seen_at) DESC
      LIMIT ?`,
    safeLimit,
  );
  if (!rows.length) {
    return { ok: true, scanned: 0, kept: 0, highValue: 0, rejected: 0, stats: offlineAiStats() };
  }

  const jobs: AiQueueJob[] = rows.map((r) => ({
    itemId: r.id,
    sourceId: r.source_id,
    url: r.url,
    title: r.title,
    summary: r.summary ?? "",
    content: r.content ?? null,
    pushOnApprove: false,
  }));
  const reviewMeta: { error?: string; failover?: AiFailoverNotice | null } = {};
  const map = await reviewFreshNow(jobs, reviewMeta);
  let kept = 0;
  let highValue = 0;
  let rejected = 0;
  for (const r of rows) {
    const applied = map.get(r.id);
    if (!applied) continue;
    if (applied.aiKeep) {
      kept += 1;
      const curQ = get<{ ai_quality: number | null }>("SELECT ai_quality FROM items WHERE id = ?", r.id)?.ai_quality ?? 0;
      if (curQ >= 4) highValue += 1;
    } else {
      rejected += 1;
    }
  }
  const appliedTotal = kept + rejected;
  if (appliedTotal === 0 && (reviewMeta.error || reviewMeta.failover)) {
    return {
      ok: false,
      scanned: rows.length,
      kept: 0,
      highValue: 0,
      rejected: 0,
      stats: offlineAiStats(),
      error: reviewMeta.failover?.message || reviewMeta.error || "AI 筛选失败",
      ...(reviewMeta.failover ? { failover: reviewMeta.failover } : {}),
    };
  }
  return {
    ok: true,
    scanned: rows.length,
    kept,
    highValue,
    rejected,
    stats: offlineAiStats(),
    ...(reviewMeta.failover ? { failover: reviewMeta.failover } : {}),
  };
}
