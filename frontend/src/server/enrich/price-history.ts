/**
 * 商品历史低价库与跨平台 / 跨时段比价引擎（阶段一 + 阶段二全量实现）。
 *
 * 核心原则：
 * 1. 被动流式沉淀（零外部电商爬虫、零反爬风控风险），数据独立于 items 过期清理永久保存；
 * 2. 折合标准单价（元/包、元/kg、元/L、元/件、元/年等）实现跨规格与跨平台（京东/天猫/拼多多/抖音/Steam）可比；
 * 3. 离群值与定金/试用装防呆：防止脏价污染历史最低价，同时支持人工一键标记/删除异常价点；
 * 4. 审核前 <1ms 回注历史低价与近 90 天均价给 AI（DeepSeek / 星辰等通用），大幅提升神价与伪优惠识别精度。
 */
import { all, get, run, tx } from "../db.ts";
import { extractPrice } from "./pricing.ts";

export type PricePlatform = "jd" | "tmall" | "pdd" | "douyin" | "meituan" | "steam" | "epic" | "vps" | "other";
export type PromoType = "direct" | "coupon" | "bundle" | "subsidy";
export type PriceSignal = "record_low" | "great_deal" | "normal" | "high";

export const PLATFORM_LABELS: Record<PricePlatform, string> = {
  jd: "京东",
  tmall: "淘宝/天猫",
  pdd: "拼多多",
  douyin: "抖音",
  meituan: "美团",
  steam: "Steam",
  epic: "Epic",
  vps: "云主机/VPS",
  other: "其他平台",
};

export const PROMO_LABELS: Record<PromoType, string> = {
  direct: "直降",
  coupon: "领券",
  bundle: "凑单满减",
  subsidy: "百亿补贴/国补",
};

export type ExtractedProductSpec = {
  productKey: string;
  brand: string;
  canonicalName: string;
  platform: PricePlatform;
  promoType: PromoType;
  totalPrice: number;
  quantity: number;
  unit: string;
  unitPrice: number;
  isSuspectOutlier: boolean;
};

export type ProductCatalogRow = {
  product_key: string;
  brand: string;
  canonical_name: string;
  category: string;
  std_unit: string;
  hist_low_unit_price: number | null;
  p10_unit_price: number | null;
  avg_90d_unit_price: number | null;
  best_platform: string;
  sample_count: number;
  first_seen_at: string;
  last_seen_at: string;
};

