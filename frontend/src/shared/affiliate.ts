export type AffiliatePlatform =
  | "jd"
  | "taobao"
  | "pdd"
  | "vip"
  | "douyin"
  | "meituan"
  | "eleme";

export type AffiliatePlatformMeta = {
  key: AffiliatePlatform;
  label: string;
  shortLabel: string;
  domains: string[];
  docHint: string;
  requiredSummary: string;
};

export const AFFILIATE_PLATFORMS: AffiliatePlatformMeta[] = [
  {
    key: "jd",
    label: "京东联盟",
    shortLabel: "京东",
    domains: ["u.jd.com", "item.jd.com", "3.cn", "union-click.jd.com"],
    docHint: "折淘客 → 京东参数管理 / 授权你的京东联盟 ID（UnionID）",
    requiredSummary: "折淘客 appkey + 京东 unionId",
  },
  {
    key: "taobao",
    label: "淘宝 / 天猫",
    shortLabel: "淘宝",
    domains: ["m.tb.cn", "s.tb.cn", "s.click.taobao.com", "uland.taobao.com", "￥淘口令￥"],
    docHint: "折淘客 → 授权管理（获取 sid）+ PID管理（mm_xxx_xxx_xxx）",
    requiredSummary: "折淘客 appkey + 淘宝 sid + pid",
  },
  {
    key: "pdd",
    label: "拼多多（多多进宝）",
    shortLabel: "拼多多",
    domains: ["p.pinduoduo.com", "mobile.yangkeduo.com"],
    docHint: "拼多多开放平台 app_key/secret + 多多进宝推广位 pid（需先在折淘客完成授权备案）",
    requiredSummary: "折淘客 appkey + pdd_app_key + pdd_app_secret + pid",
  },
  {
    key: "vip",
    label: "唯品会",
    shortLabel: "唯品会",
    domains: ["t.vip.com", "m.vip.com", "click.union.vip.com"],
    docHint: "折淘客 → 唯品会账号授权（获取 sid）",
    requiredSummary: "折淘客 appkey + 唯品会 sid",
  },
  {
    key: "douyin",
    label: "抖音电商",
    shortLabel: "抖音",
    domains: ["v.douyin.com", "z.douyin.com", "haohuo.jinritemai.com"],
    docHint: "折淘客 → 授权管理（获取抖音 sid）",
    requiredSummary: "折淘客 appkey + 抖音 sid",
  },
  {
    key: "meituan",
    label: "美团（外卖/闪购/团购）",
    shortLabel: "美团",
    domains: ["dpurl.cn", "click.meituan.com", "i.meituan.com"],
    docHint: "折淘客 → 授权管理（获取美团 sid）",
    requiredSummary: "折淘客 appkey + 美团 sid",
  },
  {
    key: "eleme",
    label: "饿了么 / 淘宝闪购",
    shortLabel: "饿了么",
    domains: ["u.ele.me", "fc.ele.me", "ele.me"],
    docHint: "折淘客 → 授权管理（获取饿了么 sid）",
    requiredSummary: "折淘客 appkey + 饿了么 sid",
  },
];

export const AFFILIATE_PLATFORM_LABEL: Record<AffiliatePlatform | "unknown", string> = {
  jd: "京东",
  taobao: "淘宝/天猫",
  pdd: "拼多多",
  vip: "唯品会",
  douyin: "抖音",
  meituan: "美团",
  eleme: "饿了么",
  unknown: "其他链接",
};

export type AffiliateSettings = {
  enabled: boolean;
  /** 推送通知（Telegram/Webhook）前自动将电商链接替换为自己的返利链接 */
  autoConvertInPush: boolean;
  /** 自动展开第三方短链中转（如 *.yuebai.love / u9c.cn / 5zis.cn）再识别目标平台 */
  resolveShortRedirects: boolean;
  /** 生成发单文案的可选头部前缀（留空不加） */
  shareHeader: string;
  /** 生成发单文案的可选尾部签名（留空不加） */
  shareFooter: string;
  /** 折淘客通用对接秘钥 appkey */
  zhetaokeAppKey: string;
  jd: {
    enabled: boolean;
    unionId: string;
    positionId: string;
    subUnionId: string;
    chainType: "1" | "2" | "3";
  };
  taobao: {
    enabled: boolean;
    sid: string;
    pid: string;
    relationId: string;
    /** 转链后优先在发单文案中附带淘口令（便于微信直接复制打开手淘） */
    preferTkl: boolean;
  };
  pdd: {
    enabled: boolean;
    pddAppKey: string;
    pddAppSecret: string;
    pid: string;
    customParameters: string;
  };
  vip: {
    enabled: boolean;
    sid: string;
    chanTag: string;
  };
  douyin: {
    enabled: boolean;
    sid: string;
    externalInfo: string;
  };
  meituan: {
    enabled: boolean;
    sid: string;
    linkType: "1" | "2" | "5";
    customerId: string;
  };
  eleme: {
    enabled: boolean;
    sid: string;
    defaultActivityId: string;
    customerId: string;
  };
};

export type PlatformReadiness = {
  platform: AffiliatePlatform;
  enabled: boolean;
  ready: boolean;
  missing: string[];
};

export type PublicAffiliateSettings = Omit<AffiliateSettings, "zhetaokeAppKey" | "pdd"> & {
  hasZhetaokeAppKey: boolean;
  zhetaokeAppKeyHint: string;
  pdd: Omit<AffiliateSettings["pdd"], "pddAppSecret"> & {
    hasPddAppSecret: boolean;
    pddAppSecretHint: string;
  };
  readiness: Record<AffiliatePlatform, PlatformReadiness>;
  cacheCount: number;
};

export type ConvertedLinkResult = {
  original: string;
  kind: "url" | "tkl";
  resolvedUrl?: string;
  platform: AffiliatePlatform | "unknown";
  platformLabel: string;
  status: "converted" | "skipped_unconfigured" | "skipped_unsupported" | "failed";
  convertedUrl?: string;
  convertedTkl?: string;
  title?: string;
  price?: string;
  commission?: string;
  fromCache?: boolean;
  error?: string;
};

export type AffiliateConvertResponse = {
  ok: boolean;
  itemId?: number;
  title?: string;
  originalText: string;
  convertedText: string;
  shareCopy: string;
  links: ConvertedLinkResult[];
  stats: {
    total: number;
    converted: number;
    skipped: number;
    failed: number;
    cached: number;
  };
  elapsedMs: number;
};
