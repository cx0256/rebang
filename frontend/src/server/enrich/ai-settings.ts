import { config } from "../config.ts";
import { normalizeAiProtocol, type AiProtocol } from "../../shared/ai-protocol.ts";
import { requestAiText } from "./ai-client.ts";
import { all, get, run } from "../db.ts";
import type { RawItem } from "../collectors/types.ts";
import { isNoiseTitle } from "./noise.ts";
import { FREEBIE_ONLY_SOURCES } from "./index.ts";
import type { ObtainMode } from "./obtain.ts";
import { isContentKind, type ContentKind } from "./kind.ts";
import { finishAiJob, recordAiBatch, startAiJob } from "./ai-telemetry.ts";

import { CATEGORY_DESC, CATEGORY_KEYS, isCategory, isObtainMode } from "../../shared/taxonomy.ts";
import {
  AI_MODEL_PRESETS,
  inferAiProvider,
  type AiFailoverCandidateFailure,
  type AiFailoverNotice,
  type AiModelHealth,
  type AiModelProfile,
  type PublicAiModelProfile,
} from "../../shared/ai-models.ts";
import { CLASSIFICATION_PROMPT } from "./evidence.ts";
import { normalizeModelId, normalizeModelVerdicts } from "./ai-normalizer.ts";
import { buildSelfLearningPromptSection, distillLearnedDigestWithModel } from "./ai-learning.ts";
import { buildPriceContextForBatch } from "./price-history.ts";
import type { DealTier } from "../../shared/deal-tier.ts";

export type AiVerdict = {
  index: number;
  keep: boolean;
  /** 内容形态：freebie=白嫖福利 | deal=特价好价 | opensource=开源项目 | info=实用指南 | noise=噪音 */
  kind?: ContentKind;
  category: string;
  reason: string;
  /** 获取方式：AI 判断；缺失时由规则兜底 */
  obtain?: ObtainMode;
  /** 1-5 分质量评估：5=高价值必看/必抢，4=明确好内容，3=普通，2=鸡肋，1=噪音 */
  quality?: number;
  /** 1-5 分模型自评信心（5=极确定，1-2=拿不准需人工复核；模型省略时由规范化层保守补全） */
  confidence?: number;
  /** 三级羊毛价值分级：urgent(紧急神车/BUG价) | high(高价值大毛) | daily(日常羊毛) */
  tier?: DealTier | null;
  /** 实际产出本次结论的规范化模型名 */
  model?: string;
  /** 检索用短标签（品牌/平台/品类），不参与频道路由；缺省表示模型没给 */
  tags?: string[];
};

export type AiSourceMode = "all" | "exclude" | "only";

export type AiSettings = {
  /** 总开关：关掉后采集不再自动送审 */
  enabled: boolean;
  /** 协议类型：缺省/空值保持 Chat Completions；response 使用 Responses。 */
  protocol?: AiProtocol;
  /** OpenAI 兼容基础地址，带 /v1，不含 /chat/completions 或 /responses */
  baseUrl: string;
  /** 密钥；界面只显示末四位 */
  apiKey: string;
  /** 模型名 */
  model: string;
  /** 每轮最多送审多少条（20-500） */
  maxItems: number;
  /** 每批发送条数（2-20，默认 6） */
  batchSize: number;
  /** 并发批数（1-8，默认 4） */
  concurrency: number;
  /** 单批请求超时秒数（5-60，默认 15） */
  timeoutSec: number;
  /** 第一道规则初筛开关：开启后自动跳过求助/问价/版本更新等硬噪音，不浪费 AI 额度 */
  preFilterEnabled: boolean;
  /** 用户自定义入口拦截关键词：命中直接跳过送审且不主动直推 */
  customNoiseKeywords: string[];
  /** 纯白嫖专源（Epic/Steam/GamerPower 等）免送 AI，直接视作真福利 */
  skipFreebieSources: boolean;
  /** 送审数据源范围：all 全部 / exclude 排除指定源 / only 仅审指定源 */
  sourceMode: AiSourceMode;
  /** 配合 sourceMode 使用的数据源 ID 列表 */
  sourceIds: string[];
  /** 补充审核规则（追加在系统默认口径后，不破坏 JSON 输出要求） */
  extraPrompt: string;
  /** 高级：完全自定义主提示词；留空用内置默认 */
  systemPrompt: string;
  /** true = 自动从用户收藏（正例）与手动关闭（负例）学习偏好 */
  learnFromFeedback: boolean;
  /** 正负样本各抽取最近几条（1-15，默认 6） */
  feedbackLimit: number;
  /** 是否启用 AI 语义去重（审核入库后 & Telegram 推送前防重复） */
  aiDedupEnabled: boolean;
  /** AI 语义去重对比窗口（小时，6-168，默认 48） */
  aiDedupWindowHours: number;
  /** 当前启用的模型档位 ID */
  activeProfileId: string;
  /** 已保存的多模型配置档列表（各自独立保存端点、模型名、API Key 与扩展参数） */
  profiles: AiModelProfile[];
  /** 用户主动删除过的内置预设模型 ID（避免重启/刷新后被自动重新注入；重新添加时自动移出） */
  deletedPresetIds?: string[];
  /** 当前模型的可选采样温度（默认 0） */
  temperature?: number;
  /** 当前模型的可选最大输出 Token（适配 TeleAI max_completion_tokens 等） */
  maxCompletionTokens?: number;
  /** 当前模型的厂商扩展请求体参数（如 TeleAI chat_template_kwargs） */
  extraBody?: Record<string, unknown>;
  /** 当前模型是否开启「查询失败自动切换」（与 activeProfile.autoFallbackOnError 同步） */
  autoFallbackOnError?: boolean;
};

const SETTINGS_KEY = "ai";
const PROFILE_HEALTH_KEY = "ai_profile_health";
const DEFAULT_MAX_ITEMS = 60;

/** 分类清单与说明由 shared/taxonomy.ts 生成，加分类不用再改提示词 */
const CATEGORY_PROMPT_LINE = `分类 category 只能是：${CATEGORY_KEYS.join(" | ")}`;
const CATEGORY_DESC_LINE = `细分类参考：${CATEGORY_KEYS.map((k) => `${k}=${CATEGORY_DESC[k]}`).join("；")}。`;
const DEFAULT_PROMPT = [
  "你是多主题社区与「资源雷达」的内容审核与打标员。任务是过滤低信噪比水帖，并把有价值的内容准确归类到「白嫖福利 / 特价好价 / 开源项目 / 重要新闻 / 行业资讯」，不要把开源项目、黑五特价、合规拼车或高价值重大新闻/经济股票科技资讯误杀成噪音。",
  "",
  "判 keep=true 的五类有效内容（同时标清 kind）：",
  "1. freebie（白嫖福利）：限免游戏/正版软件授权、兑换码/CDK/公益额度/送 Token、免费云主机/域名/GPU/算力/学生包、可照做领到手的白嫖攻略、OpenRouter 新上线 :free 免费模型。",
  "   反例：测评、使用记录、使用感受、选购科普、榜单推荐、横评、抄作业清单都不是 freebie（没有可领取的对象），应标 kind=info；只有真能领到/免费拿到的东西才是 freebie。",
  "   反例补：讨论/抱怨/库存播报（「xx 死绝了吗」「xx 都没货了」「还有吗」「怎么过 xx 认证」）不是 freebie；标题没有链接、活动页或 App 内路径时不要判福利。reason 只能引自原文，原文没写的领取路径一律不许编。",
  "   分类补：免费领实体物品（纪念章/周边/实体书/样品/礼盒/到店赠品）一律 category=offline，不要判 other/goods；绿色版/破解包/免安装版归 category=software，不是 opensource。",
  "   实物福利 / 线报筛选准则（针对线报酷、购物羊毛与生活福利）：",
  "   - 优先保留（keep=true）并按性价比打 quality 1-5 分：5分=0元免费领实物/外卖话费无门槛大毛/明显低于日常价5折以上的品牌刚需神价或Bug价；4分=知名品牌日用/食品/数码/母婴等明确高性价比好价或实用生活红包；3分=常规叠券/满减优惠或有一定领取门槛但仍有价值的实物福利。",
  "   - 坚决拦截（keep=false, kind=noise）：无明显折扣亮点的原价带货推广、返利凑数水帖、信息残缺（看不出商品/价格/领取方式）、已售罄失效、或纯讨论求购水帖。",
  "   - reason 必须用一句 ≤20 字中文写明筛选依据（如「0元领外卖无门槛红包」「品牌牙膏折合12.6元/支」「常规原价带货无亮点」）。",
  "2. deal（特价好价/拼车/出鸡）：明确的高性价比付费促销、史低折扣（如黑五/周年庆特价 VPS、年付小鸡、Steam 史低、正版软件买断大促），以及明确标价发车的合规拼车合租（如 ChatGPT/Claude/Netflix 家庭组车位）或明确标价出鸡/转让帖。不要因为需要付钱就拦掉好价与发车。",
  "   硬约束：标题出现「N出 / 溢价N出 / 出 / 收 / 转让 / 过户 / 出号 / 车位 / 合租 / 拼团 / 独享车」等交易意图词，且带价格或付费方式时，kind 必须是 deal，不得判 info（「50出zouter」= 50 元转让 zouter，是 deal 不是资讯）。",
  "3. opensource（开源项目）：必须有明确的 GitHub/GitLab 仓库、源码或可部署的自托管工具、MCP/Agent/Docker 项目发布或推荐。纯科技新闻（无开源仓库/源码发布）不得标为 opensource。",
  "4. news（重要新闻）：仅限央视新闻/中新网/BBC/德国之声等权威新闻媒体的时政要闻、国家政策法规、国务院/部委公告、国际局势、外交峰会与重大民生要闻。来自什么值得买/IT之家/社区的消费导购、电商/品牌八卦或数码资讯不得标为 news（应标 deal 或 info）。",
  "5. info（行业资讯）：经济金融宏观、股票/基金/IPO/财报市场动态、科技大厂/芯片/AI 前沿新闻、硬件数码评测与开发者技术周刊/深度指南。",
  "",
  "判 keep=false（同时 kind='noise'）的噪音（真正无价值的才拦截）：",
  "- 求助/提问/求推荐/求拼车/纯收鸡求购（如「谁有优惠券」「求推荐便宜VPS」「求一个ChatGPT拼车」「收一台RN传家宝」「报错429怎么解决」）",
  "- 语焉不详的代购引流、卖课或推广软广（尤其注意标题看似免费/白嫖，但正文或末尾要求加微/私信/评论区扣1/关注领/返利链接/付费解锁才给的标题党）",
  "- 毫无亮点的游戏常规微调补丁说明（如「修复若干闪退」，且本体仍需原价购买）",
  "- 八卦吐槽、吵架引战水贴、纯感慨/讨论帖（如「怎么看待白嫖」「如何评价…」）或无实际可领路径的空泛软文",
  "- 毫无折扣亮点的普通原价推广",
  "",
  CATEGORY_PROMPT_LINE,
  CATEGORY_DESC_LINE,
  "同时判断「获取方式」obtain，只能是：",
  "- free：点开即可直接免费拿或开源免费用，不需抽签/付费",
  "- conditional：需注册、实名、填表、签到攒积分、回复或新用户条件才可领",
  "- lottery：抽奖/拼手气/随机送",
  "- lottery 的判定：标题含 Sweepstakes / Winners / 抽奖 / 抽选 / 摇号 / 赢取 一律 obtain=lottery 且 category=lottery，不要标 free；Steam/Epic 的 Giveaway 是免费领游戏，仍标 free。",
  "- trial：商业 SaaS 短期试用，到期不付钱即停用",
  "- promo：纯商业引流钩子",
  "- paid：需实际付费购买（如黑五特价 VPS、史低游戏、买断软件）",
  "",
  "同时给出 1-5 的 quality 质量评分：5=极高价值（3A喜加一/神价黑五VPS/爆款开源/大额Token/重大央媒头条），4=明确好内容（新:free模型/高性价比年付鸡/实用开源工具/重要财经科技资讯），3=一般或有条件，2=限制极多/鸡肋，1=噪音。",
  "同时给出三级价值分级 tier（仅 keep=true 时有效）：urgent=时效极短随时黄掉的BUG价/≤3折神价/0元高货值无门槛大毛/限量秒空兑换码（低可信度/抽奖/试用严禁标urgent）；high=大牌刚需史低(3-5折)/0元实用物品或软件/大额实用红包/高性价比VPS；daily=普通日常满减叠券、常规小额红包或有门槛优惠。",
  "同时给出 1-5 的 confidence 信心分：5=非常确定，4=较确定，3=一般，1-2=边界模糊拿不准。",
  '严格只输出纯 JSON 数组（不要 Markdown 代码块、不要思考说明），元素形如 {"index":0,"keep":true,"kind":"deal","category":"vps","obtain":"paid","quality":5,"tier":"high","confidence":5,"reason":"黑五特价 $10.99/年 KVM VPS"}。',
  "reason 用一句不超过 20 字的中文说清亮点或拦截原因，不要输出多余文本。",
].join("\n");

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: Boolean(config.aiBaseUrl && config.aiModel),
  protocol: normalizeAiProtocol(config.aiProtocol),
  baseUrl: config.aiBaseUrl,
  apiKey: config.aiApiKey,
  model: config.aiModel,
  maxItems: Math.min(Math.max(config.aiMaxItems, 20), 500),
  batchSize: 6,
  concurrency: 4,
  timeoutSec: 15,
  preFilterEnabled: true,
  customNoiseKeywords: [],
  skipFreebieSources: false,
  sourceMode: "all",
  sourceIds: [],
  extraPrompt: "",
  systemPrompt: "",
  learnFromFeedback: true,
  feedbackLimit: 6,
  aiDedupEnabled: true,
  aiDedupWindowHours: 48,
  activeProfileId: "deepseek-chat",
  profiles: [],
  deletedPresetIds: [],
  autoFallbackOnError: false,
};