export type PriceObservationRow = {
  id: number;
  product_key: string;
  item_id: number | null;
  platform: string;
  source_id: string;
  title: string;
  total_price: number;
  quantity: number;
  unit: string;
  unit_price: number;
  promo_type: string;
  is_outlier: number;
  observed_at: string;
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
    signal: PriceSignal | null;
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

/** 常见高频标品品牌词库（零 Token 即可完成日用快消、数码家电与主流云商实体对齐）。 */
const KNOWN_BRANDS: string[] = [
  // 日用纸品 / 家清 / 个护
  "维达", "清风", "心相印", "得宝", "洁柔", "漫花", "植护", "蓝月亮", "立白", "奥妙", "超能", "雕牌", "碧浪", "汰渍", "威露士",
  "滴露", "舒肤佳", "六神", "力士", "多芬", "海飞丝", "潘婷", "清扬", "沙宣", "飘柔", "欧莱雅", "资生堂", "高露洁", "佳洁士",
  "云南白药", "黑人", "好来", "舒适达", "参半", "狮王", "飞科", "吉列", "大宝", "妮维雅", "凡士林", "曼秀雷敦", "适乐肤",
  "护舒宝", "苏菲", "七度空间", "帮宝适", "好奇", "尤妮佳", "全棉时代", "babycare", "冈本", "杜蕾斯", "杰士邦",
  // 食品 / 饮品 / 生鲜 / 宠物
  "伊利", "蒙牛", "特仑苏", "金典", "光明", "认养一头牛", "君乐宝", "农夫山泉", "怡宝", "百岁山", "元气森林", "康师傅", "统一",
  "可口可乐", "百事可乐", "雪碧", "东鹏", "红牛", "王老吉", "加多宝", "瑞幸", "雀巢", "星巴克", "三顿半", "隅田川", "麦斯威尔",
  "三只松鼠", "良品铺子", "百草味", "洽洽", "徐福记", "旺旺", "乐事", "好丽友", "奥利奥", "卫龙", "双汇", "金龙鱼", "福临门",
  "鲁花", "海天", "千禾", "李锦记", "太太乐", "老干妈", "五芳斋", "思念", "三全", "安井", "湾仔码头", "白象", "今麦郎", "汤达人",
  "皇家", "渴望", "爱肯拿", "麦富迪", "网易严选", "伯纳天纯", "鲜朗", "诚实一口", "蓝氏", "伟嘉",
  // 数码 / 家电 / 外设 / 运动服饰
  "苹果", "Apple", "iPhone", "iPad", "AirPods", "MacBook", "华为", "HUAWEI", "荣耀", "小米", "Redmi", "红米", "OPPO", "vivo", "一加",
  "三星", "索尼", "Sony", "微软", "任天堂", "Switch", "联想", "ThinkPad", "拯救者", "华硕", "ROG", "惠普", "戴尔", "微星",
  "罗技", "雷蛇", "达尔优", "腹灵", "VGN", "迈从", "致态", "铠侠", "金士顿", "闪迪", "西数", "西部数据", "希捷", "海康", "梵想",
  "绿联", "安克", "Anker", "酷态科", "倍思", "公牛", "飞利浦", "松下", "美的", "格力", "海尔", "苏泊尔", "九阳", "小熊", "米家",
  "石头", "追觅", "科沃斯", "戴森", "徕芬", "博朗", "欧乐B", "KTC", "HKC", "泰坦军团", "AOC", "优衣库", "迪卡侬", "耐克", "Nike",
  "阿迪达斯", "Adidas", "安踏", "李宁", "特步", "鸿星尔克", "波司登", "蕉内", "蕉下", "ubras",
  // 云主机 / 会员
  "RackNerd", "搬瓦工", "BandwagonHost", "CloudCone", "GreenCloud", "DMIT", "阿里云", "腾讯云", "华为云", "百度网盘", "夸克网盘",
  "哔哩哔哩", "B站", "爱奇艺", "腾讯视频", "优酷", "网易云音乐", "QQ音乐", "京东PLUS", "淘宝88VIP", "美团神会员",
];

const PRODUCT_NOUNS: string[] = [
  "抽纸", "卷纸", "湿厕纸", "湿巾", "厨房纸", "洗脸巾", "洗衣液", "洗衣凝珠", "洗洁精", "柔顺剂", "消毒液", "洁厕灵",
  "沐浴露", "洗发水", "护发素", "牙膏", "牙刷", "电动牙刷", "漱口水", "洗面奶", "面霜", "防晒霜", "润唇膏", "护手霜",
  "卫生巾", "纸尿裤", "拉拉裤", "安全套", "避孕套", "纯牛奶", "鲜牛乳", "牛奶", "酸奶", "矿泉水", "苏打水", "气泡水", "可乐", "咖啡", "咖啡液",
  "挂耳咖啡", "冻干咖啡", "方便面", "泡面", "螺蛳粉", "火腿肠", "吐司", "面包", "水饺", "饺子", "云吞", "馄饨", "坚果", "瓜子", "薯片", "饼干", "巧克力", "花生油", "菜籽油",
  "玉米油", "橄榄油", "大米", "面粉", "酱油", "生抽", "蚝油", "猫粮", "狗粮", "猫砂", "猫条", "冻干", "罐头", "零食", "脐橙", "苹果", "牛肉", "猪肉", "鸡胸肉", "鸡蛋",
  "耳机", "蓝牙耳机", "手机", "平板", "充电宝", "充电头", "数据线", "插线板", "固态硬盘", "SSD", "内存条", "U盘", "移动硬盘",
  "鼠标", "键盘", "机械键盘", "显示器", "路由器", "电动剃须刀", "吹风机", "电饭煲", "空气炸锅", "扫地机器人", "净水器",
  "T恤", "冲锋衣", "羽绒服", "跑鞋", "运动鞋", "袜子", "内裤", "大会员", "超级会员", "年卡", "季卡", "月卡", "VPS",
];

const DEPOSIT_OR_TRIAL_RE = /定金|订金|预约金|试用装|体验装|派样|小样|1片装|单片装|空盒|运费险|补差价|链接拍|代下单/i;

export function detectPlatform(title: string, summary?: string | null, url?: string, sourceId?: string): PricePlatform {
  const hay = `${title} ${summary ?? ""} ${url ?? ""}`.toLowerCase();
  if (sourceId === "steam-free" || sourceId === "rss-reddit-freegamesonsteam" || hay.includes("steampowered.com") || /\bsteam\b/.test(hay)) {
    return "steam";
  }
  if (sourceId === "epic-free" || hay.includes("epicgames.com")) return "epic";
  if (hay.includes("jd.com") || hay.includes("jingxi") || /京东|京喜|狗东/.test(hay)) return "jd";
  if (hay.includes("tmall.com") || hay.includes("taobao.com") || /天猫|淘宝|淘金币|88vip|猫超/.test(hay)) return "tmall";
  if (hay.includes("pinduoduo") || hay.includes("yangkeduo") || /拼多多|pdd|多多|百亿补贴/.test(hay)) return "pdd";
  if (hay.includes("douyin") || /抖音|抖超/.test(hay)) return "douyin";
  if (hay.includes("meituan") || /美团|闪购/.test(hay)) return "meituan";
  if (sourceId === "rss-lowendbox" || /\bvps\b|kvm|小鸡|服务器|年付/.test(hay)) return "vps";
  return "other";
}

export function detectPromoType(title: string, summary?: string | null): PromoType {
  const hay = `${title} ${summary ?? ""}`;
  if (/百亿补贴|国补|政府补贴|万人团/.test(hay)) return "subsidy";
  if (/凑单|满\d+减\d+|跨店满减|叠券|拍\d+件/.test(hay)) return "bundle";
  if (/领券|优惠券|立减|首单礼金|淘金币/.test(hay)) return "coupon";
  return "direct";
}

/** 从标题/摘要中提取包装规格与标准单位，用于折合标准单价（跨规格比价）。 */
function extractQuantityAndUnit(text: string, fallbackUnit?: string): { quantity: number; unit: string } {
  const cleaned = text.replace(/\s+/g, "");

  // 1) 复合规格：如 500ml*12瓶 / 250ml×24盒 / 100g*10袋 / 2kg*2桶
  const compWeight = /(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克|斤)\s*[*×xX]\s*(\d+)/i.exec(cleaned);
  if (compWeight) {
    const each = Number(compWeight[1]);
    const u = compWeight[2]!.toLowerCase();
    const count = Number(compWeight[3]);
    if (each > 0 && count > 0 && count <= 200) {
      const kg = u === "kg" || u === "千克" || u === "公斤" ? each * count : u === "斤" ? each * 0.5 * count : (each / 1000) * count;
      if (kg >= 0.05 && kg <= 200) return { quantity: Math.round(kg * 1000) / 1000, unit: "kg" };
    }
  }
  const compVol = /(\d+(?:\.\d+)?)\s*(l|升|ml|毫升)\s*[*×xX]\s*(\d+)/i.exec(cleaned);
  if (compVol) {
    const each = Number(compVol[1]);
    const u = compVol[2]!.toLowerCase();
    const count = Number(compVol[3]);
    if (each > 0 && count > 0 && count <= 200) {
      const liter = u === "l" || u === "升" ? each * count : (each / 1000) * count;
      if (liter >= 0.05 && liter <= 200) return { quantity: Math.round(liter * 1000) / 1000, unit: "L" };
    }
  }

  // 2) 纸品/瓶装/件数：如 24包 / 30卷 / 12瓶 / 6盒 / 3支 / 12罐 / 10袋
  const countMatch = /(\d+)\s*(包|卷|提|瓶|罐|支|盒|袋|桶|听|片|颗|粒)(?!装满|减)/i.exec(cleaned);
  if (countMatch) {
    const qty = Number(countMatch[1]);
    const rawUnit = countMatch[2]!;
    if (qty >= 1 && qty <= 500) {
      // 忽略「100抽」误当数量，只抓外包装包/卷/瓶/盒等
      const unit = rawUnit === "听" ? "罐" : rawUnit === "桶" ? "瓶" : rawUnit;
      return { quantity: qty, unit };
    }
  }

  // 3) 单项重量/容量：如 2kg / 4斤 / 500g / 1.5L / 720ml
  const singleWeight = /(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克|斤)/i.exec(cleaned);
  if (singleWeight) {
    const val = Number(singleWeight[1]);
    const u = singleWeight[2]!.toLowerCase();
    const kg = u === "kg" || u === "千克" || u === "公斤" ? val : u === "斤" ? val * 0.5 : val / 1000;
    if (kg >= 0.1 && kg <= 100) return { quantity: Math.round(kg * 1000) / 1000, unit: "kg" };
  }
  const singleVol = /(\d+(?:\.\d+)?)\s*(l|升|ml|毫升)/i.exec(cleaned);
  if (singleVol) {
    const val = Number(singleVol[1]);
    const u = singleVol[2]!.toLowerCase();
    const liter = u === "l" || u === "升" ? val : val / 1000;
    if (liter >= 0.1 && liter <= 100) return { quantity: Math.round(liter * 1000) / 1000, unit: "L" };
  }

  // 4) 时长周期（VPS / 会员）：如 年付 / 12个月 / 2年 / 季卡
  if (/年付|年卡|12个月|一年/.test(cleaned)) return { quantity: 1, unit: "年" };
  const monthMatch = /(\d+)\s*个?月/.exec(cleaned);
  if (monthMatch) {
    const m = Number(monthMatch[1]);
    if (m >= 1 && m <= 60) return { quantity: m, unit: "月" };
  }

  return { quantity: 1, unit: fallbackUnit || "件" };
}

function normalizeProductSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\-_/\\|·•【】\[\]()（）"'“”《》,，.。!！?？:：]+/g, "")
    .slice(0, 32);
}

