import { REVOKED_FREE } from "./evidence.ts";
/** 从标题/摘要里判定「要花多少钱」，用于「最高 willing to pay」筛选。 */

export type PriceInfo = {
  /** 归一化到人民币的金额；null 表示未知（不是 0） */
  price: number | null;
  /** 原始币种，便于展示 */
  currency: "CNY" | "USD" | null;
  /** 明确免费/白嫖 */
  isFree: boolean;
};

const USD_TO_CNY = 7.2;

const FREE = /免费|白嫖|(?:^|[^\d.])0(?:\.0+)?\s*元|零元|[$¥￥]\s*0(?:\.0+)?(?![\d.])|限免|白送|白给|免单|不要钱|免费领|报名领|免费送|每天送|每日送|\bfree(?:bie)?\b/i;
const FAKE_FREE = /\bfree\s+(?:shipping|delivery|returns?|pickup|update|cancellation)\b|免运费|免邮|包邮|免费更新|免费升级|免费取消|免费退改/gi;

type PatternSpec = { re: RegExp; currency: "CNY" | "USD"; finalLabel?: boolean };

/** 只有这几种表达才是「你要付的钱」，避免把「省 30 块」「200 元耳机怎么选」「减 647.87 元」当成价格。 */
const PATTERNS: PatternSpec[] = [
  // 明确实付/到手/现价等成交标签（兼容紧跟 `/件`、`包邮` 等尾缀）
  {
    re: /(?:最终到手价?|实付(?:到手价?)?|到手价?|现价|秒杀价|拼单价|拍下)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元/g,
    currency: "CNY",
    finalLabel: true,
  },
  {
    re: /(?:最终到手价?|实付(?:到手价?)?|到手价?|现价|拍下)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)(?=\s*$|\s|[,，。!！)）+/]|包邮)/g,
    currency: "CNY",
    finalLabel: true,
  },
  { re: /[¥￥]\s*(\d+(?:\.\d+)?)/g, currency: "CNY" },
  { re: /(?:最低|仅需|只需|只要|低至|折后|券后|补贴后|优惠后|原价\s*)?\s*(\d+(?:\.\d+)?)\s*元\s*(?:起|购|入手|到手|拿下|带走)/g, currency: "CNY" },
  { re: /(?:最低|仅需|只需|只要|低至|折后|券后|补贴后|优惠后)\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元/g, currency: "CNY" },
  // 线报酷等实物福利常见尾部实付写法：「金典纯牛奶250ml*16盒 66.23元」「最终到手价3671.24元/件」
  { re: /(?:^|[\s，,、/])\s*(\d+(?:\.\d+)?)\s*元(?=\s*$|\s|[,，。!！)）+/])/g, currency: "CNY" },
  { re: /(\d+(?:\.\d+)?)\s*元\s*[/每]\s*(?:月|年|季)/g, currency: "CNY" },
  { re: /(\d+(?:\.\d+)?)\s*(?:美元|USD\b)/gi, currency: "USD" },
  { re: /\$\s*(\d+(?:\.\d+)?)/g, currency: "USD" },
];

/** 命中位置前面（紧邻同一小句内）出现这些词，说明这个数字是折扣/补贴/门槛/原价/非售价。 */
const NEGATIVE_DIRECT =
  /(?:省|立省|贵|涨|降价?|直降|价值|原价|日常价|参考价|市场价|吊牌价|发售价|满|返现?|抵扣?|可抵|优惠|补贴|券|减(?:免|掉|去)?|股价|市值|卖掉|售价为|售价约|收入|亏|(?<!配)送(?!(?:礼|货|达|餐))|赠(?!品推荐)|抽|奖|赢|领取|获得|累计|最高|定金|押金)(?![后价])/;

/** 允许「券后 / 补贴后 / 优惠后 / 折后 / 满减后」直接修饰后面的到手价格。 */
const AFTER_DISCOUNT_SUFFIX = /(?:优惠|补贴|领券|券|折扣?|折|满减|立减|直降|降价?|抵扣|国补|减)后\s*(?:仅需?|只要?|低至|到手价?|实付|价格?为?)?\s*[:：]?\s*[¥￥$]?\s*$/;

/** 命中位置紧随其后的词若是券/卡/礼金/补贴/门槛组合，也说明不是商品售价。 */
const NEGATIVE_AFTER =
  /^\s*(?:优惠券|补贴券|消费券|代金券|抵用券|现金券|立减券|满减券|折扣券|满减|券|购物金|购物卡|超市卡|礼品卡|首单礼金|礼金|红包|补贴|京豆|淘金币|抵扣|减免|定金|押金)/;

/** `￥200-25` 这类满减门槛表达式。 */
const COUPON_RANGE_AFTER = /^\s*[-－—]\s*\d+(?:\.\d+)?(?:\s*(?:元|块)?(?:券|立减|超级补贴|补贴|优惠))?/;

/** 折合单价（如 `0.008元/页`、`2.7元/盒`、`9.9/瓶`、`9.9元/件`）；`/月|/年|/季` 属于订阅周期价格不算拆单价。 */
const UNIT_BREAKDOWN_AFTER =
  /^\s*(?:[/每]\s*(?:页|张|片|支|只|颗|粒|条|袋|包|盒|瓶|罐|听|抽|卷|斤|公斤|千克|kg|克|g|升|l|毫升|ml|份|双|对|次|本|册|杯|个|套|组|箱|提|件|平米|㎡)|元\s*[/每]\s*(?:页|张|片|支|只|颗|粒|条|袋|包|盒|瓶|罐|听|抽|卷|斤|公斤|千克|kg|克|g|升|l|毫升|ml|份|双|对|次|本|册|杯|个|套|组|箱|提|件|平米|㎡))/i;

