import type { TierResolution } from "../../shared/tier-engine.ts";
import type { AiProtocol } from "../../shared/ai-protocol.ts";

export type DealTier = "urgent" | "high" | "daily";
export type { TierResolution };

export type Item = {
  id: number;
  source_id: string;
  external_id: string;
  url: string;
  title: string;
  summary: string | null;
  author: string | null;
  category: string | null;
  kind?: string | null;
  ai_quality?: number | null;
  ai_reviewed_at?: string | null;
  deal_tier?: DealTier | null;
  tierResolution?: TierResolution | null;
  deal_platform?: string | null;
  deal_channel?: string | null;
  product_key?: string | null;
  unit_price?: number | null;
  price_unit?: string | null;
  price_platform?: string | null;
  price_signal?: "record_low" | "great_deal" | "normal" | "high" | null;
  image_url?: string | null;
  tags: string[];
  codes: string[];
  content: string | null;
  price: number | null;
  is_free: number;
  /** 获取方式：free 直接白嫖 / conditional 有条件 / lottery 抽奖 / trial 试用 / promo 推广 / paid 需付费 */
  obtain: string | null;
  matched: string[];
  blockedBy?: string | null;
  score: number;
  expires_at: string | null;
  published_at: string | null;
  pushed_at: string | null;
  read_at?: string | null;
  read: boolean;
  status: string;
  starred: boolean;
  ai: {
    keep?: boolean;
    reason?: string;
    category?: string;
    obtain?: string;
    quality?: number;
    tier?: DealTier | null;
    confidence?: number;
    model?: string;
    humanReviewed?: boolean;
    humanAction?: string;
    humanReason?: string;
    humanReviewedAt?: string;
  } | null;
  first_seen_at: string;
  last_seen_at: string;
  /** 同一福利被多少个源报道（1 = 只有这一条） */
  dupCount?: number;
  manualClassification?: { category: string | null; kind: string | null; note: string; updated_at: string } | null;
};

export type Stats = {
  totals: {
    total: number;
    active: number;
    starred: number;
    expired: number;
    withCodes: number;
    unread: number;
    last24h: number;
    blockRules: number;
    aiKept: number;
    aiRejected: number;
    cleanFree: number;
  };
  byKind?: { kind: string | null; n: number }[];
  byCategory: { category: string | null; n: number }[];
  bySource: { source_id: string; n: number }[];
  price?: { free: number; under5: number; under10: number; known: number };
  features: { ai: boolean; push: boolean; pushChannel: string };
};

export type Source = {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  builtIn?: boolean;
  interval_sec: number;
  config: Record<string, unknown>;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  items: number;
  latest_item_at: string | null;
};

export type Run = {
  id: number;
  source_id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  fetched: number;
  inserted: number;
  skipped: number;
  duration_ms: number | null;
  error: string | null;
};

export type BlockRule = {
  id: number;
  pattern: string;
  mode: "keyword" | "regex";
  scope: string;
  enabled: boolean;
  created_at: string;
  hits: number;
};

export type BlockPreset = {
  pattern: string;
  mode: "keyword" | "regex";
  scope: string;
  note: string;
};

export type Subscription = {
  id: number;
  keyword: string;
  created_at: string;
  last_hit_at: string | null;
};

export type PushTiming = "wait_ai" | "instant_first";
export type AiFallbackMode = "strict" | "rule_fallback" | "ignore_ai";
export type PushSourceMode = "all" | "include" | "exclude";
export type QuietAction = "batch" | "drop";

export type PushSettings = {
  enabled: boolean;
  pushTiming: PushTiming;
  syncPrePushLimit: number;
  pushAfterBackfill: boolean;
  aiFallbackMode: AiFallbackMode;
  onlyAiKeep: boolean;
  instantScore: number;
  batchScore: number;
  instantOnCodes: boolean;
  instantOnUrgent: boolean;
  maxPerHour: number;
  maxPerInstant: number;
  batchIntervalMin: number;
  maxPerBatch: number;
  quietEnabled: boolean;
  urgentBypassQuiet?: boolean;
  quietHours: string;
  deliverVia: "telegram" | "webhook";
  webhookUrl: string;
  webhookSecret: string;
  quietAction: QuietAction;
  timezone: string;
  maxAgeHours: number;
  langMode: "all" | "zh" | "en";
  sourceMode: PushSourceMode;
  sourceIds: string[];
  includePrice: boolean;
  includeDeadline: boolean;
  includeScore: boolean;
  includeObtain: boolean;
  includeAiReason: boolean;
  customHeader: string;
  dedupeByTitle: boolean;
  maxPrice: number | null;
  obtainModes: string[];
  kinds: string[];
  routes: PushRoute[];
  categories: string[];
  prioritizeSubscribed: boolean;
  applyToDigest: boolean;
};