/** 结合确定性词典与可选 AI 提示，提取归一化商品实体、平台、规格与折合单价。 */
export function extractProductPriceSpec(input: {
  title: string;
  summary?: string | null;
  url?: string;
  sourceId?: string;
  price?: number | null;
  isFree?: boolean;
  category?: string | null;
  aiBrand?: string;
  aiProduct?: string;
  aiUnitPrice?: number;
  aiUnit?: string;
}): ExtractedProductSpec | null {
  const title = (input.title ?? "").trim();
  if (!title) return null;
  // 排除纯通用红包/资讯/求助（无具体标品商品）
  if (input.category === "politics" || input.category === "economy" || input.category === "world" || input.category === "society") {
    return null;
  }

  const priceInfo =
    typeof input.price === "number" && Number.isFinite(input.price)
      ? { price: input.price, isFree: Boolean(input.isFree || input.price === 0) }
      : extractPrice(title, input.summary);

  // 历史价格库只记录有明确正价格的商品（>0元；0元白嫖不计入付费历史低价免误导均价）
  if (priceInfo.price === null || priceInfo.price <= 0) return null;

  const totalPrice = Math.round(priceInfo.price * 100) / 100;
  const text = `${title} ${(input.summary ?? "").slice(0, 120)}`;
  const platform = detectPlatform(title, input.summary, input.url, input.sourceId);
  const promoType = detectPromoType(title, input.summary);

  // 1) 识别品牌
  let brand = (input.aiBrand ?? "").trim().slice(0, 20);
  if (!brand) {
    const lowerTitle = title.toLowerCase();
    for (const b of KNOWN_BRANDS) {
      if (lowerTitle.includes(b.toLowerCase())) {
        brand = b;
        break;
      }
    }
  }

  // 2) 识别核心商品名 / 型号
  let product = (input.aiProduct ?? "").trim().slice(0, 32);
  if (!product) {
    // 优先提取数码型号（如 H27T22 / AirPods Pro 2 / TiPlus7100 / K70 / 2核2G）
    const modelMatch = /\b([A-Za-z]{1,6}[-\s]?\d{2,5}[A-Za-z0-9+]{0,6})\b/.exec(title);
    const nounMatch = PRODUCT_NOUNS.find((n) => title.includes(n));
    if (brand && modelMatch?.[1] && modelMatch[1].toLowerCase() !== brand.toLowerCase()) {
      product = nounMatch ? `${modelMatch[1]}${nounMatch}` : modelMatch[1];
    } else if (brand && nounMatch) {
      product = nounMatch;
    } else if (platform === "steam" || platform === "epic") {
      // 游戏标品：清洗掉价格与促销后缀
      const cleanGame = title
        .replace(/\[[^\]]*\]|【[^】]*】/g, " ")
        .replace(/(?:史低|新史低|平史低|特惠|促销|打折|折后|仅需|最低|¥\d+.*|\$\d+.*)/gi, "")
        .trim()
        .slice(0, 32);
      if (cleanGame.length >= 2) {
        brand = platform === "steam" ? "Steam" : "Epic";
        product = cleanGame;
      }
    }
  }

  // 保守归并原则：没有识别出清晰「品牌 + 商品名/型号」的非标杂牌不强行建档，宁缺毋滥
  if (!brand || !product) return null;

  // 3) 折合标准单价
  let { quantity, unit } = extractQuantityAndUnit(text, input.aiUnit);
  let unitPrice = Math.round((totalPrice / Math.max(quantity, 0.001)) * 100) / 100;
  if (typeof input.aiUnitPrice === "number" && Number.isFinite(input.aiUnitPrice) && input.aiUnitPrice > 0) {
    unitPrice = Math.round(input.aiUnitPrice * 100) / 100;
    if (input.aiUnit?.trim()) unit = input.aiUnit.trim().slice(0, 8);
    if (unitPrice > 0 && totalPrice >= unitPrice) {
      quantity = Math.round((totalPrice / unitPrice) * 100) / 100;
    }
  }

  const canonicalName = product.toLowerCase().includes(brand.toLowerCase()) ? product : `${brand} ${product}`;
  const productKey = `${normalizeProductSlug(brand)}:${normalizeProductSlug(product)}:${unit}`;
  if (!productKey || productKey.length < 4) return null;

  const isSuspectOutlier = DEPOSIT_OR_TRIAL_RE.test(title);

  return {
    productKey,
    brand,
    canonicalName: canonicalName.slice(0, 48),
    platform,
    promoType,
    totalPrice,
    quantity,
    unit,
    unitPrice,
    isSuspectOutlier,
  };
}

