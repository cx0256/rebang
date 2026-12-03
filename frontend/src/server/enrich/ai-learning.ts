/**
 * 轻量化持久化 AI 自我学习与人工干预闭环引擎（无重型 Skill、零主链路延迟开销、完全模型无关）。
 *
 * 设计要点：
 * 1. 持久化存储：人工纠偏永久落入 SQLite `ai_feedback_memory`，脱离 `items` 过期清理周期；
 * 2. 零延迟推理：审核主路径仅做 <1ms 本地索引召回（定长 Top-6 同源/同类纠偏 + ≤250字压缩偏好铁律）；
 * 3. 模型无关记忆：所有纠偏与压缩规则使用规范化结构，无论切换 DeepSeek / TeleAI 星辰 / Qwen / GPT 均无缝复用；
 * 4. 后台异步自进化：累计足够新纠偏后在空闲后台自动蒸馏更新偏好摘要，支持历史版本一键回退；
 * 5. 量化追踪：按天、按模型记录审核量、人工干预率与一次通过率，直观衡量人工介入比例下降趋势。
 */
import { all, get, run, tx } from "../db.ts";
import { CATEGORY_LABEL, isCategory, isContentKind, type ContentKind } from "../../shared/taxonomy.ts";
import { DEAL_TIER_META, isDealTier, type DealTier } from "../../shared/deal-tier.ts";
import { normalizeModelId } from "./ai-normalizer.ts";
import { buildCrowdTrendDigest } from "../tier-engine.ts";

export type FeedbackAction = "override_keep" | "override_reject" | "override_meta" | "confirm_ok";

export type FeedbackMemoryRow = {
  id: number;
  item_id: number | null;
  source_id: string;
  category: string;
  title: string;
  summary_excerpt: string;
  feedback_type: FeedbackAction | "star";
  ai_model: string;
  ai_keep: number | null;
  ai_kind: string | null;
  ai_category: string | null;
  ai_quality: number | null;
  human_keep: number;
  human_kind: string | null;
  human_category: string | null;
  human_quality: number | null;
  human_tier: string | null;
  reason: string;
  weight: number;
  digested: number;
  created_at: string;
};

export type LearnedDigestRow = {
  version: number;
  content: string;
  rules_json: string;
  feedback_count: number;
  source_model: string;
  active: number;
  created_at: string;
};

export type DailyMetricPoint = {
  day: string;
  totalReviewed: number;
  needsReview: number;
  humanOverrides: number;
  humanConfirms: number;
  humanInterventions: number;
  interventionRate: number;
  overrideRate: number;
  firstPassRate: number;
  avgBatchMs: number;
};

export type ModelPerfRow = {
  model: string;
  totalReviewed: number;
  needsReview: number;
  humanOverrides: number;
  overrideFalseReject: number;
  overrideFalseKeep: number;
  overrideMeta: number;
  overrideRate: number;
  firstPassRate: number;
  avgBatchMs: number;
};

export type LearningOverview = {
  summary: {
    totalReviewed14d: number;
    totalOverrides14d: number;
    totalConfirms14d: number;
    current7dInterventionRate: number;
    prev7dInterventionRate: number;
    interventionDeltaPct: number;
    aiFirstPassRate: number;
    pendingReviewCount: number;
    memoryCount: number;
    undigestedCount: number;
    autoDistillThreshold: number;
  };
  dailyTrend: DailyMetricPoint[];
  byModel: ModelPerfRow[];
  activeDigest: {
    version: number;
    content: string;
    rules: string[];
    feedbackCount: number;
    sourceModel: string;
    createdAt: string;
  } | null;
  digestHistory: {
    version: number;
    content: string;
    rules: string[];
    feedbackCount: number;
    sourceModel: string;
    active: boolean;
    createdAt: string;
  }[];
  memories: {
    id: number;
    itemId: number | null;
    sourceId: string;
    category: string;
    title: string;
    feedbackType: string;
    aiModel: string;
    aiKeep: boolean | null;
    humanKeep: boolean;
    humanCategory: string | null;
    humanQuality: number | null;
    reason: string;
    weight: number;
    digested: boolean;
    createdAt: string;
  }[];
};

export const AUTO_DISTILL_THRESHOLD = 8;

let cachedDigest: LearnedDigestRow | null | undefined = undefined;
let distilling = false;

function invalidateDigestCache(): void {
  cachedDigest = undefined;
}