export type PushRoute = {
  id: string;
  name: string;
  enabled: boolean;
  kinds: string[];
  categories: string[];
  obtainModes: string[];
  keywords: string[];
  maxPrice: number | null;
  minScore: number;
  instant: boolean;
  header?: string;
};

export type PushPreview = {
  instant: string[];
  batch: string[];
  queued: number;
  scanned: number;
  matched: number;
  rejectedBy?: Record<string, number>;
  /** 够格「即时」的总条数（不受展示条数限制） */
  instantTotal: number;
  /** 按每轮即时上限与小时额度，这一批实际能即时发出的条数 */
  sendableInstant: number;
  /** 够格「攒批」的总条数（已含被即时上限挤过来的部分） */
  batchTotal: number;
  /** 被即时上限挤进攒批队列的条数 */
  deferred: number;
  usedThisHour: number;
  caps: { maxPerInstant: number; maxPerHour: number; maxPerBatch: number; batchIntervalMin: number; budget: number };
};

export type PushPayload = {
  settings: PushSettings;
  defaults: PushSettings;
  stats: {
    pushedLastHour: number;
    pushedLast24h: number;
    totalPushed: number;
    queued: number;
    lastHourLogs: number;
    failures: number;
  };
  channel: string;
  ready: boolean;
  quiet: boolean;
};

/* --- AI 语义审核配置 --- */

import type { AiFailoverNotice, AiModelHealth, AiModelPreset, PublicAiModelProfile } from "../../shared/ai-models.ts";

export type { AiFailoverNotice, AiModelHealth, AiModelPreset, PublicAiModelProfile };

export type AiSourceMode = "all" | "exclude" | "only";

export type AiSettings = {
  enabled: boolean;
  /** 协议类型：缺省/空值沿用 Chat Completions；response 使用 Responses。 */
  protocol?: AiProtocol;
  baseUrl: string;
  /** 只在本地表单里用；服务端返回的是打码值 */
  apiKey: string;
  model: string;
  activeProfileId?: string;
  profiles?: PublicAiModelProfile[];
  presets?: AiModelPreset[];
  temperature?: number;
  maxCompletionTokens?: number;
  extraBody?: Record<string, unknown>;
  autoFallbackOnError?: boolean;
  lastFailover?: AiFailoverNotice | null;
  maxItems: number;
  batchSize: number;
  concurrency: number;
  timeoutSec: number;
  preFilterEnabled: boolean;
  customNoiseKeywords: string[];
  skipFreebieSources: boolean;
  sourceMode: AiSourceMode;
  sourceIds: string[];
  extraPrompt: string;
  /** 空字符串表示用内置默认 */
  systemPrompt: string;
learnFromFeedback: boolean;
  feedbackLimit: number;
  /** AI 语义去重总开关 */
  aiDedupEnabled: boolean;
  /** 语义去重对比窗口（小时） */
  aiDedupWindowHours: number;
  hasKey: boolean;
  keyHint: string;
  ready: boolean;
  promptIsDefault: boolean;
  defaultPrompt: string;
  reviewBeforePush?: boolean;
  syncPrePushLimit?: number;
};

export type AiStats = {
  kept: number;
  rejected: number;
  pending: number;
  queue?: { queued: number; processed: number; dropped: number; running: boolean };
  byKind?: { kind: string; n: number }[];
  byCategory: { category: string; n: number }[];
  recent: {
    id: number;
    sourceId?: string;
    title: string;
    score: number;
    keep: boolean | null;
    kind?: string;
    reason: string;
    category: string;
    obtain?: string;
    quality?: number | null;
    reviewedAt?: string;
  }[];
blockedSkipped?: number;
dedup?: {
    mergedItems: number;
    clusterCount: number;
    degraded?: { count: number; lastAt: string | null; lastReason: string | null };
  };
  lastFailover?: AiFailoverNotice | null;
  telemetry?: AiTelemetry;
};