/** 重算指定商品的历史低价、P10 分位价、近 90 天均价与最优平台，并同步更新关联条目的 price_signal。 */
export function recomputeProductCatalog(productKey: string): ProductCatalogRow | null {
  const obs = all<PriceObservationRow>(
    `SELECT id, product_key, item_id, platform, source_id, title, total_price, quantity, unit, unit_price, promo_type, is_outlier, observed_at
       FROM price_observations
      WHERE product_key = ?
      ORDER BY observed_at DESC`,
    productKey,
  );
  if (!obs.length) {
    run("DELETE FROM product_catalog WHERE product_key = ?", productKey);
    run("UPDATE items SET price_signal = NULL WHERE product_key = ?", productKey);
    return null;
  }

  const valid = obs.filter((o) => o.is_outlier === 0 && o.unit_price > 0);
  const sampleCount = valid.length;
  const nowMs = Date.now();
  const cutoff90 = nowMs - 90 * 86_400_000;

  let histLow: number | null = null;
  let p10: number | null = null;
  let avg90d: number | null = null;
  let bestPlatform = obs[0]!.platform;

  if (valid.length) {
    const sorted = [...valid].sort((a, b) => a.unit_price - b.unit_price);
    histLow = sorted[0]!.unit_price;
    bestPlatform = sorted[0]!.platform;
    const p10Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.1));
    p10 = sorted[p10Idx]!.unit_price;

    const recent90 = valid.filter((o) => Date.parse(o.observed_at) >= cutoff90);
    const pool = recent90.length ? recent90 : valid;
    // 使用中位数抗单次大促极值干扰，比简单算术平均更贴近日常真实均价
    const midSorted = [...pool].sort((a, b) => a.unit_price - b.unit_price);
    const mid = Math.floor(midSorted.length / 2);
    avg90d =
      midSorted.length % 2 === 1
        ? midSorted[mid]!.unit_price
        : Math.round(((midSorted[mid - 1]!.unit_price + midSorted[mid]!.unit_price) / 2) * 100) / 100;
  }

  const firstSeen = obs[obs.length - 1]!.observed_at;
  const lastSeen = obs[0]!.observed_at;

  run(
    `UPDATE product_catalog
        SET hist_low_unit_price = ?,
            p10_unit_price = ?,
            avg_90d_unit_price = ?,
            best_platform = ?,
            sample_count = ?,
            first_seen_at = ?,
            last_seen_at = ?
      WHERE product_key = ?`,
    histLow,
    p10,
    avg90d,
    bestPlatform,
    sampleCount,
    firstSeen,
    lastSeen,
    productKey,
  );

  // 回写关联条目的相对历史价格信号（样本 >= 2 才打「破史低 / 低于均价」标签，避免单条自比）
  for (const o of obs) {
    if (!o.item_id) continue;
    const sig = computePriceSignal(o.unit_price, histLow, avg90d, sampleCount, o.is_outlier === 1);
    run(
      "UPDATE items SET product_key = ?, unit_price = ?, price_unit = ?, price_platform = ?, price_signal = ? WHERE id = ?",
      productKey,
      o.unit_price,
      o.unit,
      o.platform,
      sig,
      o.item_id,
    );
  }

  return (
    get<ProductCatalogRow>(
      "SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at FROM product_catalog WHERE product_key = ?",
      productKey,
    ) ?? null
  );
}