function numOr(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

function normalizeStringList(v: unknown, maxLen = 40, maxCount = 80): string[] {
  if (!Array.isArray(v)) return [];
  return [
    ...new Set(
      v
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim().slice(0, maxLen))
        .filter(Boolean),
    ),
  ].slice(0, maxCount);
}

function normalizeSourceMode(v: unknown): AiSourceMode {
  return v === "exclude" || v === "only" ? v : "all";
}

function sanitizeExtraBody(v: unknown): Record<string, unknown> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const keys = Object.keys(v as Record<string, unknown>);
  return keys.length ? { ...(v as Record<string, unknown>) } : undefined;
}

function normalizeProfile(
  raw: Partial<AiModelProfile> & { clearApiKey?: boolean },
  existing?: AiModelProfile,
): AiModelProfile | null {
  const id = String(raw.id ?? existing?.id ?? "").trim().slice(0, 64);
  const baseUrl = String(raw.baseUrl ?? existing?.baseUrl ?? "").trim().replace(/\/+$/, "");
  const model = String(raw.model ?? existing?.model ?? "").trim().slice(0, 120);
  if (!id || !baseUrl || !model) return null;
  const provider = String(raw.provider ?? existing?.provider ?? inferAiProvider(baseUrl)).trim() || inferAiProvider(baseUrl);
  const name = String(raw.name ?? existing?.name ?? model).trim().slice(0, 60) || model;
  const rawKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
  const apiKey = raw.clearApiKey
    ? ""
    : rawKey && !rawKey.startsWith("••••")
      ? rawKey
      : (existing?.apiKey ?? "");
  const temperature =
    raw.temperature !== undefined && Number.isFinite(Number(raw.temperature))
      ? Math.min(Math.max(Number(raw.temperature), 0), 2)
      : existing?.temperature;
  const maxCompletionTokens =
    raw.maxCompletionTokens !== undefined && Number.isFinite(Number(raw.maxCompletionTokens)) && Number(raw.maxCompletionTokens) > 0
      ? Math.min(Math.max(Math.round(Number(raw.maxCompletionTokens)), 128), 32768)
      : existing?.maxCompletionTokens;
  const extraBody =
    raw.extraBody !== undefined ? sanitizeExtraBody(raw.extraBody) : existing?.extraBody;
  const autoFallbackOnError =
    typeof raw.autoFallbackOnError === "boolean"
      ? raw.autoFallbackOnError
      : Boolean(existing?.autoFallbackOnError);
  return {
    id,
    name,
    provider,
    baseUrl,
    model,
    apiKey,
    autoFallbackOnError,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxCompletionTokens !== undefined ? { maxCompletionTokens } : {}),
    ...(extraBody ? { extraBody } : {}),
    ...(raw.docUrl ?? existing?.docUrl ? { docUrl: String(raw.docUrl ?? existing?.docUrl) } : {}),
    ...(raw.keyUrl ?? existing?.keyUrl ? { keyUrl: String(raw.keyUrl ?? existing?.keyUrl) } : {}),
    ...(raw.isCustom ?? existing?.isCustom ? { isCustom: true } : {}),
  };
}

function resolveProfileEffectiveKey(profile: AiModelProfile, allProfiles: AiModelProfile[]): string {
  if (profile.apiKey) return profile.apiKey;
  // 同平台（例如 TeleAI 星辰的 3 个模型）官方说明同一个 API Key 通用，未单独填 Key 时自动复用同 provider 已有 Key
  if (profile.provider === "teleai") {
    const sibling = allProfiles.find((p) => p.provider === "teleai" && p.apiKey);
    if (sibling?.apiKey) return sibling.apiKey;
  }
  return "";
}

function ensureProfilesHydrated(s: AiSettings): AiSettings {
  const existingMap = new Map<string, AiModelProfile>();
  const ordered: AiModelProfile[] = [];
  for (const p of Array.isArray(s.profiles) ? s.profiles : []) {
    const clean = normalizeProfile(p);
    if (!clean || existingMap.has(clean.id)) continue;
    existingMap.set(clean.id, clean);
    ordered.push(clean);
  }

  const deletedSet = new Set(Array.isArray(s.deletedPresetIds) ? s.deletedPresetIds : []);

  // 1) 确保未被用户主动删除的内置默认推荐模型（含 DeepSeek 与中国电信星辰 TeleAI 三款模型）存在且不覆盖用户已有 Key
  for (const preset of AI_MODEL_PRESETS.filter((x) => x.defaultIncluded)) {
    if (!existingMap.has(preset.id) && (!deletedSet.has(preset.id) || ordered.length === 0)) {
      const p: AiModelProfile = {
        id: preset.id,
        name: preset.name,
        provider: preset.provider,
        baseUrl: preset.baseUrl,
        model: preset.model,
        apiKey: "",
        autoFallbackOnError: Boolean(preset.autoFallbackOnError),
        temperature: preset.temperature,
        maxCompletionTokens: preset.maxCompletionTokens,
        extraBody: preset.extraBody ? { ...preset.extraBody } : undefined,
        docUrl: preset.docUrl,
        keyUrl: preset.keyUrl,
      };
      existingMap.set(p.id, p);
      ordered.push(p);
    }
  }

  // 2) 把当前已生效的顶层 baseUrl / model / apiKey 同步回对应的 profile（仅兼容升级前老配置，避免多模型同端点同模型名时串写 Key）
  const hadSavedProfiles = Array.isArray(s.profiles) && s.profiles.length > 0;
  let activeId = s.activeProfileId && existingMap.has(s.activeProfileId) ? s.activeProfileId : "";
  if (!hadSavedProfiles && s.baseUrl && s.model) {
    const matched = ordered.find(
      (p) =>
        p.baseUrl.replace(/\/+$/, "").toLowerCase() === s.baseUrl.replace(/\/+$/, "").toLowerCase() &&
        p.model.toLowerCase() === s.model.toLowerCase(),
    );
    if (matched) {
      if (!activeId) activeId = matched.id;
      if (s.apiKey && !matched.apiKey) matched.apiKey = s.apiKey;
    } else if (!activeId) {
      const customId = "legacy-current";
      const customProf: AiModelProfile = {
        id: customId,
        name: `${s.model}`,
        provider: inferAiProvider(s.baseUrl),
        baseUrl: s.baseUrl.replace(/\/+$/, ""),
        model: s.model,
        apiKey: s.apiKey,
        autoFallbackOnError: Boolean(s.autoFallbackOnError),
        temperature: s.temperature,
        maxCompletionTokens: s.maxCompletionTokens,
        extraBody: s.extraBody,
        isCustom: true,
      };
      ordered.unshift(customProf);
      existingMap.set(customId, customProf);
      activeId = customId;
    }
  }
  if (!activeId) activeId = ordered[0]?.id ?? "deepseek-chat";
  return { ...s, activeProfileId: activeId, profiles: ordered };
}

