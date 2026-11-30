/**
 * 模型无关的 AI 审核输出规范化与容错适配层（Model-Agnostic Verdict Normalizer）。
 *
 * 为什么必须有这一层：
 * 不同厂商与参数规模的模型（DeepSeek、中国电信 TeleAI 星辰 Xing4.1 / Xing4.0 / TeleChat3、
 * Qwen、GPT、Gemini、本地模型等）在严格 JSON 遵循、思考标签泄露、字段类型、评分刻度、
 * 索引偏移以及置信度表达上存在显著差异。
 *
 * 本模块在推理结果落库前做统一的确定性清洗（纯内存 < 0.2ms，零额外 LLM 调用）：
 * 1. 剥离 <think> / <reasoning> 思考块与 Markdown 代码围栏；
 * 2. 兼容纯数组 [...]、包装对象 {"items"/"results"/"data":[...]}、单对象及 NDJSON；
 * 3. 自动修复尾随逗号、1-based 索引偏移、中文别名枚举、0-10/0-100 评分刻度与 0-1 概率置信度；
 * 4. 批次内部分条目异常时保留其余有效条目，避免弱模型单条格式瑕疵拖垮整批重试；
 * 5. 对省略 confidence 的模型自动给出保守一致性置信度，确保后续人工复核分流不依赖特定模型能力。
 */
import {
  CATEGORY_LABEL,
  isCategory,
  isContentKind,
  isObtainMode,
  type ContentKind,
  type ObtainMode,
} from "../../shared/taxonomy.ts";
import { parseDealTier, resolveDealTier, type DealTier } from "../../shared/deal-tier.ts";

export type NormalizedAiVerdict = {
  index: number;
  keep: boolean;
  kind: ContentKind;
  category: string;
  obtain?: ObtainMode;
  quality: number;
  confidence: number;
  tier?: DealTier | null;
  reason: string;
  tags: string[];
  /** 实际执行本次审核的规范化模型名 */
  model?: string;
};

export type NormalizeBatchResult = {
  verdicts: Map<number, NormalizedAiVerdict>;
  repaired: number;
  dropped: number;
};

const AI_TAG_MAX = 4;
const AI_TAG_MAX_LEN = 16;

const CATEGORY_LABEL_TO_KEY = new Map<string, string>();
for (const [key, label] of Object.entries(CATEGORY_LABEL)) {
  CATEGORY_LABEL_TO_KEY.set(key.toLowerCase(), key);
  CATEGORY_LABEL_TO_KEY.set(label.toLowerCase(), key);
}

const CATEGORY_ALIASES: Record<string, string> = {
  实物福利: "offline",
  实物: "offline",
  日用: "offline",
  生活: "offline",
  外卖: "offline",
  红包: "offline",
  羊毛: "offline",
  线报: "offline",
  电商: "offline",
  购物: "offline",
  食品: "offline",
  游戏: "game",
  喜加一: "game",
  软件: "software",
  应用: "software",
  ai: "ai-api",
  大模型: "ai-api",
  算力: "ai-api",
  服务器: "vps",
  主机: "vps",
  云主机: "vps",
  域名: "domain",
  网盘: "pan",
  资源: "pan",
  网课: "course",
  教程: "course",
  开源: "opensource",
  开源项目: "opensource",
  抽奖: "lottery",
  会员: "membership",
  影音: "membership",
  数码: "hardware",
  硬件: "hardware",
  时政: "politics",
  政策: "politics",
  宏观: "economy",
  经济: "economy",
  财经: "economy",
  金融: "economy",
  股市: "economy",
  科技: "tech",
  芯片: "tech",
  国际: "world",
  社会: "society",
  民生: "society",
  其它: "other",
  其他: "other",
};