export function computePriceSignal(
  unitPrice: number,
  histLow: number | null,
  avg90d: number | null,
  sampleCount: number,
  isOutlier: boolean,
): PriceSignal | null {
  if (isOutlier || sampleCount < 2 || histLow === null || avg90d === null || avg90d <= 0) return null;
  if (unitPrice <= histLow * 1.02 && unitPrice < avg90d * 0.95) return "record_low";
  if (unitPrice <= avg90d * 0.85) return "great_deal";
  if (unitPrice >= avg90d * 1.08) return "high";
  return "normal";
}

/** 记录一条商品价格观测，自动执行离群值防呆并更新历史低价快照。 */
export function recordItemPriceObservation(input: {
  itemId: number;
  sourceId: string;
  title: string;
  summary?: string | null;
  url?: string;
  price?: number | null;
  isFree?: boolean;
  category?: string | null;
  observedAt?: string | null;
  aiBrand?: string;
  aiProduct?: string;
  aiUnitPrice?: number;
  aiUnit?: string;
}): { recorded: boolean; productKey?: string; signal?: PriceSignal | null } {
  const spec = extractProductPriceSpec(input);
  if (!spec) return { recorded: false };

  const observedAt = input.observedAt || new Date().toISOString();
  const existingCat = get<ProductCatalogRow>(
    "SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at FROM product_catalog WHERE product_key = ?",
    spec.productKey,
  );

  // 离群值防呆：定金/试用装，或者已有 >=3 条样本且新价低于历史均价 35% 的极端异常单价先标 outlier（不污染史低）
  const extremeDrop =
    Boolean(existingCat && existingCat.sample_count >= 3 && existingCat.avg_90d_unit_price && spec.unitPrice < existingCat.avg_90d_unit_price * 0.35);
  const isOutlier = spec.isSuspectOutlier || extremeDrop ? 1 : 0;

  let signal: PriceSignal | null = null;
  tx(() => {
    run(
      `INSERT INTO product_catalog
         (product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, ?, ?)
       ON CONFLICT(product_key) DO UPDATE SET
         last_seen_at = MAX(last_seen_at, excluded.last_seen_at)`,
      spec.productKey,
      spec.brand,
      spec.canonicalName,
      input.category || "offline",
      spec.unit,
      spec.platform,
      observedAt,
      observedAt,
    );

    const existingObs = get<{ id: number }>("SELECT id FROM price_observations WHERE item_id = ?", input.itemId);
    if (existingObs) {
      run(
        `UPDATE price_observations
            SET product_key = ?,
                platform    = ?,
                total_price = ?,
                quantity    = ?,
                unit        = ?,
                unit_price  = ?,
                promo_type  = ?,
                is_outlier  = ?
          WHERE id = ?`,
        spec.productKey,
        spec.platform,
        spec.totalPrice,
        spec.quantity,
        spec.unit,
        spec.unitPrice,
        spec.promoType,
        isOutlier,
        existingObs.id,
      );
    } else {
      run(
        `INSERT INTO price_observations
           (product_key, item_id, platform, source_id, title, total_price, quantity, unit, unit_price, promo_type, is_outlier, observed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        spec.productKey,
        input.itemId,
        spec.platform,
        input.sourceId,
        input.title.slice(0, 140),
        spec.totalPrice,
        spec.quantity,
        spec.unit,
        spec.unitPrice,
        spec.promoType,
        isOutlier,
        observedAt,
      );
    }

    const updated = recomputeProductCatalog(spec.productKey);
    if (updated) {
      signal = computePriceSignal(
        spec.unitPrice,
        updated.hist_low_unit_price,
        updated.avg_90d_unit_price,
        updated.sample_count,
        isOutlier === 1,
      );
    }
  });

  return { recorded: true, productKey: spec.productKey, signal };
}

/**
 * 阶段二核心：在送入 AI 批量审核前做 <1ms SQLite 历史低价查询，
 * 为当前批次中匹配到标品的条目生成精简历史价格参考（直接提升 AI 对破史低 / 虚高伪优惠的判断准确率）。
 */
export function buildPriceContextForBatch(
  items: { index: number; title: string; summary?: string | null; url?: string; sourceId?: string }[],
): string {
  const hints: string[] = [];
  for (const it of items) {
    const spec = extractProductPriceSpec({
      title: it.title,
      summary: it.summary,
      url: it.url,
      sourceId: it.sourceId,
    });
    if (!spec) continue;
    const cat = get<ProductCatalogRow>(
      "SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at FROM product_catalog WHERE product_key = ?",
      spec.productKey,
    );
    if (!cat || cat.sample_count < 2 || cat.hist_low_unit_price === null || cat.avg_90d_unit_price === null) continue;
    const bestPlat = PLATFORM_LABELS[cat.best_platform as PricePlatform] ?? cat.best_platform;
    const diffPct = Math.round(((spec.unitPrice - cat.avg_90d_unit_price) / Math.max(cat.avg_90d_unit_price, 0.01)) * 100);
    const diffText = diffPct <= -15 ? `低于均价${Math.abs(diffPct)}%` : diffPct >= 8 ? `高于均价${diffPct}%` : "接近均价";
    hints.push(
      `- index=${it.index}「${cat.canonical_name}」本次 ¥${spec.unitPrice}/${cat.std_unit}（${diffText}；近90天均价 ¥${cat.avg_90d_unit_price}，历史低价 ¥${cat.hist_low_unit_price}[${bestPlat}]，共${cat.sample_count}次记录）`,
    );
    if (hints.length >= 8) break;
  }
  if (!hints.length) return "";
  return [
    "历史低价库参考（实测数据，低于历史低价或明显低于90天均价可优先提级，高于均价的常规促销请降为 daily 或拦截）：",
    ...hints,
  ].join("\n");
}

/** 零 Token 回填已有入库条目的历史低价（首次启动自动执行，立即消除冷启动空白期）。 */
export function backfillPriceHistoryFromItems(limit = 4000): { scanned: number; recorded: number; products: number } {
  const rows = all<{
    id: number;
    source_id: string;
    title: string;
    summary: string | null;
    url: string;
    price: number | null;
    is_free: number;
    category: string | null;
    published_at: string | null;
    first_seen_at: string;
  }>(
    `SELECT id, source_id, title, summary, url, price, is_free, category, published_at, first_seen_at
       FROM items
      WHERE status != 'ignored' AND ai_keep IS NOT 0
      ORDER BY COALESCE(published_at, first_seen_at) ASC
      LIMIT ?`,
    limit,
  );
  let recorded = 0;
  for (const r of rows) {
    const res = recordItemPriceObservation({
      itemId: r.id,
      sourceId: r.source_id,
      title: r.title,
      summary: r.summary,
      url: r.url,
      price: r.price,
      isFree: r.is_free === 1,
      category: r.category,
      observedAt: r.published_at || r.first_seen_at,
    });
    if (res.recorded) recorded += 1;
  }
  const products = get<{ n: number }>("SELECT COUNT(*) AS n FROM product_catalog WHERE sample_count > 0")?.n ?? 0;
  return { scanned: rows.length, recorded, products };
}

/** 首次启动若历史低价库为空，自动执行一次 0-Token 历史沉淀（耗时约 50~150ms）。 */
export function ensurePriceHistoryBootstrapped(): void {
  try {
    const count = get<{ n: number }>("SELECT COUNT(*) AS n FROM price_observations")?.n ?? 0;
    if (count === 0) {
      const res = backfillPriceHistoryFromItems(4000);
      if (res.recorded > 0) {
        console.log(`[price-history] 首次启动已零 Token 沉淀 ${res.recorded} 条价格观测，覆盖 ${res.products} 个标品`);
      }
    }
  } catch (err) {
    console.warn("[price-history] 初始化回填跳过:", err instanceof Error ? err.message : err);
  }
}

/** 一次性修复历史入库条目的误判价格（如把「减 647.87 元」「0.008元/页」当成到手价），并联动刷新对应历史低价目录。 */
export function repairMispricedItemsOnce(): { updatedItems: number; updatedObs: number; recomputedProducts: number } {
  const done = get<{ value: string }>("SELECT value FROM settings WHERE key = 'pricing_repair_v1'")?.value;
  if (done) return { updatedItems: 0, updatedObs: 0, recomputedProducts: 0 };

  const rows = all<{
    id: number;
    title: string;
    summary: string | null;
    price: number | null;
    is_free: number;
    product_key: string | null;
  }>("SELECT id, title, summary, price, is_free, product_key FROM items WHERE status != 'ignored'");

  let updatedItems = 0;
  let updatedObs = 0;
  const affectedProducts = new Set<string>();

  tx(() => {
    for (const r of rows) {
      const next = extractPrice(r.title, r.summary);
      const nextPrice = next.price;
      const nextIsFree = next.isFree ? 1 : 0;
      const prevPrice = r.price;
      const priceDiff =
        (prevPrice === null) !== (nextPrice === null) ||
        (prevPrice !== null && nextPrice !== null && Math.abs(prevPrice - nextPrice) > 0.01);
      if (!priceDiff && r.is_free === nextIsFree) continue;

      run("UPDATE items SET price = ?, is_free = ? WHERE id = ?", nextPrice, nextIsFree, r.id);
      updatedItems += 1;

      const obsRows = all<{ id: number; product_key: string; quantity: number }>(
        "SELECT id, product_key, quantity FROM price_observations WHERE item_id = ?",
        r.id,
      );
      for (const obs of obsRows) {
        affectedProducts.add(obs.product_key);
        if (nextPrice !== null && nextPrice > 0) {
          const unitPrice = Math.round((nextPrice / Math.max(obs.quantity, 0.001)) * 100) / 100;
          run("UPDATE price_observations SET total_price = ?, unit_price = ? WHERE id = ?", nextPrice, unitPrice, obs.id);
          updatedObs += 1;
        } else {
          run("DELETE FROM price_observations WHERE id = ?", obs.id);
          run(
            "UPDATE items SET unit_price = NULL, price_signal = NULL WHERE id = ?",
            r.id,
          );
          updatedObs += 1;
        }
      }
      if (obsRows.length === 0 && r.product_key && nextPrice !== null && nextPrice > 0) {
        affectedProducts.add(r.product_key);
      }
    }

    for (const pk of affectedProducts) {
      recomputeProductCatalog(pk);
    }

    run(
      "INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES('pricing_repair_v1', ?, ?)",
      String(updatedItems),
      new Date().toISOString(),
    );
  });

  return { updatedItems, updatedObs, recomputedProducts: affectedProducts.size };
}

/** 获取单条商品的跨平台 + 跨时段（30天/90天/全历史）比价详情。 */
export function getItemPriceComparison(itemId: number): ItemPriceComparison {
  const empty: ItemPriceComparison = {
    tracked: false,
    productKey: null,
    canonicalName: null,
    brand: null,
    unit: null,
    current: {
      totalPrice: null,
      unitPrice: null,
      platform: null,
      platformLabel: null,
      promoType: null,
      signal: null,
      vsAvgPct: null,
      vsHistLowPct: null,
    },
    stats: {
      sampleCount: 0,
      histLowUnitPrice: null,
      p10UnitPrice: null,
      avg30dUnitPrice: null,
      avg90dUnitPrice: null,
      bestPlatform: null,
      bestPlatformLabel: null,
    },
    byPlatform: [],
    observations: [],
  };

  const item = get<{
    id: number;
    source_id: string;
    title: string;
    summary: string | null;
    url: string;
    price: number | null;
    is_free: number;
    category: string | null;
    product_key: string | null;
    unit_price: number | null;
    price_unit: string | null;
    price_platform: string | null;
    price_signal: string | null;
    published_at: string | null;
    first_seen_at: string;
  }>(
    `SELECT id, source_id, title, summary, url, price, is_free, category,
            product_key, unit_price, price_unit, price_platform, price_signal, published_at, first_seen_at
       FROM items WHERE id = ?`,
    itemId,
  );
  if (!item) return empty;

  let productKey = item.product_key;
  if (!productKey) {
    const res = recordItemPriceObservation({
      itemId: item.id,
      sourceId: item.source_id,
      title: item.title,
      summary: item.summary,
      url: item.url,
      price: item.price,
      isFree: item.is_free === 1,
      category: item.category,
      observedAt: item.published_at || item.first_seen_at,
    });
    if (!res.recorded || !res.productKey) return empty;
    productKey = res.productKey;
  }

  const cat = get<ProductCatalogRow>(
    "SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at FROM product_catalog WHERE product_key = ?",
    productKey,
  );
  if (!cat) return empty;

  const obs = all<PriceObservationRow>(
    `SELECT id, product_key, item_id, platform, source_id, title, total_price, quantity, unit, unit_price, promo_type, is_outlier, observed_at
       FROM price_observations
      WHERE product_key = ?
      ORDER BY observed_at DESC
      LIMIT 40`,
    productKey,
  );

  const curObs = obs.find((o) => o.item_id === item.id) ?? null;
  const curUnitPrice = curObs?.unit_price ?? item.unit_price ?? null;
  const curPlatform = curObs?.platform ?? item.price_platform ?? null;

  const cutoff30 = Date.now() - 30 * 86_400_000;
  const valid30 = obs.filter((o) => o.is_outlier === 0 && Date.parse(o.observed_at) >= cutoff30);
  const avg30d = valid30.length
    ? Math.round((valid30.reduce((s, x) => s + x.unit_price, 0) / valid30.length) * 100) / 100
    : null;

  const platMap = new Map<string, { prices: number[]; latestAt: string }>();
  for (const o of obs) {
    if (o.is_outlier === 1) continue;
    const b = platMap.get(o.platform) ?? { prices: [], latestAt: o.observed_at };
    b.prices.push(o.unit_price);
    if (o.observed_at > b.latestAt) b.latestAt = o.observed_at;
    platMap.set(o.platform, b);
  }
  const byPlatform = [...platMap.entries()]
    .map(([platform, info]) => {
      const minUnitPrice = Math.min(...info.prices);
      const avgUnitPrice = Math.round((info.prices.reduce((a, b) => a + b, 0) / info.prices.length) * 100) / 100;
      return {
        platform,
        label: PLATFORM_LABELS[platform as PricePlatform] ?? platform,
        minUnitPrice,
        avgUnitPrice,
        count: info.prices.length,
        latestAt: info.latestAt,
      };
    })
    .sort((a, b) => a.minUnitPrice - b.minUnitPrice);

  const vsAvgPct =
    curUnitPrice !== null && cat.avg_90d_unit_price && cat.sample_count >= 2
      ? Math.round(((curUnitPrice - cat.avg_90d_unit_price) / cat.avg_90d_unit_price) * 100)
      : null;
  const vsHistLowPct =
    curUnitPrice !== null && cat.hist_low_unit_price && cat.sample_count >= 2
      ? Math.round(((curUnitPrice - cat.hist_low_unit_price) / cat.hist_low_unit_price) * 100)
      : null;

  const signal =
    curUnitPrice !== null
      ? computePriceSignal(
          curUnitPrice,
          cat.hist_low_unit_price,
          cat.avg_90d_unit_price,
          cat.sample_count,
          curObs?.is_outlier === 1,
        )
      : null;

  return {
    tracked: true,
    productKey: cat.product_key,
    canonicalName: cat.canonical_name,
    brand: cat.brand,
    unit: cat.std_unit,
    current: {
      totalPrice: curObs?.total_price ?? item.price ?? null,
      unitPrice: curUnitPrice,
      platform: curPlatform,
      platformLabel: curPlatform ? (PLATFORM_LABELS[curPlatform as PricePlatform] ?? curPlatform) : null,
      promoType: curObs?.promo_type ?? null,
      signal,
      vsAvgPct,
      vsHistLowPct,
    },
    stats: {
      sampleCount: cat.sample_count,
      histLowUnitPrice: cat.hist_low_unit_price,
      p10UnitPrice: cat.p10_unit_price,
      avg30dUnitPrice: avg30d,
      avg90dUnitPrice: cat.avg_90d_unit_price,
      bestPlatform: cat.best_platform,
      bestPlatformLabel: PLATFORM_LABELS[cat.best_platform as PricePlatform] ?? cat.best_platform,
    },
    byPlatform,
    observations: obs.map((o) => ({
      id: o.id,
      itemId: o.item_id,
      platform: o.platform,
      platformLabel: PLATFORM_LABELS[o.platform as PricePlatform] ?? o.platform,
      title: o.title,
      totalPrice: o.total_price,
      quantity: o.quantity,
      unit: o.unit,
      unitPrice: o.unit_price,
      promoType: o.promo_type,
      promoLabel: PROMO_LABELS[o.promo_type as PromoType] ?? o.promo_type,
      isOutlier: o.is_outlier === 1,
      observedAt: o.observed_at,
    })),
  };
}

export function deletePriceObservation(obsId: number): { ok: boolean; productKey?: string } {
  const row = get<{ product_key: string; item_id: number | null }>(
    "SELECT product_key, item_id FROM price_observations WHERE id = ?",
    obsId,
  );
  if (!row) return { ok: false };
  tx(() => {
    run("DELETE FROM price_observations WHERE id = ?", obsId);
    if (row.item_id) {
      run("UPDATE items SET price_signal = NULL WHERE id = ?", row.item_id);
    }
    recomputeProductCatalog(row.product_key);
  });
  return { ok: true, productKey: row.product_key };
}

export function setPriceObservationOutlier(obsId: number, isOutlier: boolean): { ok: boolean; productKey?: string } {
  const row = get<{ product_key: string }>("SELECT product_key FROM price_observations WHERE id = ?", obsId);
  if (!row) return { ok: false };
  tx(() => {
    run("UPDATE price_observations SET is_outlier = ? WHERE id = ?", isOutlier ? 1 : 0, obsId);
    recomputeProductCatalog(row.product_key);
  });
  return { ok: true, productKey: row.product_key };
}

export function listTrackedProducts(search = "", limit = 40) {
  const safeLimit = Math.min(Math.max(Math.round(limit), 1), 100);
  const q = search.trim();
  const rows = q
    ? all<ProductCatalogRow>(
        `SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at
           FROM product_catalog
          WHERE sample_count > 0 AND (canonical_name LIKE ? OR brand LIKE ?)
          ORDER BY sample_count DESC, last_seen_at DESC
          LIMIT ?`,
        `%${q}%`,
        `%${q}%`,
        safeLimit,
      )
    : all<ProductCatalogRow>(
        `SELECT product_key, brand, canonical_name, category, std_unit, hist_low_unit_price, p10_unit_price, avg_90d_unit_price, best_platform, sample_count, first_seen_at, last_seen_at
           FROM product_catalog
          WHERE sample_count > 0
          ORDER BY sample_count DESC, last_seen_at DESC
          LIMIT ?`,
        safeLimit,
      );
  return rows.map((r) => ({
    productKey: r.product_key,
    brand: r.brand,
    canonicalName: r.canonical_name,
    category: r.category,
    unit: r.std_unit,
    histLowUnitPrice: r.hist_low_unit_price,
    p10UnitPrice: r.p10_unit_price,
    avg90dUnitPrice: r.avg_90d_unit_price,
    bestPlatform: r.best_platform,
    bestPlatformLabel: PLATFORM_LABELS[r.best_platform as PricePlatform] ?? r.best_platform,
    sampleCount: r.sample_count,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
  }));
}