function todayKey(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  // 使用本地日期（YYYY-MM-DD）便于按自然日观察趋势
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getActiveLearnedDigest(): LearnedDigestRow | null {
  if (cachedDigest !== undefined) return cachedDigest;
  try {
    const row = get<LearnedDigestRow>(
      "SELECT version, content, rules_json, feedback_count, source_model, active, created_at FROM ai_learned_digest WHERE active = 1 ORDER BY version DESC LIMIT 1",
    );
    cachedDigest = row ?? null;
  } catch {
    cachedDigest = null;
  }
  return cachedDigest;
}

/**
 * 推理前 <1ms SQLite 精准召回：优先取同 source_id / 同 category 的高权重人工纠偏样本，
 * 严格限制条数与字数（默认最多 6 条），确保不拖慢任何模型的响应速度。
 */
export function recallFeedbackForBatch(context: {
  sourceIds?: string[];
  categories?: string[];
  limit?: number;
}): FeedbackMemoryRow[] {
  const limit = Math.min(Math.max(Math.round(context.limit ?? 6), 1), 12);
  try {
    const rows = all<FeedbackMemoryRow>(
      `SELECT id, item_id, source_id, category, title, summary_excerpt, feedback_type,
              ai_model, ai_keep, ai_kind, ai_category, ai_quality,
              human_keep, human_kind, human_category, human_quality, human_tier,
              reason, weight, digested, created_at
         FROM ai_feedback_memory
        WHERE feedback_type != 'confirm_ok' AND weight >= 0.4
        ORDER BY created_at DESC
        LIMIT 80`,
    );
    if (!rows.length) return [];

    const srcSet = new Set((context.sourceIds ?? []).filter(Boolean));
    const catSet = new Set((context.categories ?? []).filter(Boolean));
    const now = Date.now();

    const scored = rows.map((r) => {
      const ageDays = Math.max(0, (now - Date.parse(r.created_at)) / 86_400_000);
      // 半衰期约 30 天的温和衰减：新经验优先，但高价值纠偏长期有效
      const recency = 1 / (1 + ageDays / 30);
      const sourceBonus = srcSet.has(r.source_id) ? 1.8 : 1.0;
      const catBonus = catSet.has(r.category) || (r.human_category && catSet.has(r.human_category)) ? 1.4 : 1.0;
      const undigestedBonus = r.digested === 0 ? 1.25 : 1.0;
      return { row: r, score: r.weight * recency * sourceBonus * catBonus * undigestedBonus };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.row);
  } catch {
    return [];
  }
}

/** 构造模型无关、定长精简的自学习提示段（总计严格控制在 ~500 字以内，零延迟退化）。 */
export function buildSelfLearningPromptSection(context: {
  sourceIds?: string[];
  categories?: string[];
  limit?: number;
}): string {
  const parts: string[] = [];

  // 1) 后台沉淀的定长「个人偏好铁律」（≤250字）
  const digest = getActiveLearnedDigest();
  if (digest?.content?.trim()) {
    parts.push("已沉淀的个人审核偏好（请优先遵循，与主口径冲突时以此为准）：");
    parts.push(digest.content.trim().slice(0, 320));
  }

  // 2) 同源/同类高精度人工纠偏对比例（最多 6 条）
  const recalled = recallFeedbackForBatch({
    sourceIds: context.sourceIds,
    categories: context.categories,
    limit: context.limit ?? 6,
  });
  if (recalled.length) {
    parts.push("近期人工纠偏错题本（同类条目必须按人工终判处理）：");
    for (const r of recalled) {
      const title = r.title.replace(/\s+/g, " ").trim().slice(0, 48);
      const catLabel = CATEGORY_LABEL[(r.human_category ?? r.category) as keyof typeof CATEGORY_LABEL] ?? (r.human_category ?? r.category);
      const tierNote = isDealTier(r.human_tier) ? `,级别=${r.human_tier}(${DEAL_TIER_META[r.human_tier].shortLabel})` : "";
      const verdictDesc =
        r.feedback_type === "override_keep"
          ? `AI误拦→应保留(keep=true,分类=${catLabel}${tierNote}${r.human_quality ? `,${r.human_quality}★` : ""})`
          : r.feedback_type === "override_reject"
            ? "AI误放→应拦截(keep=false,kind=noise)"
            : `分级/分类改判→keep=${r.human_keep === 1},分类=${catLabel}${tierNote}${r.human_quality ? `,${r.human_quality}★` : ""}`;
      const why = r.reason.trim() ? `，依据：${r.reason.trim().slice(0, 28)}` : "";
      parts.push(`- 「${title}」：${verdictDesc}${why}`);
    }
  }

  return parts.join("\n");
}

/** O(1) 记录每批 AI 审核的吞吐、耗时与待复核占比（按天、按模型、按来源汇总）。 */
export function recordAiAuditMetrics(params: {
  model: string;
  sourceId?: string;
  reviewedCount: number;
  needsReviewCount: number;
  batchMs: number;
}): void {
  if (params.reviewedCount <= 0) return;
  const day = todayKey();
  const model = normalizeModelId(params.model);
  const sourceId = (params.sourceId ?? "all").trim() || "all";
  const autoPassed = Math.max(0, params.reviewedCount - params.needsReviewCount);
  const now = new Date().toISOString();
  try {
    run(
      `INSERT INTO ai_audit_daily_metrics
         (day, model, source_id, total_reviewed, auto_passed, needs_review_count, total_batch_ms, batch_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(day, model, source_id) DO UPDATE SET
         total_reviewed     = total_reviewed + excluded.total_reviewed,
         auto_passed        = auto_passed + excluded.auto_passed,
         needs_review_count = needs_review_count + excluded.needs_review_count,
         total_batch_ms     = total_batch_ms + excluded.total_batch_ms,
         batch_count        = batch_count + 1,
         updated_at         = excluded.updated_at`,
      day,
      model,
      sourceId,
      params.reviewedCount,
      autoPassed,
      params.needsReviewCount,
      Math.max(0, Math.round(params.batchMs)),
      now,
    );
  } catch {
    /* 指标写入失败不影响审核主流程 */
  }
}

/**
 * 模型无关的自适应抽检分流：
 * - 成熟来源+成熟模型（近 14 天审核 >= 30 且人工推翻率 < 2%）：只把极低信心(<=1)或硬证据缺失的送待复核；
 * - 新模型/推翻率偏高(>8%)：把低信心(<=2)条目送待复核，随准确度上升自动收敛，逐步降低人工干预比例。
 */
export function shouldAdaptiveQueueReview(params: {
  model: string;
  sourceId: string;
  confidence: number;
  keep: boolean;
  quality: number | null;
  hasManualOverride: boolean;
  baseNeedsReview: boolean;
}): boolean {
  if (params.hasManualOverride) return false;
  if (params.baseNeedsReview) return true;
  // 线报酷 / 折淘客群等高频快消流：除非模型明确极低信心(<=1)且建议保留，否则不阻塞主列表
  if (params.sourceId === "xianbao-fun" || params.sourceId === "zhetaoke-qun") {
    return params.confidence <= 1 && params.keep;
  }
  try {
    const cutoff = todayKey(new Date(Date.now() - 14 * 86_400_000).toISOString());
    const row = get<{ total: number | null; overrides: number | null }>(
      `SELECT SUM(total_reviewed) AS total, SUM(human_overrides) AS overrides
         FROM ai_audit_daily_metrics
        WHERE day >= ? AND model = ?`,
      cutoff,
      normalizeModelId(params.model),
    );
    const total = row?.total ?? 0;
    const overrides = row?.overrides ?? 0;
    const overrideRate = total > 0 ? overrides / total : 0;

    // 成熟稳态：大幅收紧复核门槛，人工干预自然趋近于 0
    if (total >= 30 && overrideRate < 0.02) {
      return params.confidence <= 1;
    }
    // 新模型或近期推翻率较高：对低信心保留条目触发少量抽检
    if (total >= 10 && overrideRate > 0.08) {
      return params.confidence <= 2 || (params.keep && params.quality === 3 && params.confidence <= 3);
    }
  } catch {
    /* ignore */
  }
  return params.confidence <= 2 && params.keep;
}

/**
 * 记录一次显式人工审核/纠偏反馈（彻底区分于「普通已读/过期关闭」），
 * 立即更新条目状态与当日指标，并在后台累计达到阈值时异步压缩个人偏好摘要。
 */
export function recordHumanFeedback(
  input: {
    itemId: number;
    action: FeedbackAction;
    reason?: string;
    category?: string;
    kind?: ContentKind;
    quality?: number;
    tier?: DealTier;
  },
  onAutoDistill?: () => void,
): {
  ok: boolean;
  error?: string;
  memoryId?: number;
  undigestedCount?: number;
  autoDistillTriggered?: boolean;
} {
  const item = get<{
    id: number;
    source_id: string;
    title: string;
    summary: string | null;
    category: string | null;
    kind: string | null;
    ai_keep: number | null;
    ai_quality: number | null;
    deal_tier: string | null;
    ai: string | null;
    ai_model: string | null;
    status: string;
  }>(
    "SELECT id, source_id, title, summary, category, kind, ai_keep, ai_quality, deal_tier, ai, ai_model, status FROM items WHERE id = ?",
    input.itemId,
  );
  if (!item) return { ok: false, error: "未找到对应条目" };

  let parsedAi: Record<string, unknown> = {};
  if (item.ai) {
    try {
      const p = JSON.parse(item.ai);
      if (p && typeof p === "object" && !Array.isArray(p)) parsedAi = p as Record<string, unknown>;
    } catch {
      /* ignore */
    }
  }

  const aiModel = normalizeModelId(item.ai_model || String(parsedAi.model ?? "unknown"));
  const aiKeep = item.ai_keep !== null ? item.ai_keep : typeof parsedAi.keep === "boolean" ? (parsedAi.keep ? 1 : 0) : null;
  const aiKind = item.kind ?? (typeof parsedAi.kind === "string" ? parsedAi.kind : null);
  const aiCategory = item.category ?? (typeof parsedAi.category === "string" ? parsedAi.category : "other");
  const aiQuality = item.ai_quality ?? (typeof parsedAi.quality === "number" ? parsedAi.quality : null);

  let humanKeep = aiKeep === 0 ? 0 : 1;
  let humanKind: ContentKind = isContentKind(input.kind)
    ? input.kind
    : isContentKind(aiKind)
      ? aiKind
      : "freebie";
  let humanCategory = input.category && isCategory(input.category) ? input.category : (aiCategory || "other");
  let humanQuality =
    typeof input.quality === "number" && Number.isFinite(input.quality)
      ? Math.min(5, Math.max(1, Math.round(input.quality)))
      : aiQuality;
  let humanTier: DealTier | null = isDealTier(input.tier)
    ? input.tier
    : isDealTier(item.deal_tier)
      ? item.deal_tier
      : null;
  let nextStatus = item.status;

  if (input.action === "override_keep") {
    humanKeep = 1;
    if (humanKind === "noise") humanKind = humanCategory === "opensource" ? "opensource" : "freebie";
    if (!humanTier) humanTier = "high";
    if (!humanQuality || humanQuality < 3) humanQuality = humanTier === "urgent" ? 5 : humanTier === "high" ? 4 : 3;
    nextStatus = "active";
  } else if (input.action === "override_reject") {
    humanKeep = 0;
    humanKind = "noise";
    humanQuality = 1;
    humanTier = null;
    nextStatus = "ignored";
  } else if (input.action === "override_meta") {
    humanKeep = humanKind === "noise" ? 0 : 1;
    if (humanKeep && isDealTier(input.tier)) {
      humanTier = input.tier;
      if (input.quality === undefined) {
        humanQuality = input.tier === "urgent" ? 5 : input.tier === "high" ? 4 : 3;
      }
    }
    if (!humanKeep) humanTier = null;
    nextStatus = humanKeep ? "active" : "ignored";
  } else if (input.action === "confirm_ok") {
    humanKeep = aiKeep === 0 ? 0 : 1;
    if (humanKeep && !humanTier) humanTier = (humanQuality ?? 3) >= 4 ? "high" : "daily";
    nextStatus = humanKeep ? "active" : "ignored";
  }

  const reason = String(input.reason ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  const weight = input.action === "confirm_ok" ? 0.3 : 1.0;
  const now = new Date().toISOString();
  const day = todayKey(now);
  const summaryExcerpt = (item.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 160);

  let memoryId = 0;
  tx(() => {
    // 1) 更新条目终判状态，退出待复核队列
    const nextAiObj = {
      ...parsedAi,
      keep: humanKeep === 1,
      kind: humanKind,
      category: humanCategory,
      ...(humanQuality !== null ? { quality: humanQuality } : {}),
      tier: humanTier,
      humanReviewed: true,
      humanAction: input.action,
      humanReviewedAt: now,
      ...(reason ? { humanReason: reason } : {}),
    };
    run(
      `UPDATE items
          SET ai = ?,
              ai_keep = ?,
              kind = ?,
              category = ?,
              ai_quality = COALESCE(?, ai_quality),
              deal_tier = ?,
              status = ?,
              ai_reviewed_at = ?
        WHERE id = ?`,
      JSON.stringify(nextAiObj),
      humanKeep,
      humanKind,
      humanCategory,
      humanQuality,
      humanTier,
      nextStatus,
      now,
      item.id,
    );

    // 同步清理或更新管理员单条默认档位覆盖，避免误放拦截后再放行到指定档位时被旧覆盖干扰
    if (input.action === "override_reject") {
      run("DELETE FROM admin_tier_overrides WHERE item_id = ?", item.id);
    } else if (input.action === "override_keep" && isDealTier(input.tier)) {
      run(
        `INSERT INTO admin_tier_overrides (item_id, tier, note, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET
           tier = excluded.tier,
           note = excluded.note,
           updated_at = excluded.updated_at`,
        item.id,
        input.tier,
        reason || "误杀放行定档",
        now,
      );
    }

    // 若属于人工分类/形态改判，同步写入 item_classification_overrides 防止后续重审覆盖
    if (input.action === "override_meta" || input.action === "override_keep") {
      run(
        `INSERT INTO item_classification_overrides (item_id, category, kind, note, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET
           category = excluded.category,
           kind = excluded.kind,
           note = excluded.note,
           updated_at = excluded.updated_at`,
        item.id,
        humanCategory,
        humanKind,
        reason || "人工纠偏",
        now,
      );
    }

    // 2) 持久化写入 ai_feedback_memory（同一条目重复纠偏则覆盖最新终判）
    const existingFb = get<{ id: number }>("SELECT id FROM ai_feedback_memory WHERE item_id = ? ORDER BY id DESC LIMIT 1", item.id);
    if (existingFb) {
      run(
        `UPDATE ai_feedback_memory
            SET feedback_type = ?, human_keep = ?, human_kind = ?, human_category = ?, human_quality = ?, human_tier = ?,
                reason = ?, weight = ?, digested = 0, created_at = ?
          WHERE id = ?`,
        input.action,
        humanKeep,
        humanKind,
        humanCategory,
        humanQuality,
        humanTier,
        reason,
        weight,
        now,
        existingFb.id,
      );
      memoryId = existingFb.id;
    } else {
      const ins = run(
        `INSERT INTO ai_feedback_memory
           (item_id, source_id, category, title, summary_excerpt, feedback_type,
            ai_model, ai_keep, ai_kind, ai_category, ai_quality,
            human_keep, human_kind, human_category, human_quality, human_tier,
            reason, weight, digested, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        item.id,
        item.source_id,
        aiCategory || "other",
        item.title.slice(0, 140),
        summaryExcerpt,
        input.action,
        aiModel,
        aiKeep,
        aiKind,
        aiCategory,
        aiQuality,
        humanKeep,
        humanKind,
        humanCategory,
        humanQuality,
        humanTier,
        reason,
        weight,
        now,
      );
      memoryId = Number(ins.lastInsertRowid);
    }

    // 3) 更新当日人工干预统计（按模型维度归因，用于衡量人工干预比例下降趋势与横向对比模型表现）
    const isOverride = input.action !== "confirm_ok";
    const incOverride = isOverride ? 1 : 0;
    const incConfirm = isOverride ? 0 : 1;
    const incFalseReject = input.action === "override_keep" ? 1 : 0;
    const incFalseKeep = input.action === "override_reject" ? 1 : 0;
    const incMeta = input.action === "override_meta" ? 1 : 0;

    run(
      `INSERT INTO ai_audit_daily_metrics
         (day, model, source_id, human_overrides, human_confirms, override_false_reject, override_false_keep, override_meta, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day, model, source_id) DO UPDATE SET
         human_overrides       = human_overrides + excluded.human_overrides,
         human_confirms        = human_confirms + excluded.human_confirms,
         override_false_reject = override_false_reject + excluded.override_false_reject,
         override_false_keep   = override_false_keep + excluded.override_false_keep,
         override_meta         = override_meta + excluded.override_meta,
         updated_at            = excluded.updated_at`,
      day,
      aiModel,
      item.source_id || "all",
      incOverride,
      incConfirm,
      incFalseReject,
      incFalseKeep,
      incMeta,
      now,
    );
  });

  const undigested =
    get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ai_feedback_memory WHERE digested = 0 AND weight >= 0.8 AND feedback_type != 'confirm_ok'",
    )?.n ?? 0;

  let autoDistillTriggered = false;
  if (undigested >= AUTO_DISTILL_THRESHOLD && onAutoDistill && !distilling) {
    autoDistillTriggered = true;
    setImmediate(() => {
      try {
        onAutoDistill();
      } catch {
        /* ignore */
      }
    });
  }

  return { ok: true, memoryId, undigestedCount: undigested, autoDistillTriggered };
}

export function deleteFeedbackMemory(id: number): boolean {
  const res = run("DELETE FROM ai_feedback_memory WHERE id = ?", id);
  return Number(res.changes) > 0;
}

/** 写入新的压缩偏好摘要版本（可来自后台 AI 蒸馏或人工手动编辑）。 */
export function saveLearnedDigestVersion(params: {
  rules: string[];
  feedbackCount: number;
  sourceModel: string;
  markFeedbackIdsDigested?: number[];
}): LearnedDigestRow {
  const cleanedRules = params.rules
    .map((r) => r.replace(/^[\d.\-*•\s]+/, "").replace(/[\r\n]+/g, " ").trim().slice(0, 48))
    .filter(Boolean)
    .slice(0, 8);
  const content = cleanedRules.map((r, i) => `${i + 1}. ${r}`).join("\n");
  const now = new Date().toISOString();

  let insertedVersion = 0;
  tx(() => {
    run("UPDATE ai_learned_digest SET active = 0 WHERE active = 1");
    const ins = run(
      `INSERT INTO ai_learned_digest (content, rules_json, feedback_count, source_model, active, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
      content,
      JSON.stringify(cleanedRules),
      params.feedbackCount,
      normalizeModelId(params.sourceModel),
      now,
    );
    insertedVersion = Number(ins.lastInsertRowid);
    if (params.markFeedbackIdsDigested?.length) {
      const ph = params.markFeedbackIdsDigested.map(() => "?").join(",");
      run(`UPDATE ai_feedback_memory SET digested = 1 WHERE id IN (${ph})`, ...params.markFeedbackIdsDigested);
    }
  });
  invalidateDigestCache();
  return get<LearnedDigestRow>(
    "SELECT version, content, rules_json, feedback_count, source_model, active, created_at FROM ai_learned_digest WHERE version = ?",
    insertedVersion,
  )!;
}

export function rollbackLearnedDigest(version: number): { ok: boolean; error?: string; active?: LearnedDigestRow } {
  const target = get<LearnedDigestRow>(
    "SELECT version, content, rules_json, feedback_count, source_model, active, created_at FROM ai_learned_digest WHERE version = ?",
    version,
  );
  if (!target) return { ok: false, error: `未找到版本 v${version}` };
  tx(() => {
    run("UPDATE ai_learned_digest SET active = 0 WHERE active = 1");
    run("UPDATE ai_learned_digest SET active = 1 WHERE version = ?", version);
  });
  invalidateDigestCache();
  return { ok: true, active: { ...target, active: 1 } };
}

export function clearActiveLearnedDigest(): void {
  run("UPDATE ai_learned_digest SET active = 0 WHERE active = 1");
  invalidateDigestCache();
}

/** 后台异步自我蒸馏：使用当前激活的任意大模型，把累计的人工纠偏压缩成 ≤6 条精炼铁律（≤250字）。 */
export async function distillLearnedDigestWithModel(caller: (prompt: string) => Promise<{ text: string; model: string }>): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  version?: number;
  rules?: string[];
}> {
  if (distilling) return { ok: false, error: "正在执行经验总结，请稍候" };
  distilling = true;
  try {
    const feedbacks = all<FeedbackMemoryRow>(
      `SELECT id, item_id, source_id, category, title, summary_excerpt, feedback_type,
              ai_model, ai_keep, ai_kind, ai_category, ai_quality,
              human_keep, human_kind, human_category, human_quality, human_tier,
              reason, weight, digested, created_at
         FROM ai_feedback_memory
        WHERE feedback_type != 'confirm_ok' AND weight >= 0.8
        ORDER BY digested ASC, created_at DESC
        LIMIT 30`,
    );
    if (!feedbacks.length) {
      return { ok: true, skipped: true, error: "暂无可总结的人工纠偏记录" };
    }

    const prevDigest = getActiveLearnedDigest();
    const lines = feedbacks.map((f, idx) => {
      const tierStr = isDealTier(f.human_tier) ? `,级别:${f.human_tier}(${DEAL_TIER_META[f.human_tier].shortLabel})` : "";
      const action =
        f.feedback_type === "override_keep"
          ? `AI误拦→人工保留${tierStr}`
          : f.feedback_type === "override_reject"
            ? "AI误放→人工拦截"
            : `AI改判→分类:${f.human_category ?? f.category}${tierStr},星级:${f.human_quality ?? "-"}`;
      return `${idx + 1}. [${f.source_id}/${f.category}] 「${f.title.slice(0, 60)}」 => ${action}${f.reason ? `（理由：${f.reason}）` : ""}`;
    });

    const crowdDigest = buildCrowdTrendDigest(168);
    const crowdSection = crowdDigest.summaryLines.length
      ? `\n【近7天群体行为统计趋势（经时间衰减/地域隔离/可信度加权，仅作辅助参考；与管理员人工纠偏冲突时以人工纠偏为准，地域限定优惠不得跨区误杀）】\n${crowdDigest.summaryLines.map((l) => `- ${l}`).join("\n")}`
      : "";

    const prompt = [
      "你是审核规则提炼助手。请根据用户的历史人工纠偏记录，合并现有规则并结合群体行为统计趋势，提炼出最多 6 条最精炼、可执行、跨模型通用的个人审核偏好规则。",
      "要求：",
      "1. 每条规则不超过 32 个汉字，总字数不超过 220 字，直奔主题（如「线报酷满减凑单无明显低价判 noise」「外卖无门槛红包一律保留并给 4★+」）；",
      "2. 合并重复或相近的案例，剔除只针对某一条目的一次性特例；地域限定漏洞可标注适用地区但不要一刀切拒收；",
      "3. 只输出纯 JSON 字符串数组，例如 [\"规则1\", \"规则2\"]，不要输出任何额外解释。",
      prevDigest?.content ? `\n【上一版偏好规则】\n${prevDigest.content}` : "",
      crowdSection,
      `\n【近期人工纠偏记录（共 ${feedbacks.length} 条）】\n${lines.join("\n")}`,
    ].join("\n");

    const { text, model } = await caller(prompt);
    const cleaned = text
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
      .replace(/```(?:json)?\s*([\s\S]*?)```/gi, "$1")
      .trim();

    let parsedRules: string[] = [];
    const arrMatch = /\[[\s\S]*\]/.exec(cleaned)?.[0];
    if (arrMatch) {
      try {
        const arr = JSON.parse(arrMatch.replace(/,\s*([}\]])/g, "$1")) as unknown;
        if (Array.isArray(arr)) {
          parsedRules = arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
        }
      } catch {
        /* fallback below */
      }
    }
    if (!parsedRules.length) {
      parsedRules = cleaned
        .split(/\r?\n/)
        .map((l) => l.replace(/^[\d.\-*•\s"']+/, "").replace(/["',]+$/, "").trim())
        .filter((l) => l.length >= 4 && l.length <= 60)
        .slice(0, 6);
    }
    if (!parsedRules.length) {
      return { ok: false, error: "模型未返回可解析的规则列表" };
    }

    const undigestedIds = feedbacks.filter((f) => f.digested === 0).map((f) => f.id);
    const saved = saveLearnedDigestVersion({
      rules: parsedRules,
      feedbackCount: feedbacks.length,
      sourceModel: model,
      markFeedbackIdsDigested: undigestedIds,
    });
    const rules = (() => {
      try {
        return JSON.parse(saved.rules_json) as string[];
      } catch {
        return parsedRules;
      }
    })();
    return { ok: true, version: saved.version, rules };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    distilling = false;
  }
}

/** 获取完整的自学习与人工干预下降趋势看板数据。 */
export function getLearningOverview(days = 14): LearningOverview {
  const span = Math.min(Math.max(Math.round(days), 7), 60);
  const cutoff = todayKey(new Date(Date.now() - (span - 1) * 86_400_000).toISOString());

  const dailyRows = all<{
    day: string;
    total_reviewed: number;
    needs_review_count: number;
    human_overrides: number;
    human_confirms: number;
    total_batch_ms: number;
    batch_count: number;
  }>(
    `SELECT day,
            SUM(total_reviewed) AS total_reviewed,
            SUM(needs_review_count) AS needs_review_count,
            SUM(human_overrides) AS human_overrides,
            SUM(human_confirms) AS human_confirms,
            SUM(total_batch_ms) AS total_batch_ms,
            SUM(batch_count) AS batch_count
       FROM ai_audit_daily_metrics
      WHERE day >= ?
      GROUP BY day
      ORDER BY day ASC`,
    cutoff,
  );

  const byDayMap = new Map(dailyRows.map((r) => [r.day, r]));
  const dailyTrend: DailyMetricPoint[] = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const day = todayKey(new Date(Date.now() - i * 86_400_000).toISOString());
    const r = byDayMap.get(day);
    const totalReviewed = r?.total_reviewed ?? 0;
    const needsReview = r?.needs_review_count ?? 0;
    const humanOverrides = r?.human_overrides ?? 0;
    const humanConfirms = r?.human_confirms ?? 0;
    const humanInterventions = humanOverrides + humanConfirms;
    const denom = Math.max(totalReviewed, humanInterventions);
    dailyTrend.push({
      day,
      totalReviewed,
      needsReview,
      humanOverrides,
      humanConfirms,
      humanInterventions,
      interventionRate: denom > 0 ? Math.round((humanInterventions / denom) * 1000) / 10 : 0,
      overrideRate: denom > 0 ? Math.round((humanOverrides / denom) * 1000) / 10 : 0,
      firstPassRate: denom > 0 ? Math.round((1 - humanOverrides / denom) * 1000) / 10 : 100,
      avgBatchMs: r && r.batch_count > 0 ? Math.round(r.total_batch_ms / r.batch_count) : 0,
    });
  }

  // 计算近 7 天 vs 前 7 天的人工干预率变化
  const recent7 = dailyTrend.slice(-7);
  const prev7 = dailyTrend.slice(-14, -7);
  const rateOf = (arr: DailyMetricPoint[]) => {
    const rev = arr.reduce((s, x) => s + x.totalReviewed, 0);
    const inv = arr.reduce((s, x) => s + x.humanInterventions, 0);
    const denom = Math.max(rev, inv);
    return denom > 0 ? Math.round((inv / denom) * 1000) / 10 : 0;
  };
  const current7dInterventionRate = rateOf(recent7);
  const prev7dInterventionRate = rateOf(prev7);
  const interventionDeltaPct = Math.round((current7dInterventionRate - prev7dInterventionRate) * 10) / 10;

  const totalReviewed14d = dailyTrend.reduce((s, x) => s + x.totalReviewed, 0);
  const totalOverrides14d = dailyTrend.reduce((s, x) => s + x.humanOverrides, 0);
  const totalConfirms14d = dailyTrend.reduce((s, x) => s + x.humanConfirms, 0);
  const denom14 = Math.max(totalReviewed14d, totalOverrides14d);
  const aiFirstPassRate = denom14 > 0 ? Math.round((1 - totalOverrides14d / denom14) * 1000) / 10 : 100;

  const modelRows = all<{
    model: string;
    total_reviewed: number;
    needs_review_count: number;
    human_overrides: number;
    override_false_reject: number;
    override_false_keep: number;
    override_meta: number;
    total_batch_ms: number;
    batch_count: number;
  }>(
    `SELECT model,
            SUM(total_reviewed) AS total_reviewed,
            SUM(needs_review_count) AS needs_review_count,
            SUM(human_overrides) AS human_overrides,
            SUM(override_false_reject) AS override_false_reject,
            SUM(override_false_keep) AS override_false_keep,
            SUM(override_meta) AS override_meta,
            SUM(total_batch_ms) AS total_batch_ms,
            SUM(batch_count) AS batch_count
       FROM ai_audit_daily_metrics
      WHERE day >= ?
      GROUP BY model
      ORDER BY total_reviewed DESC, human_overrides DESC`,
    cutoff,
  );

  const byModel: ModelPerfRow[] = modelRows.map((r) => {
    const denom = Math.max(r.total_reviewed, r.human_overrides);
    return {
      model: r.model,
      totalReviewed: r.total_reviewed,
      needsReview: r.needs_review_count,
      humanOverrides: r.human_overrides,
      overrideFalseReject: r.override_false_reject,
      overrideFalseKeep: r.override_false_keep,
      overrideMeta: r.override_meta,
      overrideRate: denom > 0 ? Math.round((r.human_overrides / denom) * 1000) / 10 : 0,
      firstPassRate: denom > 0 ? Math.round((1 - r.human_overrides / denom) * 1000) / 10 : 100,
      avgBatchMs: r.batch_count > 0 ? Math.round(r.total_batch_ms / r.batch_count) : 0,
    };
  });

  const digestRows = all<LearnedDigestRow>(
    "SELECT version, content, rules_json, feedback_count, source_model, active, created_at FROM ai_learned_digest ORDER BY version DESC LIMIT 8",
  );
  const parseRules = (raw: string): string[] => {
    try {
      const a = JSON.parse(raw);
      return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const digestHistory = digestRows.map((d) => ({
    version: d.version,
    content: d.content,
    rules: parseRules(d.rules_json),
    feedbackCount: d.feedback_count,
    sourceModel: d.source_model,
    active: d.active === 1,
    createdAt: d.created_at,
  }));
  const activeDigestRow = digestHistory.find((d) => d.active) ?? null;

  const memories = all<FeedbackMemoryRow>(
    `SELECT id, item_id, source_id, category, title, summary_excerpt, feedback_type,
            ai_model, ai_keep, ai_kind, ai_category, ai_quality,
            human_keep, human_kind, human_category, human_quality,
            reason, weight, digested, created_at
       FROM ai_feedback_memory
      ORDER BY created_at DESC
      LIMIT 30`,
  ).map((m) => ({
    id: m.id,
    itemId: m.item_id,
    sourceId: m.source_id,
    category: m.category,
    title: m.title,
    feedbackType: m.feedback_type,
    aiModel: m.ai_model,
    aiKeep: m.ai_keep === null ? null : m.ai_keep === 1,
    humanKeep: m.human_keep === 1,
    humanCategory: m.human_category,
    humanQuality: m.human_quality,
    reason: m.reason,
    weight: m.weight,
    digested: m.digested === 1,
    createdAt: m.created_at,
  }));

  const pendingReviewCount = get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE status = 'review'")?.n ?? 0;
  const memoryCount = get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_feedback_memory")?.n ?? 0;
  const undigestedCount =
    get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ai_feedback_memory WHERE digested = 0 AND weight >= 0.8 AND feedback_type != 'confirm_ok'",
    )?.n ?? 0;

  return {
    summary: {
      totalReviewed14d,
      totalOverrides14d,
      totalConfirms14d,
      current7dInterventionRate,
      prev7dInterventionRate,
      interventionDeltaPct,
      aiFirstPassRate,
      pendingReviewCount,
      memoryCount,
      undigestedCount,
      autoDistillThreshold: AUTO_DISTILL_THRESHOLD,
    },
    dailyTrend,
    byModel,
    activeDigest: activeDigestRow
      ? {
          version: activeDigestRow.version,
          content: activeDigestRow.content,
          rules: activeDigestRow.rules,
          feedbackCount: activeDigestRow.feedbackCount,
          sourceModel: activeDigestRow.sourceModel,
          createdAt: activeDigestRow.createdAt,
        }
      : null,
    digestHistory,
    memories,
  };
}