const KIND_ALIASES: Record<string, ContentKind> = {
  freebie: "freebie",
  free: "freebie",
  白嫖: "freebie",
  白嫖福利: "freebie",
  福利: "freebie",
  免费: "freebie",
  限免: "freebie",
  deal: "deal",
  discount: "deal",
  特价: "deal",
  好价: "deal",
  特价好价: "deal",
  优惠: "deal",
  拼车: "deal",
  交易: "deal",
  opensource: "opensource",
  open_source: "opensource",
  "open-source": "opensource",
  开源: "opensource",
  开源项目: "opensource",
  news: "news",
  新闻: "news",
  要闻: "news",
  重要新闻: "news",
  info: "info",
  article: "info",
  资讯: "info",
  行业资讯: "info",
  指南: "info",
  攻略: "info",
  noise: "noise",
  spam: "noise",
  ad: "noise",
  噪音: "noise",
  水帖: "noise",
  广告: "noise",
  低质: "noise",
};

const OBTAIN_ALIASES: Record<string, ObtainMode> = {
  free: "free",
  免费: "free",
  直领: "free",
  白嫖: "free",
  conditional: "conditional",
  条件: "conditional",
  有条件: "conditional",
  注册: "conditional",
  签到: "conditional",
  lottery: "lottery",
  抽奖: "lottery",
  trial: "trial",
  试用: "trial",
  promo: "promo",
  推广: "promo",
  引流: "promo",
  paid: "paid",
  付费: "paid",
  特价: "paid",
  购买: "paid",
};

export function normalizeModelId(model: string): string {
  return String(model ?? "").trim() || "unknown";
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const tag = item.trim().replace(/^#+/, "").replace(/\s+/g, " ");
    if (!tag || tag.length > AI_TAG_MAX_LEN) continue;
    if (out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= AI_TAG_MAX) break;
  }
  return out;
}

/** 剥离模型可能泄露的思考标签与 Markdown 围栏，再尝试多种方式解析为对象数组。 */
export function extractJsonRecords(rawContent: string): Record<string, unknown>[] {
  if (!rawContent || !rawContent.trim()) return [];
  // 1) 移除 <think>...</think> / <reasoning>...</reasoning> 块（兼容未闭合的 <think> 开头）
  let cleaned = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();
  // 若思考块被截断未闭合，截取最后一个 JSON 数组起始处
  if (/^<(?:think|reasoning)>/i.test(cleaned)) {
    const arrPos = cleaned.indexOf("[");
    if (arrPos >= 0) cleaned = cleaned.slice(arrPos);
  }
  // 2) 剥离 ```json ... ``` 围栏
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenceMatch?.[1]) cleaned = fenceMatch[1].trim();

  const tryParse = (text: string): unknown | null => {
    const fixed = text.replace(/,\s*([}\]])/g, "$1").trim();
    try {
      return JSON.parse(fixed);
    } catch {
      return null;
    }
  };

  const unwrap = (val: unknown): Record<string, unknown>[] | null => {
    if (Array.isArray(val)) {
      const objs = val.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x));
      return objs.length ? objs : null;
    }
    if (val && typeof val === "object") {
      const obj = val as Record<string, unknown>;
      for (const k of ["items", "results", "verdicts", "data", "list", "output"]) {
        if (Array.isArray(obj[k])) {
          const objs = (obj[k] as unknown[]).filter(
            (x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x),
          );
          if (objs.length) return objs;
        }
      }
      if ("index" in obj || "keep" in obj || "category" in obj) return [obj];
    }
    return null;
  };

  // 3) 直接解析整体
  const direct = unwrap(tryParse(cleaned));
  if (direct) return direct;

  // 4) 截取最外层 [...] 或 {...}
  const firstArr = cleaned.indexOf("[");
  const lastArr = cleaned.lastIndexOf("]");
  if (firstArr >= 0 && lastArr > firstArr) {
    const sub = unwrap(tryParse(cleaned.slice(firstArr, lastArr + 1)));
    if (sub) return sub;
  }
  const firstObj = cleaned.indexOf("{");
  const lastObj = cleaned.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    const sub = unwrap(tryParse(cleaned.slice(firstObj, lastObj + 1)));
    if (sub) return sub;
  }

  // 5) 兜底：逐行 NDJSON / 独立 {...} 块提取
  const lineObjs: Record<string, unknown>[] = [];
  const matches = cleaned.match(/\{[^{}]*\}/g) ?? [];
  for (const m of matches) {
    const p = tryParse(m);
    if (p && typeof p === "object" && !Array.isArray(p)) {
      lineObjs.push(p as Record<string, unknown>);
    }
  }
  return lineObjs;
}

