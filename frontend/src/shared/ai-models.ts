/**
 * AI 模型预设注册表与多模型配置档类型（服务端 & 前端唯一数据源）。
 *
 * 如何扩展新模型：
 * 1. 接入新的 OpenAI 兼容厂商或模型时，只需在 `AI_MODEL_PRESETS` 中追加一条声明即可；
 * 2. 若厂商有专有请求体字段（例如 TeleAI 星辰的 `chat_template_kwargs` 或百炼的 `enable_thinking`），
 *    直接写在 `extraBody` 中，后端 `buildExtraProviderParams()` 会自动透传；
 * 3. 用户也可以在前端「AI 引擎 → + 添加自定义模型」中动态新增，无需改代码。
 */

export type AiModelPreset = {
  id: string;
  name: string;
  provider: string;
  providerLabel: string;
  baseUrl: string;
  model: string;
  description: string;
  temperature?: number;
  maxCompletionTokens?: number;
  extraBody?: Record<string, unknown>;
  docUrl?: string;
  keyUrl?: string;
  /** 是否默认开启「查询失败自动切换」 */
  autoFallbackOnError?: boolean;
  /** 是否默认出现在初始模型切换清单中 */
  defaultIncluded?: boolean;
};

export type AiModelProfile = {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature?: number;
  maxCompletionTokens?: number;
  extraBody?: Record<string, unknown>;
  docUrl?: string;
  keyUrl?: string;
  isCustom?: boolean;
  /** 是否开启「查询失败自动切换」：启用后当前模型出错时仅会切换到同样启用该选项且可用的模型 */
  autoFallbackOnError?: boolean;
};

export type AiModelHealth = {
  status: "error";
  /** 简短异常分类标签，如「触发限流 (429)」「鉴权失败 (401)」 */
  label: string;
  /** 最近一次错误详情 */
  error: string;
  /** 是否因本次异常触发了自动切换 */
  switchedAway?: boolean;
  /** 连续失败次数 */
  failCount: number;
  /** 最近一次异常时间（ISO 字符串） */
  at: string;
};

export type PublicAiModelProfile = Omit<AiModelProfile, "apiKey"> & {
  hasKey: boolean;
  keyHint: string;
  /** 该模型最近一次查询异常标记（成功调用、修改配置或手动清除后自动消失） */
  health?: AiModelHealth | null;
};

export type AiFailoverStatus = "switched" | "no_candidate" | "all_failed" | "disabled_error";

export type AiFailoverCandidateFailure = {
  profileId: string;
  profileName: string;
  model: string;
  error: string;
};

export type AiFailoverNotice = {
  status: AiFailoverStatus;
  switched: boolean;
  autoFallbackEnabled: boolean;
  fromProfileId: string;
  fromProfileName: string;
  fromModel: string;
  toProfileId?: string;
  toProfileName?: string;
  toModel?: string;
  error: string;
  message: string;
  failedCandidates?: AiFailoverCandidateFailure[];
  at: string;
};

export const TELEAI_DOC_URL = "https://www.teleai.com.cn/doc/cQo5DXMRNoHECdaPasOv/hjQ3zhABy0YZFlT3o42b";
export const TELEAI_KEY_URL = "https://console.teleai.com.cn/model-service-web/system-management/api-key";
export const TELEAI_BASE_URL = "https://api-maas.teleai.com.cn/v1";

export const AI_MODEL_PRESETS: AiModelPreset[] = [
  {
    id: "deepseek-chat",
    name: "DeepSeek Chat",
    provider: "deepseek",
    providerLabel: "DeepSeek 官方",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    description: "性价比高、JSON 遵循稳定，适合日常批量筛选",
    temperature: 0,
    docUrl: "https://api-docs.deepseek.com/",
    keyUrl: "https://platform.deepseek.com/api_keys",
    defaultIncluded: true,
  },
  {
    id: "teleai-xing4-1-preview",
    name: "星辰 Xing4.1-Preview",
    provider: "teleai",
    providerLabel: "中国电信 TeleAI",
    baseUrl: TELEAI_BASE_URL,
    model: "Xing4.1-Preview",
    description: "星辰 4.1 旗舰预览版（自动关闭深度思考以提速并输出稳定 JSON）",
    temperature: 0.2,
    maxCompletionTokens: 2048,
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
    docUrl: TELEAI_DOC_URL,
    keyUrl: TELEAI_KEY_URL,
    defaultIncluded: true,
  },
  {
    id: "teleai-xing4-0-29b",
    name: "星辰 Xing4.0-29B-A4B",
    provider: "teleai",
    providerLabel: "中国电信 TeleAI",
    baseUrl: TELEAI_BASE_URL,
    model: "Xing4.0-29B-A4B",
    description: "星辰 4.0 轻量全国产 MoE，响应快、成本低，适合高频福利初筛",
    temperature: 0.2,
    maxCompletionTokens: 2048,
    docUrl: TELEAI_DOC_URL,
    keyUrl: TELEAI_KEY_URL,
    defaultIncluded: true,
  },
  {
    id: "teleai-telechat3-438b",
    name: "星辰 TeleChat3-438B-A24B",
    provider: "teleai",
    providerLabel: "中国电信 TeleAI",
    baseUrl: TELEAI_BASE_URL,
    model: "TeleChat3-438B-A24B",
    description: "星辰 TeleChat3 大参数旗舰 MoE，复杂语义与结构化判定更精准",
    temperature: 0.2,
    maxCompletionTokens: 2048,
    docUrl: TELEAI_DOC_URL,
    keyUrl: TELEAI_KEY_URL,
    defaultIncluded: true,
  },
  {
    id: "openai-gpt-4o-mini",
    name: "GPT-4o mini",
    provider: "openai",
    providerLabel: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    description: "OpenAI 轻量通用模型，JSON 格式遵循度极高",
    temperature: 0,
    docUrl: "https://platform.openai.com/docs/api-reference/chat",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "dashscope-qwen-plus",
    name: "通义千问 Qwen-Plus",
    provider: "dashscope",
    providerLabel: "阿里云百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    description: "中文理解强，自动关闭思考模式以节省 Token",
    temperature: 0,
    extraBody: { enable_thinking: false },
    docUrl: "https://help.aliyun.com/zh/model-studio/",
    keyUrl: "https://bailian.console.aliyun.com/?apiKey=1",
  },
  {
    id: "openrouter-gemini-flash",
    name: "Gemini 2.5 Flash",
    provider: "openrouter",
    providerLabel: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemini-2.5-flash",
    description: "经 OpenRouter 聚合调用，速度极快",
    temperature: 0,
    docUrl: "https://openrouter.ai/docs",
    keyUrl: "https://openrouter.ai/keys",
  },
];

export const AI_PROVIDER_LABELS: Record<string, string> = {
  deepseek: "DeepSeek 官方",
  teleai: "中国电信 TeleAI",
  openai: "OpenAI",
  dashscope: "阿里云百炼",
  openrouter: "OpenRouter",
  custom: "自定义兼容端点",
};

export function inferAiProvider(baseUrl: string): string {
  const lower = baseUrl.toLowerCase();
  if (lower.includes("teleai.com.cn")) return "teleai";
  if (lower.includes("deepseek.com")) return "deepseek";
  if (lower.includes("openai.com")) return "openai";
  if (lower.includes("aliyuncs.com")) return "dashscope";
  if (lower.includes("openrouter.ai")) return "openrouter";
  return "custom";
}