function normalizeSettings(raw: Partial<AiSettings>, base: AiSettings): AiSettings {
  const hydratedBase = ensureProfilesHydrated(base);
  const nextBaseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim().replace(/\/+$/, "") : hydratedBase.baseUrl;
  const nextModel = typeof raw.model === "string" ? raw.model.trim() : hydratedBase.model;
  const incomingKey =
    typeof raw.apiKey === "string" && raw.apiKey.trim() && !raw.apiKey.startsWith("••••")
      ? raw.apiKey.trim()
      : "";
  const nextApiKey = incomingKey || hydratedBase.apiKey;
  const nextActiveId =
    typeof raw.activeProfileId === "string" && raw.activeProfileId.trim()
      ? raw.activeProfileId.trim()
      : hydratedBase.activeProfileId;

  // 若用户在表单中直接修改了当前激活模型的端点/模型名/Key，同步更新对应 profile
  const nextProfiles = (Array.isArray(raw.profiles) ? raw.profiles : hydratedBase.profiles)
    .map((p) => {
      const old = hydratedBase.profiles.find((x) => x.id === p.id);
      return normalizeProfile(p, old);
    })
    .filter((x): x is AiModelProfile => Boolean(x));

  const target = nextProfiles.find((p) => p.id === nextActiveId);
  if (
    target &&
    (
      "baseUrl" in raw ||
      "model" in raw ||
      incomingKey ||
      "temperature" in raw ||
      "maxCompletionTokens" in raw ||
      "extraBody" in raw ||
      "autoFallbackOnError" in raw
    )
  ) {
    if (nextBaseUrl) target.baseUrl = nextBaseUrl;
    if (nextModel) target.model = nextModel;
    if (incomingKey) target.apiKey = incomingKey;
    if (raw.temperature !== undefined && Number.isFinite(Number(raw.temperature))) {
      target.temperature = Math.min(Math.max(Number(raw.temperature), 0), 2);
    }
    if (raw.maxCompletionTokens !== undefined && Number.isFinite(Number(raw.maxCompletionTokens))) {
      target.maxCompletionTokens = Number(raw.maxCompletionTokens) > 0 ? Math.round(Number(raw.maxCompletionTokens)) : undefined;
    }
    if (raw.extraBody !== undefined) {
      target.extraBody = sanitizeExtraBody(raw.extraBody);
    }
    if (typeof raw.autoFallbackOnError === "boolean") {
      target.autoFallbackOnError = raw.autoFallbackOnError;
    }
  }

  return ensureProfilesHydrated({
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : hydratedBase.enabled,
    protocol: normalizeAiProtocol(raw.protocol ?? hydratedBase.protocol),
    baseUrl: nextBaseUrl,
    apiKey: nextApiKey,
    model: nextModel,
    maxItems: numOr(raw.maxItems, hydratedBase.maxItems, 20, 500),
    batchSize: numOr(raw.batchSize, hydratedBase.batchSize, 2, 20),
    concurrency: numOr(raw.concurrency, hydratedBase.concurrency, 1, 8),
    timeoutSec: numOr(raw.timeoutSec, hydratedBase.timeoutSec, 5, 60),
    preFilterEnabled: typeof raw.preFilterEnabled === "boolean" ? raw.preFilterEnabled : hydratedBase.preFilterEnabled,
    customNoiseKeywords: "customNoiseKeywords" in raw ? normalizeStringList(raw.customNoiseKeywords) : hydratedBase.customNoiseKeywords,
    skipFreebieSources: typeof raw.skipFreebieSources === "boolean" ? raw.skipFreebieSources : hydratedBase.skipFreebieSources,
    sourceMode: "sourceMode" in raw ? normalizeSourceMode(raw.sourceMode) : hydratedBase.sourceMode,
    sourceIds: "sourceIds" in raw ? normalizeStringList(raw.sourceIds, 60, 200) : hydratedBase.sourceIds,
    extraPrompt: typeof raw.extraPrompt === "string" ? raw.extraPrompt : hydratedBase.extraPrompt,
    systemPrompt: typeof raw.systemPrompt === "string" ? raw.systemPrompt : hydratedBase.systemPrompt,
    learnFromFeedback: typeof raw.learnFromFeedback === "boolean" ? raw.learnFromFeedback : hydratedBase.learnFromFeedback,
    feedbackLimit: numOr(raw.feedbackLimit, hydratedBase.feedbackLimit, 1, 15),
    aiDedupEnabled: typeof raw.aiDedupEnabled === "boolean" ? raw.aiDedupEnabled : hydratedBase.aiDedupEnabled,
    aiDedupWindowHours: numOr(raw.aiDedupWindowHours, hydratedBase.aiDedupWindowHours, 6, 168),
    activeProfileId: nextActiveId,
    profiles: nextProfiles,
    deletedPresetIds:
      "deletedPresetIds" in raw
        ? normalizeStringList(raw.deletedPresetIds, 64, 50)
        : (hydratedBase.deletedPresetIds ?? []),
    temperature: raw.temperature !== undefined ? target?.temperature : (target?.temperature ?? hydratedBase.temperature),
    maxCompletionTokens: raw.maxCompletionTokens !== undefined ? target?.maxCompletionTokens : (target?.maxCompletionTokens ?? hydratedBase.maxCompletionTokens),
    extraBody: raw.extraBody !== undefined ? target?.extraBody : (target?.extraBody ?? hydratedBase.extraBody),
    autoFallbackOnError:
      typeof raw.autoFallbackOnError === "boolean"
        ? raw.autoFallbackOnError
        : Boolean(target?.autoFallbackOnError ?? hydratedBase.autoFallbackOnError),
  });
}

/** AI 标签只做检索辅助：非法、超长、重复一律丢掉，绝不影响这条内容的分类判定。 */
export const AI_TAG_MAX = 4;
export const AI_TAG_MAX_LEN = 16;