function parseBoolKeep(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw === 1 ? true : raw === 0 ? false : null;
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (["true", "1", "yes", "keep", "pass", "是", "保留", "通过"].includes(s)) return true;
    if (["false", "0", "no", "drop", "reject", "noise", "否", "拦截", "丢弃", "拒绝"].includes(s)) return false;
  }
  return null;
}

function parseKind(raw: unknown, keep: boolean, category: string, obtain?: ObtainMode): ContentKind {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (isContentKind(trimmed)) return trimmed;
    if (KIND_ALIASES[trimmed]) return KIND_ALIASES[trimmed]!;
    if (KIND_ALIASES[raw.trim()]) return KIND_ALIASES[raw.trim()]!;
  }
  if (!keep) return "noise";
  if (category === "opensource") return "opensource";
  if (obtain === "paid") return "deal";
  return "freebie";
}

function parseCategory(raw: unknown): { category: string; repaired: boolean } {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    if (isCategory(lower)) return { category: lower, repaired: lower !== trimmed };
    const byLabel = CATEGORY_LABEL_TO_KEY.get(lower);
    if (byLabel) return { category: byLabel, repaired: true };
    if (CATEGORY_ALIASES[lower]) return { category: CATEGORY_ALIASES[lower]!, repaired: true };
    if (CATEGORY_ALIASES[trimmed]) return { category: CATEGORY_ALIASES[trimmed]!, repaired: true };
    // 子串匹配中文分类名
    for (const [alias, key] of Object.entries(CATEGORY_ALIASES)) {
      if (trimmed.includes(alias)) return { category: key, repaired: true };
    }
  }
  return { category: "other", repaired: true };
}

function parseObtain(raw: unknown): ObtainMode | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (isObtainMode(lower)) return lower;
  return OBTAIN_ALIASES[lower] ?? OBTAIN_ALIASES[trimmed];
}

function parseQuality(raw: unknown, keep: boolean): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 1 && raw <= 5) return Math.round(raw);
    if (raw > 5 && raw <= 10) return Math.min(5, Math.max(1, Math.round(raw / 2)));
    if (raw > 10 && raw <= 100) return Math.min(5, Math.max(1, Math.round(raw / 20)));
  }
  if (typeof raw === "string") {
    const starCount = (raw.match(/★/g) ?? []).length;
    if (starCount >= 1 && starCount <= 5) return starCount;
    const m = /(\d+(?:\.\d+)?)/.exec(raw);
    if (m) return parseQuality(Number(m[1]), keep);
  }
  return keep ? 3 : 1;
}

function parseConfidence(raw: unknown, keep: boolean, quality: number, reason: string): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw > 0 && raw <= 1) return Math.min(5, Math.max(1, Math.round(raw * 5)));
    if (raw >= 1 && raw <= 5) return Math.round(raw);
    if (raw > 5 && raw <= 100) return Math.min(5, Math.max(1, Math.round(raw / 20)));
  }
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (["high", "very_high", "高", "很高", "确定"].includes(s)) return 5;
    if (["medium", "mid", "中", "一般"].includes(s)) return 3;
    if (["low", "very_low", "低", "不确定"].includes(s)) return 2;
    const m = /(\d+(?:\.\d+)?)/.exec(s);
    if (m) return parseConfidence(Number(m[1]), keep, quality, reason);
  }
  // 模型未返回 confidence 时的模型无关保守推断：
  // 高分保留(4-5)或低分拦截(1)默认高信心(4)；3分临界或缺少理由给中等偏低信心(3/2)
  if (!reason.trim()) return 2;
  if (keep && quality >= 4) return 4;
  if (!keep && quality <= 2) return 4;
  return 3;
}