export type AiStage = "sync" | "queue" | "backfill" | "test";

export type AiLiveEvent = {
  title: string;
  keep: boolean;
  kind: string;
  category: string;
  quality: number | null;
  reason: string;
  at: string;
};

export type AiActiveJob = {
  id: string;
  stage: AiStage;
  label: string;
  sourceId?: string;
  model: string;
  total: number;
  done: number;
  kept: number;
  rejected: number;
  failed: number;
  totalBatches: number;
  completedBatches: number;
  startedAt: string;
  recentEvents: AiLiveEvent[];
};

export type AiRunRecord = {
  id: string;
  stage: AiStage;
  label: string;
  sourceId?: string;
  model: string;
  total: number;
  reviewed: number;
  kept: number;
  rejected: number;
  skippedBlocked?: number;
  failed: number;
  durationMs: number;
  ttfbAvgMs: number | null;
  finishedAt: string;
  error?: string;
};

export type AiTelemetry = {
  active: AiActiveJob[];
  history: AiRunRecord[];
};

export type AiPayload = {
  settings: AiSettings;
  stats: AiStats;
  feedback?: {
    positive: number;
    negative: number;
    positiveSamples?: string[];
    negativeSamples?: string[];
  };
};

/* --- 数据保留策略 --- */

export type RetentionSettings = {
  itemDays: number;
  keptDays: number;
  ignoredDays: number;
  pushLogDays: number;
  digestDays: number;
  auto: boolean;
};

export type PushLogItem = {
  id: number;
  kind: string;
  item_ids: string;
  text: string;
  count: number;
  ok: number;
  error: string | null;
  created_at: string;
  /** 为什么推它：命中哪条规则、分数多少 */
  reason: string | null;
};

/* --- 今日热点 --- */

export type HotScope = "all" | "deals" | "news" | "info";
export type HotWord = { w: string; n: number; prev: number; delta: number };
export type HotBucket = { key: string; n: number; prev: number; delta: number };

export type HotTopItem = {
  id: number;
  title: string;
  url: string;
  source_id: string;
  category: string | null;
  kind: string | null;
  obtain?: string | null;
  score: number;
  quality: number | null;
  dupCount?: number;
};

export type HotReport = {
  windowHours: number;
  scope: HotScope;
  from: string;
  to: string;
  scanned: number;
  prevScanned: number;
  rawScanned?: number;
  words: HotWord[];
  categories: HotBucket[];
  kinds: HotBucket[];
  top: HotTopItem[];
  topNews?: HotTopItem[];
};

/* --- 来源质量榜 --- */

export type SourceQuality = {
  id: string;
  name: string;
  total: number;
  reviewed: number;
  kept: number;
  rejected: number;
  keepRate: number | null;
  avgQuality: number | null;
  pushed: number;
  lastRun: string | null;
  enabled: number;
  lastError: string | null;
};

/* --- AI 轻量自学习与人工干预趋势 --- */

export type AiFeedbackAction = "override_keep" | "override_reject" | "override_meta" | "confirm_ok";

export type AiLearningOverview = {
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
  dailyTrend: {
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
  }[];
  byModel: {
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
  }[];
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

export type ItemPriceComparison = {
  tracked: boolean;
  productKey: string | null;
  canonicalName: string | null;
  brand: string | null;
  unit: string | null;
  current: {
    totalPrice: number | null;
    unitPrice: number | null;
    platform: string | null;
    platformLabel: string | null;
    promoType: string | null;
    signal: "record_low" | "great_deal" | "normal" | "high" | null;
    vsAvgPct: number | null;
    vsHistLowPct: number | null;
  };
  stats: {
    sampleCount: number;
    histLowUnitPrice: number | null;
    p10UnitPrice: number | null;
    avg30dUnitPrice: number | null;
    avg90dUnitPrice: number | null;
    bestPlatform: string | null;
    bestPlatformLabel: string | null;
  };
  byPlatform: {
    platform: string;
    label: string;
    minUnitPrice: number;
    avgUnitPrice: number;
    count: number;
    latestAt: string;
  }[];
  observations: {
    id: number;
    itemId: number | null;
    platform: string;
    platformLabel: string;
    title: string;
    totalPrice: number;
    quantity: number;
    unit: string;
    unitPrice: number;
    promoType: string;
    promoLabel: string;
    isOutlier: boolean;
    observedAt: string;
  }[];
};