export function normalizeAiTags(raw: unknown): string[] {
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

export function getAiSettings(): AiSettings {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", SETTINGS_KEY);
  if (!row) return ensureProfilesHydrated({ ...DEFAULT_AI_SETTINGS });
  try {
    const raw = JSON.parse(row.value) as Partial<AiSettings>;
    return normalizeSettings(raw, DEFAULT_AI_SETTINGS);
  } catch {
    return ensureProfilesHydrated({ ...DEFAULT_AI_SETTINGS });
  }
}

export function saveAiSettings(patch: Partial<AiSettings>): AiSettings {
  const cur = getAiSettings();
  const next = normalizeSettings(patch, cur);
  run(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    SETTINGS_KEY,
    JSON.stringify(next),
    new Date().toISOString(),
  );
  return next;
}

let lastAiFailover: AiFailoverNotice | null = null;

export function classifyAiErrorLabel(err: string): string {
  const s = String(err ?? "");
  if (/HTTP 401\b|鉴权失败|unauthorized|invalid.*key/i.test(s)) return "鉴权失败 (401)";
  if (/HTTP 403\b|无权限|额度不足|quota|arrearage|freetieronly/i.test(s)) return "无权限/额度不足 (403)";
  if (/HTTP 404\b|不存在|model_not_found/i.test(s)) return "模型/端点不存在 (404)";
  if (/HTTP 429\b|限流|rate_limit|limit_requests/i.test(s)) return "触发限流 (429)";
  const m5 = /HTTP (5\d\d)\b/i.exec(s);
  if (m5) return `服务异常 (${m5[1]})`;
  if (/abort|timeout|超时/i.test(s)) return "请求超时";
  if (/JSON|无效|格式/i.test(s)) return "响应格式异常";
  return "查询异常";
}

function readProfileHealthMap(): Record<string, AiModelHealth> {
  try {
    const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", PROFILE_HEALTH_KEY);
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, AiModelHealth>;
  } catch {
    return {};
  }
}

function writeProfileHealthMap(map: Record<string, AiModelHealth>): void {
  try {
    run(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      PROFILE_HEALTH_KEY,
      JSON.stringify(map),
      new Date().toISOString(),
    );
  } catch {
    /* 内存或未建表测试场景下忽略持久化失败 */
  }
}

export function getProfileHealthMap(): Record<string, AiModelHealth> {
  return readProfileHealthMap();
}

export function markProfileError(
  profileId: string,
  error: string,
  options?: { switchedAway?: boolean; at?: string },
): void {
  const id = String(profileId ?? "").trim();
  if (!id) return;
  const map = readProfileHealthMap();
  const prev = map[id];
  const cleanErr = briefErrorText(error, 180);
  map[id] = {
    status: "error",
    label: classifyAiErrorLabel(cleanErr),
    error: cleanErr,
    switchedAway: Boolean(options?.switchedAway ?? prev?.switchedAway),
    failCount: (prev?.failCount ?? 0) + 1,
    at: options?.at || new Date().toISOString(),
  };
  writeProfileHealthMap(map);
}

export function clearProfileError(profileId?: string): void {
  const id = String(profileId ?? "").trim();
  if (!id) return;
  const map = readProfileHealthMap();
  if (!(id in map)) return;
  delete map[id];
  writeProfileHealthMap(map);
}

export function clearAllProfileHealth(): void {
  writeProfileHealthMap({});
}

export function getLastAiFailover(): AiFailoverNotice | null {
  return lastAiFailover ? { ...lastAiFailover, ...(lastAiFailover.failedCandidates ? { failedCandidates: [...lastAiFailover.failedCandidates] } : {}) } : null;
}

export function clearLastAiFailover(): void {
  lastAiFailover = null;
}

export function recordAiFailoverNotice(notice: AiFailoverNotice): void {
  lastAiFailover = {
    ...notice,
    ...(notice.failedCandidates ? { failedCandidates: [...notice.failedCandidates] } : {}),
  };
  if (notice.fromProfileId) {
    markProfileError(notice.fromProfileId, notice.error, {
      switchedAway: notice.switched,
      at: notice.at,
    });
  }
  if (notice.failedCandidates?.length) {
    for (const cand of notice.failedCandidates) {
      if (cand.profileId) {
        markProfileError(cand.profileId, cand.error, {
          switchedAway: true,
          at: notice.at,
        });
      }
    }
  }
  if (notice.switched && notice.toProfileId) {
    clearProfileError(notice.toProfileId);
  }
}

function noteAiQuerySuccess(profileId?: string): void {
  if (profileId) {
    clearProfileError(profileId);
  }
  if (!lastAiFailover) return;
  // 已经触发过自动切换的提示需要保留，直到用户确认关闭或手动切模型；
  // 仅当同一模型此前报错（未切换）而后恢复正常时自动清除旧错误提示。
  if (!lastAiFailover.switched && (!profileId || lastAiFailover.fromProfileId === profileId)) {
    lastAiFailover = null;
  }
}

export function resetAiModelCooldowns(): void {
  modelCooldownUntil.clear();
}

export function toPublicProfiles(profiles: AiModelProfile[]): PublicAiModelProfile[] {
  const healthMap = readProfileHealthMap();
  return profiles.map((p) => {
    const effKey = resolveProfileEffectiveKey(p, profiles);
    const { apiKey: _secret, ...rest } = p;
    return {
      ...rest,
      autoFallbackOnError: Boolean(p.autoFallbackOnError),
      hasKey: Boolean(effKey),
      keyHint: effKey ? "••••" + effKey.slice(-4) : "",
      health: healthMap[p.id] ?? null,
    };
  });
}

/** 原子切换当前使用的 AI 模型档位：校验配置与密钥、重置旧模型冷却状态并持久化。 */
export function switchAiModelProfile(
  profileId: string,
  options?: { preserveFailover?: boolean },
): {
  ok: boolean;
  code?: "NOT_FOUND" | "MISSING_API_KEY" | "INVALID_CONFIG";
  error?: string;
  settings?: ReturnType<typeof publicAiSettings>;
  activeProfile?: PublicAiModelProfile;
} {
  const cur = getAiSettings();
  const target = cur.profiles.find((p) => p.id === profileId);
  if (!target) {
    return { ok: false, code: "NOT_FOUND", error: `未找到模型配置档：${profileId}` };
  }
  if (!target.baseUrl || !target.model) {
    return { ok: false, code: "INVALID_CONFIG", error: `模型「${target.name}」缺少 API 端点或模型名` };
  }
  const effKey = resolveProfileEffectiveKey(target, cur.profiles);
  if (!effKey) {
    return {
      ok: false,
      code: "MISSING_API_KEY",
      error: `模型「${target.name}」尚未配置 API Key，请先在「AI 引擎」中填写并保存密钥`,
    };
  }
  resetAiModelCooldowns();
  if (!options?.preserveFailover) {
    clearLastAiFailover();
  }
  const saved = saveAiSettings({
    activeProfileId: target.id,
    baseUrl: target.baseUrl,
    model: target.model,
    apiKey: effKey,
    temperature: target.temperature,
    maxCompletionTokens: target.maxCompletionTokens,
    extraBody: target.extraBody,
    autoFallbackOnError: Boolean(target.autoFallbackOnError),
    enabled: true,
  });
  const pub = publicAiSettings(saved);
  return {
    ok: true,
    settings: pub,
    activeProfile: pub.profiles.find((p) => p.id === target.id),
  };
}

/** 快捷修改单个模型档位的显示名称，不改动端点、密钥或其他参数。 */
export function renameAiModelProfile(
  profileId: string,
  name: string,
): {
  ok: boolean;
  error?: string;
  profile?: PublicAiModelProfile;
  settings?: ReturnType<typeof publicAiSettings>;
} {
  const cleanName = String(name ?? "").trim().slice(0, 60);
  if (!cleanName) {
    return { ok: false, error: "模型显示名称不能为空" };
  }
  const cur = getAiSettings();
  const target = cur.profiles.find((p) => p.id === profileId);
  if (!target) {
    return { ok: false, error: `未找到模型配置档：${profileId}` };
  }
  const nextProfiles = cur.profiles.map((p) =>
    p.id === profileId ? { ...p, name: cleanName } : p,
  );
  const saved = saveAiSettings({ profiles: nextProfiles });
  const pub = publicAiSettings(saved);
  return {
    ok: true,
    profile: pub.profiles.find((p) => p.id === profileId),
    settings: pub,
  };
}

/** 快捷切换单个模型档位的「查询失败自动切换」开关，不改动其他未保存草稿字段。 */
export function setAiModelAutoFallback(
  profileId: string,
  enabled: boolean,
): {
  ok: boolean;
  error?: string;
  profile?: PublicAiModelProfile;
  settings?: ReturnType<typeof publicAiSettings>;
} {
  const cur = getAiSettings();
  const target = cur.profiles.find((p) => p.id === profileId);
  if (!target) {
    return { ok: false, error: `未找到模型配置档：${profileId}` };
  }
  const nextProfiles = cur.profiles.map((p) =>
    p.id === profileId ? { ...p, autoFallbackOnError: Boolean(enabled) } : p,
  );
  const saved = saveAiSettings({
    profiles: nextProfiles,
    ...(cur.activeProfileId === profileId ? { autoFallbackOnError: Boolean(enabled) } : {}),
  });
  const pub = publicAiSettings(saved);
  return {
    ok: true,
    profile: pub.profiles.find((p) => p.id === profileId),
    settings: pub,
  };
}

/** 新增或更新模型档位（可选立即设为当前生效模型；支持同平台密钥自动共享）。 */
export function upsertAiModelProfile(input: {
  id?: string;
  name?: string;
  provider?: string;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  temperature?: number;
  maxCompletionTokens?: number;
  extraBody?: Record<string, unknown>;
  docUrl?: string;
  keyUrl?: string;
  autoFallbackOnError?: boolean;
  activate?: boolean;
  shareKeyWithProvider?: boolean;
  clearApiKey?: boolean;
}): {
  ok: boolean;
  error?: string;
  profile?: PublicAiModelProfile;
  settings?: ReturnType<typeof publicAiSettings>;
} {
  const cur = getAiSettings();
  const baseUrl = String(input.baseUrl ?? "").trim().replace(/\/+$/, "");
  const model = String(input.model ?? "").trim();
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, error: "请填写有效的 HTTP(S) API 端点（以 /v1 结尾）" };
  }
  if (!model) {
    return { ok: false, error: "请填写模型名称（注意区分大小写，如 Xing4.1-Preview）" };
  }
  const id =
    String(input.id ?? "").trim() ||
    `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const existing = cur.profiles.find((p) => p.id === id);
  const provider = String(input.provider ?? existing?.provider ?? inferAiProvider(baseUrl)).trim();
  const cleaned = normalizeProfile(
    {
      ...input,
      id,
      provider,
      baseUrl,
      model,
      isCustom: existing ? existing.isCustom : !AI_MODEL_PRESETS.some((x) => x.id === id),
    },
    existing,
  );
  if (!cleaned) return { ok: false, error: "模型参数不合法" };
  if (input.clearApiKey) {
    cleaned.apiKey = "";
  }

  let nextProfiles: Array<AiModelProfile & { clearApiKey?: boolean }> = existing
    ? cur.profiles.map((p) => (p.id === id ? (input.clearApiKey ? { ...cleaned, clearApiKey: true } : cleaned) : p))
    : [...cur.profiles, input.clearApiKey ? { ...cleaned, clearApiKey: true } : cleaned];

  // 清空同平台共享 Key（如 TeleAI 平台）时，一并清空同 provider 的 Key，避免仍通过同平台复用显示已配置
  if (input.clearApiKey && provider === "teleai") {
    nextProfiles = nextProfiles.map((p) => (p.provider === provider ? { ...p, apiKey: "", clearApiKey: true } : p));
  }

  // 若用户在 TeleAI 等同平台填写了新 Key 且勾选共享，同步填给同平台未配 Key 的模型
  const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (rawKey && !rawKey.startsWith("••••") && input.shareKeyWithProvider !== false && provider === "teleai") {
    nextProfiles = nextProfiles.map((p) =>
      p.provider === provider && !p.apiKey ? { ...p, apiKey: rawKey } : p,
    );
  }

  const effKey = resolveProfileEffectiveKey(cleaned, nextProfiles);
  const shouldActivate = Boolean(input.activate || cur.activeProfileId === id);
  if (shouldActivate) {
    resetAiModelCooldowns();
    if (input.activate && cur.activeProfileId !== id) {
      clearLastAiFailover();
    }
  }

  const nextDeletedPresetIds = (cur.deletedPresetIds ?? []).filter((x) => x !== cleaned.id);

  const saved = saveAiSettings({
    profiles: nextProfiles,
    deletedPresetIds: nextDeletedPresetIds,
    ...(shouldActivate
      ? {
          activeProfileId: cleaned.id,
          baseUrl: cleaned.baseUrl,
          model: cleaned.model,
          ...(effKey ? { apiKey: effKey } : {}),
          temperature: cleaned.temperature,
          maxCompletionTokens: cleaned.maxCompletionTokens,
          extraBody: cleaned.extraBody,
          autoFallbackOnError: Boolean(cleaned.autoFallbackOnError),
        }
      : {}),
  });
  // 用户修改了端点、模型名或重新填写密钥后，清除该模型此前的异常标记
  if (
    !existing ||
    existing.baseUrl !== cleaned.baseUrl ||
    existing.model !== cleaned.model ||
    (rawKey && !rawKey.startsWith("••••")) ||
    input.clearApiKey
  ) {
    clearProfileError(cleaned.id);
  }
  const pub = publicAiSettings(saved);
  return {
    ok: true,
    profile: pub.profiles.find((p) => p.id === cleaned.id),
    settings: pub,
  };
}

/** 手动清除某个模型档位的异常标记。 */
export function clearAiModelProfileError(profileId: string): {
  ok: boolean;
  error?: string;
  profile?: PublicAiModelProfile;
  settings?: ReturnType<typeof publicAiSettings>;
} {
  const cur = getAiSettings();
  const target = cur.profiles.find((p) => p.id === profileId);
  if (!target) {
    return { ok: false, error: `未找到模型配置档：${profileId}` };
  }
  clearProfileError(profileId);
  const pub = publicAiSettings(cur);
  return {
    ok: true,
    profile: pub.profiles.find((p) => p.id === profileId),
    settings: pub,
  };
}

export function deleteAiModelProfile(profileId: string): {
  ok: boolean;
  error?: string;
  settings?: ReturnType<typeof publicAiSettings>;
} {
  const cur = getAiSettings();
  if (cur.profiles.length <= 1) {
    return { ok: false, error: "至少需要保留 1 个 AI 模型配置，无法全部删除" };
  }
  if (cur.activeProfileId === profileId) {
    return { ok: false, error: "当前正在使用该模型，请先切换到其他模型后再删除" };
  }
  const target = cur.profiles.find((p) => p.id === profileId);
  if (!target) return { ok: false, error: "未找到该模型配置" };

  const isPreset = AI_MODEL_PRESETS.some((x) => x.id === profileId);
  const nextDeletedPresetIds = isPreset
    ? [...new Set([...(cur.deletedPresetIds ?? []), profileId])]
    : (cur.deletedPresetIds ?? []);

  clearProfileError(profileId);
  const saved = saveAiSettings({
    profiles: cur.profiles.filter((p) => p.id !== profileId),
    deletedPresetIds: nextDeletedPresetIds,
  });
  return { ok: true, settings: publicAiSettings(saved) };
}

/** 运行时是否真的能调 AI（开关开、端点与模型都有）。 */
export function aiReady(s = getAiSettings()): boolean {
  return s.enabled && Boolean(s.baseUrl && s.model);
}

/** 是否命中入口噪音初筛（求助/问价/版本更新补丁 + 用户自定义噪音词）。 */
export function matchesEntryNoise(title: string, s = getAiSettings()): boolean {
  if (!s.preFilterEnabled) return false;
  if (isNoiseTitle(title)) return true;
  if (s.customNoiseKeywords.length) {
    const lower = title.toLowerCase();
    if (s.customNoiseKeywords.some((kw) => lower.includes(kw.toLowerCase()))) return true;
  }
  return false;
}

/** 该数据源是否需要送入 AI 审核。返回 false 且非噪音时，纯白嫖源可视作自动通过。 */
export function shouldPassSourceToAi(sourceId: string, s = getAiSettings()): boolean {
  if (s.skipFreebieSources && FREEBIE_ONLY_SOURCES.has(sourceId)) return false;
  if (s.sourceMode === "exclude" && s.sourceIds.includes(sourceId)) return false;
  if (s.sourceMode === "only" && !s.sourceIds.includes(sourceId)) return false;
  return true;
}

export function feedbackStats(limit = 6): {
  positive: number;
  negative: number;
  positiveSamples: string[];
  negativeSamples: string[];
} {
  const n = Math.min(Math.max(Math.round(limit), 1), 15);
  try {
    const pos = get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE starred = 1")?.n ?? 0;
    const neg = get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE status = 'ignored'")?.n ?? 0;
    const positiveSamples = all<{ title: string }>(
      "SELECT title FROM items WHERE starred = 1 ORDER BY last_seen_at DESC LIMIT ?",
      n,
    ).map((r) => r.title.slice(0, 80));
    const negativeSamples = all<{ title: string }>(
      "SELECT title FROM items WHERE status = 'ignored' ORDER BY last_seen_at DESC LIMIT ?",
      n,
    ).map((r) => r.title.slice(0, 80));
    return { positive: pos, negative: neg, positiveSamples, negativeSamples };
  } catch {
    return { positive: 0, negative: 0, positiveSamples: [], negativeSamples: [] };
  }
}

/** 给前端的安全视图：密钥打码。 */
export function publicAiSettings(s = getAiSettings()) {
  return {
    apiKey: "",
    enabled: s.enabled,
    protocol: normalizeAiProtocol(s.protocol),
    baseUrl: s.baseUrl,
    model: s.model,
    maxItems: s.maxItems,
    batchSize: s.batchSize,
    concurrency: s.concurrency,
    timeoutSec: s.timeoutSec,
    preFilterEnabled: s.preFilterEnabled,
    customNoiseKeywords: s.customNoiseKeywords,
    skipFreebieSources: s.skipFreebieSources,
    sourceMode: s.sourceMode,
    sourceIds: s.sourceIds,
    extraPrompt: s.extraPrompt,
    systemPrompt: s.systemPrompt,
    learnFromFeedback: s.learnFromFeedback,
    feedbackLimit: s.feedbackLimit,
    aiDedupEnabled: s.aiDedupEnabled,
    aiDedupWindowHours: s.aiDedupWindowHours,
    activeProfileId: s.activeProfileId,
    profiles: toPublicProfiles(s.profiles),
    presets: AI_MODEL_PRESETS,
    temperature: s.temperature,
    maxCompletionTokens: s.maxCompletionTokens,
    extraBody: s.extraBody,
    autoFallbackOnError: Boolean(s.autoFallbackOnError),
    lastFailover: getLastAiFailover(),
    hasKey: Boolean(s.apiKey),
    keyHint: s.apiKey ? "••••" + s.apiKey.slice(-4) : "",
    ready: aiReady(s),
    promptIsDefault: !s.systemPrompt.trim(),
    defaultPrompt: DEFAULT_PROMPT,
  };
}

type BatchPromptContext = {
  sourceIds?: string[];
  categories?: string[];
  priceHint?: string;
};

function buildSystemPrompt(s: AiSettings, batchContext?: BatchPromptContext): string {
  const custom = s.systemPrompt.trim();
  const parts: string[] = [custom || DEFAULT_PROMPT];
  // 自定义/云端 system prompt 也要补分类清单，否则模型不知道 category 能取哪些值
  if (custom) parts.push("", CATEGORY_PROMPT_LINE, CATEGORY_DESC_LINE);
  if (s.extraPrompt.trim()) {
    parts.push("", "补充审核规则（务必优先遵守）：", s.extraPrompt.trim());
  }
  parts.push("", CLASSIFICATION_PROMPT);
  if (batchContext?.priceHint) {
    parts.push("", batchContext.priceHint);
  }
  if (!s.learnFromFeedback) return parts.join("\n");
  try {
    // 优先使用 SQLite 持久化自学习记忆（后台压缩偏好铁律 + 同源/同类 Top-K 人工纠偏错题本），定长极简且模型无关
    const learnedSection = buildSelfLearningPromptSection({
      sourceIds: batchContext?.sourceIds,
      categories: batchContext?.categories,
      limit: Math.min(Math.max(s.feedbackLimit || 6, 2), 8),
    });
    if (learnedSection) {
      parts.push("", learnedSection);
      return parts.join("\n");
    }
    // 冷启动兜底：尚无显式人工纠偏记录时，仅参考近期收藏正样本（不再把普通过期关闭当作负样本污染模型）
    const fb = feedbackStats(Math.min(s.feedbackLimit, 6));
    if (fb.positiveSamples.length) {
      parts.push("", "用户近期收藏的正样本（类似可优先保留）：" + fb.positiveSamples.map((t) => `「${t}」`).join("、"));
    }
  } catch {
    /* ignore */
  }
  return parts.join("\n");
}

type CallResult = { map: Map<number, AiVerdict>; ttfbMs: number };

const modelCooldownUntil = new Map<string, number>();

export function parseModelList(modelField: string): string[] {
  return modelField
    .split(/[,，\n]/)
    .map((m) => m.trim())
    .filter(Boolean);
}

export function getCandidateModels(modelField: string): string[] {
  const allModels = parseModelList(modelField);
  if (allModels.length <= 1) return allModels;
  const now = Date.now();
  const active = allModels.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  return active.length > 0 ? active : allModels;
}

export function markModelCooldown(model: string, status: number, errText: string): boolean {
  const lower = errText.toLowerCase();
  const isQuotaExhausted =
    status === 403 ||
    lower.includes("freetieronly") ||
    lower.includes("allocationquota") ||
    lower.includes("arrearage") ||
    lower.includes("insufficient_quota") ||
    lower.includes("quota");
  const isRateLimit = status === 429 || lower.includes("limit_requests") || lower.includes("rate_limit");
  const isModelUnavailable = status === 404 || lower.includes("model_not_found");

  if (isQuotaExhausted || isModelUnavailable) {
    modelCooldownUntil.set(model, Date.now() + 24 * 60 * 60 * 1000);
    return true;
  }
  if (isRateLimit) {
    modelCooldownUntil.set(model, Date.now() + 3 * 60 * 1000);
    return true;
  }
  return false;
}

export function buildExtraProviderParams(
  baseUrl: string,
  model: string,
  extraBody?: Record<string, unknown>,
  maxCompletionTokens?: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // 阿里云百炼 Qwen3/Qwen4/DeepSeek 等默认可能开思考模式；关闭可省 80%+ 输出 Token 并提速
  // 部分模型（如 glm-5.3）强制思考，不传 enable_thinking: false
  if (baseUrl.includes("aliyuncs.com") && !/^glm-/i.test(model)) {
    out.enable_thinking = false;
  }
  // 中国电信星辰大模型（TeleAI）：Xing4.1-Preview 默认开启深度思考，按官方文档传 chat_template_kwargs.enable_thinking=false
  // Xing4.0-29B-A4B 与 TeleChat3-438B-A24B 会自动忽略该字段且无副作用
  if (baseUrl.includes("teleai.com.cn")) {
    out.chat_template_kwargs = { enable_thinking: false };
  }
  if (typeof maxCompletionTokens === "number" && maxCompletionTokens > 0) {
    out.max_completion_tokens = maxCompletionTokens;
  }
  if (extraBody && typeof extraBody === "object") {
    Object.assign(out, extraBody);
  }
  return out;
}

function formatAiHttpError(status: number, errText: string, model: string): string {
  if (status === 401) return `鉴权失败 (HTTP 401)：请检查「${model}」的 API Key 是否正确且已开通对应模型`;
  if (status === 403) return `无权限或额度不足 (HTTP 403)：${errText.slice(0, 120)}`;
  if (status === 404) return `模型或端点不存在 (HTTP 404)：请核对模型名大小写（如 Xing4.1-Preview）及 /v1 端点`;
  if (status === 429) return `请求触发限流 (HTTP 429)：请稍后重试或降低并发批数`;
  return `AI HTTP ${status} ${errText.slice(0, 120)}`;
}

function briefErrorText(err: string, maxLen = 140): string {
  const clean = err.replace(/\s+/g, " ").trim();
  if (!clean) return "未知错误";
  return clean.length <= maxLen ? clean : clean.slice(0, maxLen) + "…";
}

function isDeterministicNonRetryableError(msg: string): boolean {
  return /HTTP (401|403|404)\b|鉴权失败|无权限或额度不足|模型或端点不存在/i.test(msg);
}

/** 当前模型配置档是否启用了「查询失败自动切换」。 */
export function isAutoFallbackEnabled(settings: AiSettings, profileId?: string): boolean {
  const activeId = profileId || settings.activeProfileId;
  const prof = Array.isArray(settings.profiles)
    ? settings.profiles.find((p) => p.id === activeId)
    : undefined;
  if (prof && typeof prof.autoFallbackOnError === "boolean") {
    return prof.autoFallbackOnError;
  }
  return Boolean(settings.autoFallbackOnError);
}

/** 判断某个模型档位是否「可用且支持查询失败自动切换」。 */
export function isProfileAvailableForFallback(
  profile: AiModelProfile,
  allProfiles: AiModelProfile[],
): boolean {
  if (!profile.autoFallbackOnError) return false;
  const baseUrl = String(profile.baseUrl ?? "").trim();
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return false;
  if (!String(profile.model ?? "").trim()) return false;
  const effKey = resolveProfileEffectiveKey(profile, allProfiles);
  return Boolean(effKey);
}

/**
 * 筛选可自动切换的备用模型列表：
 * - 若当前模型未启用「查询失败自动切换」，直接返回空数组（禁止自动切换）；
 * - 若已启用，则仅返回「非当前模型、未尝试过、已启用该选项且配置可用（含有效 API Key）」的模型档位。
 */
export function selectAutoFallbackProfiles(
  settings: AiSettings,
  currentProfileId?: string,
  excludedProfileIds?: ReadonlySet<string>,
): AiModelProfile[] {
  const activeId = currentProfileId || settings.activeProfileId;
  if (!isAutoFallbackEnabled(settings, activeId)) return [];
  const profiles = Array.isArray(settings.profiles) ? settings.profiles : [];
  const eligible = profiles.filter((p) => {
    if (p.id === activeId) return false;
    if (excludedProfileIds?.has(p.id)) return false;
    return isProfileAvailableForFallback(p, profiles);
  });
  // 优先尝试近期健康的备用模型，曾触发异常的模型排到后面作为兜底（如临时 429 恢复后仍可兜底）
  const healthMap = readProfileHealthMap();
  const healthy: AiModelProfile[] = [];
  const degraded: AiModelProfile[] = [];
  for (const p of eligible) {
    if (healthMap[p.id]) degraded.push(p);
    else healthy.push(p);
  }
  return [...healthy, ...degraded];
}

/** 基于指定模型档位构造运行时 AiSettings（自动解析同平台共享 Key）。 */
export function buildSettingsForProfile(base: AiSettings, profile: AiModelProfile): AiSettings {
  const profiles = Array.isArray(base.profiles) ? base.profiles : [];
  const effKey = resolveProfileEffectiveKey(profile, profiles);
  return {
    ...base,
    activeProfileId: profile.id,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: effKey,
    temperature: profile.temperature,
    maxCompletionTokens: profile.maxCompletionTokens,
    extraBody: profile.extraBody,
    autoFallbackOnError: Boolean(profile.autoFallbackOnError),
  };
}

function resolveProfileIdentity(settings: AiSettings, profileId?: string): { id: string; name: string; model: string } {
  const id = profileId || settings.activeProfileId || "";
  const prof = Array.isArray(settings.profiles) ? settings.profiles.find((p) => p.id === id) : undefined;
  return {
    id,
    name: prof?.name || settings.model || id || "当前模型",
    model: prof?.model || settings.model || "",
  };
}

function buildFailoverNotice(params: {
  status: AiFailoverNotice["status"];
  autoFallbackEnabled: boolean;
  from: { id: string; name: string; model: string };
  to?: AiModelProfile | null;
  error: string;
  failedCandidates?: AiFailoverCandidateFailure[];
}): AiFailoverNotice {
  const errShort = briefErrorText(params.error);
  const at = new Date().toISOString();
  if (params.status === "switched" && params.to) {
    return {
      status: "switched",
      switched: true,
      autoFallbackEnabled: true,
      fromProfileId: params.from.id,
      fromProfileName: params.from.name,
      fromModel: params.from.model,
      toProfileId: params.to.id,
      toProfileName: params.to.name,
      toModel: params.to.model,
      error: errShort,
      message: `原模型「${params.from.name}」查询异常（${errShort}），已自动切换至「${params.to.name}」（${params.to.model}）继续处理。`,
      ...(params.failedCandidates?.length ? { failedCandidates: params.failedCandidates } : {}),
      at,
    };
  }
  if (params.status === "no_candidate") {
    return {
      status: "no_candidate",
      switched: false,
      autoFallbackEnabled: true,
      fromProfileId: params.from.id,
      fromProfileName: params.from.name,
      fromModel: params.from.model,
      error: errShort,
      message: `模型「${params.from.name}」查询异常（${errShort}）；已开启「查询失败自动切换」，但没有其他可用且支持该选项的模型，已保留当前模型。`,
      at,
    };
  }
  if (params.status === "all_failed") {
    const triedNames = (params.failedCandidates ?? []).map((c) => `「${c.profileName}」`).join("、");
    return {
      status: "all_failed",
      switched: false,
      autoFallbackEnabled: true,
      fromProfileId: params.from.id,
      fromProfileName: params.from.name,
      fromModel: params.from.model,
      error: errShort,
      message: `模型「${params.from.name}」查询异常（${errShort}）；已尝试自动切换至 ${triedNames || "备用模型"} 均失败，无可用替代模型，已保留当前模型。`,
      ...(params.failedCandidates?.length ? { failedCandidates: params.failedCandidates } : {}),
      at,
    };
  }
  return {
    status: "disabled_error",
    switched: false,
    autoFallbackEnabled: false,
    fromProfileId: params.from.id,
    fromProfileName: params.from.name,
    fromModel: params.from.model,
    error: errShort,
    message: `模型「${params.from.name}」查询失败：${errShort}（未开启「查询失败自动切换」，已保留当前模型）`,
    at,
  };
}

function persistAutoFallbackSwitch(candidate: AiModelProfile): boolean {
  try {
    const persisted = getAiSettings();
    if (!persisted.profiles.some((p) => p.id === candidate.id)) return false;
    const res = switchAiModelProfile(candidate.id, { preserveFailover: true });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 通用单次 AI 查询自动切换执行器：
 * - 当前模型正常返回则直接返回；
 * - 若查询报错：
 *   1. 未开启「查询失败自动切换」→ 不切换，抛出带明确中文说明的错误；
 *   2. 已开启 → 仅尝试「可用且支持该选项」的其他模型；若命中可用模型则持久化切换并返回成功结果与切换通知；
 *      若没有可切换模型或候选均失败，则保留原模型并抛出明确错误。
 */
export async function executeWithProfileFallback<T>(options: {
  settings: AiSettings;
  profileId?: string;
  persistSwitch?: boolean;
  recordNotice?: boolean;
  onFailover?: (notice: AiFailoverNotice) => void;
  run: (targetSettings: AiSettings, profile: AiModelProfile | null) => Promise<T>;
}): Promise<{
  result: T;
  settings: AiSettings;
  profile: AiModelProfile | null;
  failover: AiFailoverNotice | null;
}> {
  const base = options.settings;
  const currentId = options.profileId || base.activeProfileId;
  const currentProfile = Array.isArray(base.profiles)
    ? (base.profiles.find((p) => p.id === currentId) ?? null)
    : null;
  const shouldPersist = options.persistSwitch !== false;
  const shouldRecord = options.recordNotice !== false;

  try {
    const result = await options.run(base, currentProfile);
    if (shouldRecord) noteAiQuerySuccess(currentId);
    return { result, settings: base, profile: currentProfile, failover: null };
  } catch (primaryErr) {
    const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const from = resolveProfileIdentity(base, currentId);
    const enabled = isAutoFallbackEnabled(base, currentId);

    if (!enabled) {
      const notice = buildFailoverNotice({
        status: "disabled_error",
        autoFallbackEnabled: false,
        from,
        error: primaryMsg,
      });
      if (shouldRecord) recordAiFailoverNotice(notice);
      options.onFailover?.(notice);
      const err = new Error(notice.message) as Error & { failover?: AiFailoverNotice };
      err.failover = notice;
      throw err;
    }

    const candidates = selectAutoFallbackProfiles(base, currentId);
    if (!candidates.length) {
      const notice = buildFailoverNotice({
        status: "no_candidate",
        autoFallbackEnabled: true,
        from,
        error: primaryMsg,
      });
      if (shouldRecord) recordAiFailoverNotice(notice);
      options.onFailover?.(notice);
      const err = new Error(notice.message) as Error & { failover?: AiFailoverNotice };
      err.failover = notice;
      throw err;
    }

    const failedCandidates: AiFailoverCandidateFailure[] = [];
    for (const candidate of candidates) {
      const candSettings = buildSettingsForProfile(base, candidate);
      try {
        const result = await options.run(candSettings, candidate);
        if (shouldPersist) persistAutoFallbackSwitch(candidate);
        const notice = buildFailoverNotice({
          status: "switched",
          autoFallbackEnabled: true,
          from,
          to: candidate,
          error: primaryMsg,
          failedCandidates,
        });
        if (shouldRecord) recordAiFailoverNotice(notice);
        options.onFailover?.(notice);
        console.warn(`[ai] ${notice.message}`);
        return { result, settings: candSettings, profile: candidate, failover: notice };
      } catch (candErr) {
        const candMsg = candErr instanceof Error ? candErr.message : String(candErr);
        failedCandidates.push({
          profileId: candidate.id,
          profileName: candidate.name,
          model: candidate.model,
          error: briefErrorText(candMsg, 100),
        });
      }
    }

    const notice = buildFailoverNotice({
      status: "all_failed",
      autoFallbackEnabled: true,
      from,
      error: primaryMsg,
      failedCandidates,
    });
    if (shouldRecord) recordAiFailoverNotice(notice);
    options.onFailover?.(notice);
    const err = new Error(notice.message) as Error & { failover?: AiFailoverNotice };
    err.failover = notice;
    throw err;
  }
}

async function callOnce(
  payload: { index: number; title: string; summary: string }[],
  s: AiSettings,
  batchContext?: BatchPromptContext,
): Promise<CallResult> {
  const timeoutMs = s.timeoutSec * 1000;
  const allowIntraModelSwitch = isAutoFallbackEnabled(s);
  const allCandidates = getCandidateModels(s.model);
  const candidates = allowIntraModelSwitch ? allCandidates : allCandidates.slice(0, 1);
  if (!candidates.length) throw new Error("未配置 AI 模型名称");

  const useResponses = normalizeAiProtocol(s.protocol) === "response";
  const endpoint = s.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  let lastError: Error | null = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const activeModel = candidates[i]!;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const t0 = Date.now();
    const tag = `[ai] (${activeModel}) batch n=${payload.length} idx=${payload[0]?.index ?? "-"}`;
    try {
      let content = "";
      let ttfb = 0;
      if (useResponses) {
        const res = await requestAiText(
          { baseUrl: s.baseUrl, apiKey: s.apiKey, model: activeModel, protocol: "response" },
          { system: buildSystemPrompt(s, batchContext), user: JSON.stringify(payload) },
          { signal: ac.signal },
        );
        content = res.content;
        ttfb = res.ttfbMs;
      } else {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(s.apiKey ? { authorization: "Bearer " + s.apiKey } : {}),
          },
          body: JSON.stringify({
            model: activeModel,
            temperature: typeof s.temperature === "number" && Number.isFinite(s.temperature) ? s.temperature : 0,
            ...buildExtraProviderParams(s.baseUrl, activeModel, s.extraBody, s.maxCompletionTokens),
            messages: [
              { role: "system", content: buildSystemPrompt(s, batchContext) },
              { role: "user", content: JSON.stringify(payload) },
            ],
          }),
          signal: ac.signal,
        });
        ttfb = Date.now() - t0;
        if (!res.ok) {
          const errText = (await res.text()).slice(0, 240);
          const shouldFailover = allowIntraModelSwitch && markModelCooldown(activeModel, res.status, errText);
          if (shouldFailover && i < candidates.length - 1) {
            console.warn(
              `[ai] 模型 ${activeModel} 额度耗尽或限流 (HTTP ${res.status})，自动切换至 ${candidates[i + 1]}`,
            );
            lastError = new Error(formatAiHttpError(res.status, errText, activeModel));
            continue;
          }
          throw new Error(formatAiHttpError(res.status, errText, activeModel));
        }
        const data = (await res.json()) as { model?: string; choices?: { message?: { content?: string } }[] };
        content = data.choices?.[0]?.message?.content ?? "";
      }
      console.log(`${tag} 完成 ${Date.now() - t0}ms（响应头 ${ttfb}ms）`);
      const expectedIndexes = payload.map((item) => item.index);
      const { verdicts, repaired, dropped } = normalizeModelVerdicts(content, expectedIndexes, activeModel);
      if (repaired > 0 || dropped > 0) {
        console.log(`${tag} 跨模型输出规范化：兼容修复 ${repaired} 处，丢弃异常 ${dropped} 条`);
      }
      const map = new Map<number, AiVerdict>();
      for (const [idx, v] of verdicts) {
        map.set(idx, {
          ...v,
          model: normalizeModelId(activeModel),
          tags: normalizeAiTags(v.tags),
        });
      }
      return { map, ttfbMs: ttfb };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (
        allowIntraModelSwitch &&
        i < candidates.length - 1 &&
        /HTTP (403|429|404)|FreeTierOnly|AllocationQuota/i.test(lastError.message)
      ) {
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error("所有配置的 AI 模型均不可用");
}

/** 使用当前生效的任意模型执行一次后台经验压缩（将累计人工纠偏提炼为 ≤6 条精炼偏好铁律）。 */
export async function runLearnedDigestDistillation(): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  version?: number;
  rules?: string[];
  failover?: AiFailoverNotice | null;
}> {
  const s = getAiSettings();
  if (!aiReady(s) || !s.apiKey) {
    return { ok: false, error: "当前 AI 模型未配置就绪，无法执行经验总结" };
  }
  let failover: AiFailoverNotice | null = null;
  const res = await distillLearnedDigestWithModel(async (prompt) => {
    const out = await executeWithProfileFallback({
      settings: s,
      onFailover: (notice) => {
        failover = notice;
      },
      run: async (target) => {
        const endpoint = target.baseUrl.replace(/\/+$/, "") + "/chat/completions";
        const activeModel = getCandidateModels(target.model)[0] ?? target.model;
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), Math.max(target.timeoutSec * 1000, 20_000));
        try {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + target.apiKey,
            },
            body: JSON.stringify({
              model: activeModel,
              temperature: 0.1,
              ...buildExtraProviderParams(target.baseUrl, activeModel, target.extraBody, Math.min(target.maxCompletionTokens ?? 1024, 1024)),
              messages: [{ role: "user", content: prompt }],
            }),
            signal: ac.signal,
          });
          if (!response.ok) {
            const errText = (await response.text()).slice(0, 200);
            throw new Error(formatAiHttpError(response.status, errText, activeModel));
          }
          const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
          return { text: data.choices?.[0]?.message?.content ?? "", model: activeModel };
        } finally {
          clearTimeout(timer);
        }
      },
    });
    return out.result;
  });
  return { ...res, ...(failover ? { failover } : {}) };
}

export type ReviewBatchEvent = {
  start: number;
  count: number;
  items: RawItem[];
  verdicts: Map<number, AiVerdict> | null;
  ttfbMs: number | null;
  error?: string;
  model?: string;
  failover?: AiFailoverNotice | null;
};

export type ReviewItemsHooks = {
  onBatch?: (ev: ReviewBatchEvent) => void;
  onFailover?: (notice: AiFailoverNotice) => void;
  /** 自动切换成功后是否持久化切换当前生效模型（默认 true） */
  persistSwitch?: boolean;
  /** 是否记录到全局最近切换/失败提示（默认 true） */
  recordFailover?: boolean;
};

function aiSummaryExcerpt(it: { summary?: string | null; content?: string | null }): string {
  const raw = (it.content || it.summary || "").replace(/\s+/g, " ").trim();
  if (raw.length <= 420) return raw;
  return `${raw.slice(0, 240)} … ${raw.slice(-170)}`;
}

/**
 * 送审并返回 index → verdict 的映射。未启用或全部失败返回 null。
 * 条目多于 maxItems 时按 maxItems 截断送审，按 batchSize / concurrency 并发执行。
 * 支持单模型「查询失败自动切换」：仅当当前模型开启该选项时，自动寻找其他可用且同样开启该选项的模型继续处理。
 */
export async function reviewItems(
  items: RawItem[],
  settings?: AiSettings,
  hooks?: ReviewItemsHooks,
): Promise<Map<number, AiVerdict> | null> {
  const baseSettings = settings ?? getAiSettings();
  if (!aiReady(baseSettings) || !items.length) return null;

  const shouldPersist = hooks?.persistSwitch !== false;
  const shouldRecord = hooks?.recordFailover !== false;

  const total = Math.min(items.length, baseSettings.maxItems);
  const merged = new Map<number, AiVerdict>();
  let ok = 0;

  let currentSettings: AiSettings = baseSettings;
  let currentProfileId = baseSettings.activeProfileId;
  const triedProfileIds = new Set<string>(currentProfileId ? [currentProfileId] : []);
  let failoverLock: Promise<void> | null = null;
  let latestFailoverNotice: AiFailoverNotice | null = null;
  let failoverExhaustedForProfileId: string | null = null;

  type Job = { start: number; chunk: RawItem[]; payload: { index: number; title: string; summary: string }[] };
  const jobs: Job[] = [];
  for (let start = 0; start < total; start += baseSettings.batchSize) {
    const chunk = items.slice(start, Math.min(start + baseSettings.batchSize, total));
    jobs.push({
      start,
      chunk,
      payload: chunk.map((it, i) => ({
        index: start + i,
        title: (it.title ?? "").slice(0, 140),
        summary: aiSummaryExcerpt(it),
      })),
    });
  }

  const callWithSingleRetry = async (
    payload: { index: number; title: string; summary: string }[],
    targetSettings: AiSettings,
    batchContext: BatchPromptContext,
    jobStart: number,
  ): Promise<CallResult> => {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await callOnce(payload, targetSettings, batchContext);
      } catch (err) {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        lastError = errorObj;
        if (attempt === 0 && !isDeterministicNonRetryableError(errorObj.message)) {
          console.log(`[ai] 重试 n=${payload.length} idx=${jobStart}：${errorObj.message.slice(0, 60)}`);
          continue;
        }
        console.log(`[ai] 放弃 n=${payload.length} idx=${jobStart}：${errorObj.message.slice(0, 60)}`);
        break;
      }
    }
    throw lastError ?? new Error("AI 查询失败");
  };

  const runJob = async (job: Job): Promise<CallResult | null> => {
    const priceHint = buildPriceContextForBatch(
      job.chunk.map((it, i) => ({
        index: job.start + i,
        title: it.title ?? "",
        summary: it.summary ?? null,
        url: it.url,
        sourceId: (it as { sourceId?: string }).sourceId,
      })),
    );
    const batchContext: BatchPromptContext = {
      sourceIds: [...new Set(job.chunk.map((it) => String((it as { sourceId?: string }).sourceId ?? "")).filter(Boolean))],
      categories: [...new Set(job.chunk.map((it) => String((it as { category?: string | null }).category ?? "")).filter(Boolean))],
      ...(priceHint ? { priceHint } : {}),
    };

    for (let hop = 0; hop < 3; hop += 1) {
      const usedSettings = currentSettings;
      const usedProfileId = currentProfileId;

      try {
        const res = await callWithSingleRetry(job.payload, usedSettings, batchContext, job.start);
        if (shouldRecord) noteAiQuerySuccess(usedProfileId);
        hooks?.onBatch?.({
          start: job.start,
          count: job.chunk.length,
          items: job.chunk,
          verdicts: res.map,
          ttfbMs: res.ttfbMs,
          model: usedSettings.model,
        });
        return res;
      } catch (err) {
        const primaryMsg = err instanceof Error ? err.message : String(err);

        // 并发批次中已有其他批次完成切换时，直接用新模型续跑当前批次
        if (currentProfileId !== usedProfileId) {
          continue;
        }

        const autoEnabled = isAutoFallbackEnabled(usedSettings, usedProfileId);
        if (!autoEnabled) {
          const notice = buildFailoverNotice({
            status: "disabled_error",
            autoFallbackEnabled: false,
            from: resolveProfileIdentity(usedSettings, usedProfileId),
            error: primaryMsg,
          });
          latestFailoverNotice = notice;
          if (shouldRecord) recordAiFailoverNotice(notice);
          hooks?.onFailover?.(notice);
          hooks?.onBatch?.({
            start: job.start,
            count: job.chunk.length,
            items: job.chunk,
            verdicts: null,
            ttfbMs: null,
            error: notice.message,
            model: usedSettings.model,
            failover: notice,
          });
          return null;
        }

        // 若另一个并发批次已经在寻找备用模型，等待其完成
        if (failoverLock) {
          await failoverLock;
          if (currentProfileId !== usedProfileId) {
            continue;
          }
          const errMsg = latestFailoverNotice?.message ?? primaryMsg;
          hooks?.onBatch?.({
            start: job.start,
            count: job.chunk.length,
            items: job.chunk,
            verdicts: null,
            ttfbMs: null,
            error: errMsg,
            model: usedSettings.model,
            failover: latestFailoverNotice,
          });
          return null;
        }

        if (failoverExhaustedForProfileId === usedProfileId && latestFailoverNotice) {
          hooks?.onBatch?.({
            start: job.start,
            count: job.chunk.length,
            items: job.chunk,
            verdicts: null,
            ttfbMs: null,
            error: latestFailoverNotice.message,
            model: usedSettings.model,
            failover: latestFailoverNotice,
          });
          return null;
        }

        let switchedRes: CallResult | null = null;
        let switchedNotice: AiFailoverNotice | null = null;
        let resolvedNotice: AiFailoverNotice | null = null;

        let releaseLock!: () => void;
        failoverLock = new Promise<void>((resolve) => {
          releaseLock = resolve;
        });

        try {
          if (currentProfileId === usedProfileId) {
            const from = resolveProfileIdentity(usedSettings, usedProfileId);
            const candidates = selectAutoFallbackProfiles(currentSettings, usedProfileId, triedProfileIds);
            if (!candidates.length) {
              resolvedNotice = buildFailoverNotice({
                status: "no_candidate",
                autoFallbackEnabled: true,
                from,
                error: primaryMsg,
              });
              failoverExhaustedForProfileId = usedProfileId;
              latestFailoverNotice = resolvedNotice;
              if (shouldRecord) recordAiFailoverNotice(resolvedNotice);
              hooks?.onFailover?.(resolvedNotice);
            } else {
              const failedCandidates: AiFailoverCandidateFailure[] = [];
              for (const candidate of candidates) {
                const candSettings = buildSettingsForProfile(currentSettings, candidate);
                try {
                  const candRes = await callOnce(job.payload, candSettings, batchContext);
                  currentSettings = candSettings;
                  currentProfileId = candidate.id;
                  triedProfileIds.add(candidate.id);
                  failoverExhaustedForProfileId = null;
                  if (shouldPersist) persistAutoFallbackSwitch(candidate);
                  switchedNotice = buildFailoverNotice({
                    status: "switched",
                    autoFallbackEnabled: true,
                    from,
                    to: candidate,
                    error: primaryMsg,
                    failedCandidates,
                  });
                  latestFailoverNotice = switchedNotice;
                  if (shouldRecord) recordAiFailoverNotice(switchedNotice);
                  hooks?.onFailover?.(switchedNotice);
                  console.warn(`[ai] ${switchedNotice.message}`);
                  switchedRes = candRes;
                  break;
                } catch (candErr) {
                  const candMsg = candErr instanceof Error ? candErr.message : String(candErr);
                  triedProfileIds.add(candidate.id);
                  failedCandidates.push({
                    profileId: candidate.id,
                    profileName: candidate.name,
                    model: candidate.model,
                    error: briefErrorText(candMsg, 100),
                  });
                }
              }

              if (!switchedRes) {
                resolvedNotice = buildFailoverNotice({
                  status: "all_failed",
                  autoFallbackEnabled: true,
                  from,
                  error: primaryMsg,
                  failedCandidates,
                });
                failoverExhaustedForProfileId = usedProfileId;
                latestFailoverNotice = resolvedNotice;
                if (shouldRecord) recordAiFailoverNotice(resolvedNotice);
                hooks?.onFailover?.(resolvedNotice);
              }
            }
          }
        } finally {
          failoverLock = null;
          releaseLock();
        }

        if (switchedRes) {
          hooks?.onBatch?.({
            start: job.start,
            count: job.chunk.length,
            items: job.chunk,
            verdicts: switchedRes.map,
            ttfbMs: switchedRes.ttfbMs,
            model: currentSettings.model,
            failover: switchedNotice,
          });
          return switchedRes;
        }

        if (currentProfileId !== usedProfileId) {
          continue;
        }

        const failNotice = resolvedNotice ?? latestFailoverNotice;
        hooks?.onBatch?.({
          start: job.start,
          count: job.chunk.length,
          items: job.chunk,
          verdicts: null,
          ttfbMs: null,
          error: failNotice?.message ?? primaryMsg,
          model: usedSettings.model,
          failover: failNotice,
        });
        return null;
      }
    }
    return null;
  };

  for (let i = 0; i < jobs.length; i += baseSettings.concurrency) {
    const wave = jobs.slice(i, i + baseSettings.concurrency);
    const results = await Promise.all(wave.map(runJob));
    for (const res of results) {
      if (!res) continue;
      for (const [k, v] of res.map) merged.set(k, v);
      ok += 1;
    }
  }

  return ok > 0 ? merged : null;
}

/** 连通性测试：支持传入表单草稿直接测试（无需先保存），返回完整判定维度、耗时与自动切换状态。 */
export async function testAiConnection(
  draft?: Partial<AiSettings> & { profileId?: string },
): Promise<{
  ok: boolean;
  ms: number;
  model: string;
  results: { title: string; keep: boolean; kind: string; category: string; obtain: string; quality: number | null; reason: string }[];
  error?: string;
  failover?: AiFailoverNotice | null;
  switched?: boolean;
  activeProfile?: PublicAiModelProfile;
  settings?: ReturnType<typeof publicAiSettings>;
}> {
  const cur = getAiSettings();
  const draftProfile = draft?.profileId
    ? cur.profiles.find((p) => p.id === draft.profileId)
    : cur.profiles.find((p) => p.id === cur.activeProfileId);
  const targetProfileId = draftProfile?.id ?? cur.activeProfileId;
  const fallbackKey = draftProfile ? resolveProfileEffectiveKey(draftProfile, cur.profiles) : cur.apiKey;
  const effectiveKey =
    typeof draft?.apiKey === "string" && draft.apiKey.trim() && !draft.apiKey.startsWith("••••")
      ? draft.apiKey.trim()
      : fallbackKey;
  const nextBaseUrl =
    typeof draft?.baseUrl === "string" && draft.baseUrl.trim()
      ? draft.baseUrl.trim().replace(/\/+$/, "")
      : (draftProfile?.baseUrl ?? cur.baseUrl);
  const nextModel =
    typeof draft?.model === "string" && draft.model.trim()
      ? draft.model.trim()
      : (draftProfile?.model ?? cur.model);
  const nextTemp =
    draft?.temperature !== undefined && Number.isFinite(Number(draft.temperature))
      ? Math.min(Math.max(Number(draft.temperature), 0), 2)
      : (draftProfile?.temperature ?? cur.temperature);
  const nextMaxTokens =
    draft?.maxCompletionTokens !== undefined && Number.isFinite(Number(draft.maxCompletionTokens))
      ? (Number(draft.maxCompletionTokens) > 0 ? Math.round(Number(draft.maxCompletionTokens)) : undefined)
      : (draftProfile?.maxCompletionTokens ?? cur.maxCompletionTokens);
  const nextExtraBody =
    draft?.extraBody !== undefined ? sanitizeExtraBody(draft.extraBody) : (draftProfile?.extraBody ?? cur.extraBody);
  const nextAutoFallback =
    typeof draft?.autoFallbackOnError === "boolean"
      ? draft.autoFallbackOnError
      : Boolean(draftProfile?.autoFallbackOnError ?? cur.autoFallbackOnError);

  const testProfiles = cur.profiles.map((p) =>
    p.id === targetProfileId
      ? {
          ...p,
          baseUrl: nextBaseUrl || p.baseUrl,
          model: nextModel || p.model,
          apiKey: effectiveKey || p.apiKey,
          ...(nextTemp !== undefined ? { temperature: nextTemp } : {}),
          ...(nextMaxTokens !== undefined ? { maxCompletionTokens: nextMaxTokens } : {}),
          ...(nextExtraBody ? { extraBody: nextExtraBody } : {}),
          autoFallbackOnError: nextAutoFallback,
        }
      : p,
  );

  const s: AiSettings = {
    ...cur,
    enabled: true, // 测试接口允许在开启总开关前先验证连通性
    activeProfileId: targetProfileId,
    profiles: testProfiles,
    baseUrl: nextBaseUrl,
    model: nextModel,
    apiKey: effectiveKey,
    temperature: nextTemp,
    maxCompletionTokens: nextMaxTokens,
    extraBody: nextExtraBody,
    autoFallbackOnError: nextAutoFallback,
    timeoutSec: numOr(draft?.timeoutSec, cur.timeoutSec, 5, 60),
    extraPrompt: typeof draft?.extraPrompt === "string" ? draft.extraPrompt : cur.extraPrompt,
    systemPrompt: typeof draft?.systemPrompt === "string" ? draft.systemPrompt : cur.systemPrompt,
    learnFromFeedback: typeof draft?.learnFromFeedback === "boolean" ? draft.learnFromFeedback : cur.learnFromFeedback,
    feedbackLimit: numOr(draft?.feedbackLimit, cur.feedbackLimit, 1, 15),
  };

  if (!s.baseUrl || !s.model) {
    return { ok: false, ms: 0, model: s.model, results: [], error: "请先填写 API 端点与模型名" };
  }
  if (!s.apiKey) {
    return { ok: false, ms: 0, model: s.model, results: [], error: `模型「${s.model}」未配置 API Key，请先填写密钥再测试` };
  }

  const samples: RawItem[] = [
    { externalId: "t1", url: "https://example.com/1", title: "【福利】送 5 个 500M 动态IP测试，先到先得", summary: "回复即可" },
    { externalId: "t2", url: "https://example.com/2", title: "[黑五特惠] RackNerd 2核2G KVM VPS 年付 $10.99", summary: "黑五促销" },
    { externalId: "t3", url: "https://example.com/3", title: "开源自托管轻量状态监控面板 v2.1 发布 (Docker/MIT)", summary: "GitHub 开源" },
    { externalId: "t4", url: "https://example.com/4", title: "谁有 ovh 年付 10% 优惠券哇", summary: "求优惠券" },
  ] as RawItem[];

  const t0 = Date.now();
  const jobId = startAiJob({
    stage: "test",
    label: "草稿配置连通测试",
    model: s.model,
    total: samples.length,
    totalBatches: Math.ceil(samples.length / s.batchSize),
  });
  let lastBatchErr: string | undefined;
  let failover: AiFailoverNotice | null = null;
  let actualModel = s.model;

  try {
    const map = await reviewItems(samples, s, {
      onFailover: (notice) => {
        failover = notice;
      },
      onBatch: (ev) => {
        if (ev.error) lastBatchErr = ev.error;
        if (ev.model && ev.verdicts) actualModel = ev.model;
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
            kind: isContentKind(v.kind) ? v.kind : keep ? "freebie" : "noise",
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
    const ms = Date.now() - t0;
    const notice = failover as AiFailoverNotice | null;
    if (!map) {
      const errMsg = notice?.message || lastBatchErr || "模型未返回有效结论（请检查端点/Key/模型名或超时设置）";
      finishAiJob(jobId, { error: errMsg });
      return {
        ok: false,
        ms,
        model: s.model,
        results: [],
        error: errMsg,
        ...(notice ? { failover: notice } : {}),
        switched: false,
      };
    }
    finishAiJob(jobId);
    const switched = Boolean(notice?.switched);
    const latestPub = switched ? publicAiSettings() : undefined;
    return {
      ok: true,
      ms,
      model: notice?.toModel || actualModel || s.model,
      results: samples.map((it, i) => {
        const v = map.get(i);
        const keep = v?.keep ?? false;
        const kind = isContentKind(v?.kind) ? v.kind : keep ? "freebie" : "noise";
        return {
          title: it.title,
          keep,
          kind,
          category: v?.category ?? "-",
          obtain: v?.obtain ?? "-",
          quality: typeof v?.quality === "number" ? v.quality : null,
          reason: v?.reason ?? "（无结论）",
        };
      }),
      ...(notice ? { failover: notice } : {}),
      switched,
      ...(latestPub
        ? {
            settings: latestPub,
            activeProfile: latestPub.profiles.find((p) => p.id === latestPub.activeProfileId),
          }
        : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    finishAiJob(jobId, { error: msg });
    return {
      ok: false,
      ms: Date.now() - t0,
      model: s.model,
      results: [],
      error: msg,
      ...(failover ? { failover } : {}),
      switched: false,
    };
  }
}

export { DEFAULT_PROMPT };