function parseIndex(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

/**
 * 将任意大模型返回的原始文本规范化为统一结构化的 `Map<index, NormalizedAiVerdict>`。
 */
export function normalizeModelVerdicts(
  rawContent: string,
  expectedIndexes: number[],
  modelName: string,
): NormalizeBatchResult {
  const records = extractJsonRecords(rawContent);
  if (!records.length) {
    throw new Error(`模型「${modelName}」未返回可解析的 JSON 审核结果`);
  }

  const expectedSet = new Set(expectedIndexes);
  const minExpected = Math.min(...expectedIndexes);
  // 检测 1-based 索引偏移（部分模型会把 0..N-1 写成 1..N：原索引存在越界，且全部减 1 后恰好全部落在 expectedSet 中）
  const parsedIndices = records.map((r) => parseIndex(r.index ?? r.idx ?? r.id));
  const looksOneBased =
    parsedIndices.length > 0 &&
    parsedIndices.every((n) => n !== null && expectedSet.has(n - 1)) &&
    parsedIndices.some((n) => n !== null && !expectedSet.has(n));
  const canUsePositional = records.length === expectedIndexes.length;

  const verdicts = new Map<number, NormalizedAiVerdict>();
  let repaired = 0;
  let dropped = 0;

  for (let pos = 0; pos < records.length; pos += 1) {
    const rec = records[pos]!;
    let idx = parseIndex(rec.index ?? rec.idx ?? rec.id);
    if (idx !== null && looksOneBased) {
      idx -= 1;
      repaired += 1;
    }
    if ((idx === null || !expectedSet.has(idx)) && canUsePositional) {
      idx = expectedIndexes[pos]!;
      repaired += 1;
    }
    // 兼容某些模型总是从 0 开始编号而非使用全局 start+i 偏移
    if (idx !== null && !expectedSet.has(idx) && expectedSet.has(idx + minExpected)) {
      idx = idx + minExpected;
      repaired += 1;
    }
    if (idx === null || !expectedSet.has(idx) || verdicts.has(idx)) {
      dropped += 1;
      continue;
    }

    const keepVal = parseBoolKeep(rec.keep ?? rec.pass ?? rec.approved ?? rec.valid);
    if (keepVal === null) {
      dropped += 1;
      continue;
    }
    if (typeof rec.keep !== "boolean") repaired += 1;

    const { category, repaired: catRepaired } = parseCategory(rec.category ?? rec.cat);
    if (catRepaired) repaired += 1;

    const obtain = parseObtain(rec.obtain ?? rec.access ?? rec.mode);
    const kind = parseKind(rec.kind ?? rec.type, keepVal, category, obtain);
    const quality = parseQuality(rec.quality ?? rec.score ?? rec.rating, keepVal);
    const rawReason = typeof rec.reason === "string"
      ? rec.reason
      : typeof rec.explanation === "string"
        ? rec.explanation
        : typeof rec.comment === "string"
          ? rec.comment
          : "";
    const reason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 40) || (keepVal ? "符合收录标准" : "低价值/不符合条件");
    const confidence = parseConfidence(rec.confidence ?? rec.conf ?? rec.certainty, keepVal, quality, rawReason);
    const parsedTier = parseDealTier(rec.tier ?? rec.deal_tier ?? rec.level ?? rec.grade);
    const effectiveKeep = kind === "noise" ? false : keepVal;
    const tier = resolveDealTier({
      keep: effectiveKeep,
      kind,
      aiTier: parsedTier,
      quality,
      confidence,
      obtain,
      reason,
    });
    const tags = normalizeTags(rec.tags ?? rec.keywords);

    verdicts.set(idx, {
      index: idx,
      keep: effectiveKeep,
      kind,
      category,
      ...(obtain ? { obtain } : {}),
      quality,
      confidence,
      ...(tier ? { tier } : {}),
      reason,
      tags,
      model: normalizeModelId(modelName),
    });
  }

  if (!verdicts.size && expectedIndexes.length > 0) {
    throw new Error(`模型「${modelName}」返回的 ${records.length} 条结论均无效，请检查模型兼容性`);
  }

  return { verdicts, repaired, dropped };
}