const UNIT_BREAKDOWN_BEFORE = /(?:折合|才折|合每|单[只支片瓶盒袋斤件]约?)\s*[¥￥$]?\s*$/;

function contextIsNegative(text: string, index: number, matchText: string): boolean {
  const rawBefore = text.slice(Math.max(0, index - 14), index);
  // 只看同一子句内紧邻数字前方的修饰语，避免跨逗号把前一小句的「优惠：」误伤后面的实付价
  const clauseBefore = rawBefore.split(/[,，。；;!！?？\n:：]/).pop() ?? rawBefore;
  const cleanedBefore = clauseBefore.replace(AFTER_DISCOUNT_SUFFIX, "");
  // 但「恢复原价」已在上游替换成「恢复现价」，其余窗口内如仍紧跟原价/价值/减/补贴等词则排除
  if (NEGATIVE_DIRECT.test(cleanedBefore.slice(-8))) return true;

  const after = text.slice(index + matchText.length, index + matchText.length + 24);
  if (NEGATIVE_AFTER.test(after)) return true;
  if (!/元/.test(matchText) && COUPON_RANGE_AFTER.test(after)) return true;

  const beforeEnglish = text.slice(Math.max(0, index - 36), index);
  return (
    /(?:original(?:\s+price)?|normally|worth|valued\s+at|(?:retail|regular)(?:\s+price)?|value\s*(?:of|:)?)\s*$/i.test(beforeEnglish) ||
    /^(?:[$￥¥]\s*)?\d+(?:\.\d+)?\s*(?:美元|USD)?\s*(?:价值|\bvalue\b|\bworth\b)/i.test(text.slice(index, index + 60))
  );
}

type Candidate = {
  value: number;
  currency: "CNY" | "USD";
  inTitle: boolean;
  finalLabel: boolean;
  unitBreakdown: boolean;
};

function collectCandidates(segment: string, inTitle: boolean): Candidate[] {
  const out: Candidate[] = [];
  for (const { re, currency, finalLabel } of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(segment))) {
      const raw = Number(m[1]);
      if (!Number.isFinite(raw) || raw <= 0 || raw > 1_000_000) continue;
      if (contextIsNegative(segment, m.index, m[0])) continue;
      const cny = currency === "USD" ? raw * USD_TO_CNY : raw;
      const before = segment.slice(Math.max(0, m.index - 10), m.index);
      const after = segment.slice(m.index + m[0].length, m.index + m[0].length + 20);
      const isUnit = !finalLabel && (UNIT_BREAKDOWN_AFTER.test(after) || UNIT_BREAKDOWN_BEFORE.test(before));
      out.push({
        value: cny,
        currency,
        inTitle,
        finalLabel: Boolean(finalLabel),
        unitBreakdown: isUnit,
      });
    }
  }
  return out;
}

export function extractPrice(title: string, summary?: string | null): PriceInfo {
  const rawTitle = title ?? "";
  const rawSummary = summary ?? "";
  const text = rawTitle + " " + rawSummary;
  // 免费只从标题确认；撤销通知可来自摘要，不能继续存成零元。
  const strippedTitle = rawTitle.replace(FAKE_FREE, " ");
  const revoked = REVOKED_FREE.test(text);
  const isFree = !revoked && FREE.test(strippedTitle);
  // 恢复原价是当前价；仍保留对赠品价值、历史原价和优惠额的排除。
  const normalizeRevoked = (s: string) => (revoked ? s.replace(/恢复\s*(?:原价|正常价)/g, "现价") : s);
  const freeTrial =
    isFree &&
    /免费试用|免费体验|首月免费|free\s+trial/i.test(rawTitle) &&
    /到期|之后|试用后|次月|\b(?:then|thereafter|after)\b/i.test(text);

  const candidates = [
    ...collectCandidates(normalizeRevoked(rawTitle), true),
    ...collectCandidates(normalizeRevoked(rawSummary), false),
  ];

  // 优先级：1) 标题中明确非单价拆分的标价 → 2) 摘要里明确实付/到手价（非拆单价）→ 3) 其它非拆单价 → 4) 仅剩折合单价时的兜底
  const pickMin = (pool: Candidate[]): Candidate | null => {
    let min: Candidate | null = null;
    for (const c of pool) {
      if (!min || c.value < min.value) min = c;
    }
    return min;
  };

  const best =
    pickMin(candidates.filter((c) => c.inTitle && !c.unitBreakdown)) ??
    pickMin(candidates.filter((c) => c.finalLabel && !c.unitBreakdown)) ??
    pickMin(candidates.filter((c) => !c.unitBreakdown)) ??
    pickMin(candidates);

  // 实付价格优先于附赠免费；明确在试用之后才收费的仍按当前零元。
  if (isFree && (!best || freeTrial)) return { price: 0, currency: best?.currency ?? "CNY", isFree: true };
  if (!best) return { price: null, currency: null, isFree: false };
  return { price: Math.round(best.value * 100) / 100, currency: best.currency, isFree: false };
}
