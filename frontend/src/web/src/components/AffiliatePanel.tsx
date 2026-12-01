import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  AFFILIATE_PLATFORMS,
  type AffiliateConvertResponse,
  type AffiliatePlatform,
  type PublicAffiliateSettings,
} from "../../../shared/affiliate.ts";
import { t } from "../lib/i18n.ts";

type AffiliateDraft = {
  enabled: boolean;
  autoConvertInPush: boolean;
  resolveShortRedirects: boolean;
  shareHeader: string;
  shareFooter: string;
  zhetaokeAppKey: string;
  clearZhetaokeAppKey: boolean;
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
    preferTkl: boolean;
  };
  pdd: {
    enabled: boolean;
    pddAppKey: string;
    pddAppSecret: string;
    clearPddAppSecret: boolean;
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

function toDraft(s: PublicAffiliateSettings): AffiliateDraft {
  return {
    enabled: s.enabled,
    autoConvertInPush: s.autoConvertInPush,
    resolveShortRedirects: s.resolveShortRedirects,
    shareHeader: s.shareHeader,
    shareFooter: s.shareFooter,
    zhetaokeAppKey: "",
    clearZhetaokeAppKey: false,
    jd: { ...s.jd },
    taobao: { ...s.taobao },
    pdd: {
      enabled: s.pdd.enabled,
      pddAppKey: s.pdd.pddAppKey,
      pddAppSecret: "",
      clearPddAppSecret: false,
      pid: s.pdd.pid,
      customParameters: s.pdd.customParameters,
    },
    vip: { ...s.vip },
    douyin: { ...s.douyin },
    meituan: { ...s.meituan },
    eleme: { ...s.eleme },
  };
}

const INPUT_CLS =
  "h-8 w-full rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] text-ink-900 placeholder:text-ink-400 outline-none focus:border-accent";

export function AffiliatePanel({
  onNotify,
}: {
  onNotify: (msg: string) => void;
}) {
  const [settings, setSettings] = useState<PublicAffiliateSettings | null>(null);
  const [draft, setDraft] = useState<AffiliateDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [activePlatform, setActivePlatform] = useState<AffiliatePlatform>("jd");

  // 在线转链测试器状态
  const [testInput, setTestInput] = useState("");
  const [bypassCache, setBypassCache] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AffiliateConvertResponse | null>(null);
  const [copiedTest, setCopiedTest] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/affiliate");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { settings: PublicAffiliateSettings };
      setSettings(data.settings);
      setDraft(toDraft(data.settings));
    } catch (err) {
      onNotify(t("加载返利配置失败：") + (err instanceof Error ? err.message : String(err)));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const readyCount = useMemo(() => {
    if (!settings) return 0;
    return Object.values(settings.readiness).filter((x) => x.ready).length;
  }, [settings]);

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const payload = {
        enabled: draft.enabled,
        autoConvertInPush: draft.autoConvertInPush,
        resolveShortRedirects: draft.resolveShortRedirects,
        shareHeader: draft.shareHeader,
        shareFooter: draft.shareFooter,
        ...(draft.zhetaokeAppKey.trim() ? { zhetaokeAppKey: draft.zhetaokeAppKey.trim() } : {}),
        ...(draft.clearZhetaokeAppKey ? { clearZhetaokeAppKey: true } : {}),
        jd: draft.jd,
        taobao: draft.taobao,
        pdd: {
          enabled: draft.pdd.enabled,
          pddAppKey: draft.pdd.pddAppKey,
          ...(draft.pdd.pddAppSecret.trim() ? { pddAppSecret: draft.pdd.pddAppSecret.trim() } : {}),
          pid: draft.pdd.pid,
          customParameters: draft.pdd.customParameters,
        },
        ...(draft.pdd.clearPddAppSecret ? { clearPddAppSecret: true } : {}),
        vip: draft.vip,
        douyin: draft.douyin,
        meituan: draft.meituan,
        eleme: draft.eleme,
      };
      const res = await fetch("/api/affiliate", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        settings?: PublicAffiliateSettings;
      };
      if (!res.ok || !data.settings) {
        onNotify(data.error ?? t("保存失败"));
        return;
      }
      setSettings(data.settings);
      setDraft(toDraft(data.settings));
      onNotify(t("折淘客返利配置已保存到本地数据库"));
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const res = await fetch("/api/affiliate/cache", { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { cleared?: number; settings?: PublicAffiliateSettings };
      if (res.ok) {
        if (data.settings) setSettings(data.settings);
        onNotify(t("已清空 {n} 条转链缓存", { n: data.cleared ?? 0 }));
      }
    } finally {
      setClearingCache(false);
    }
  };

  const handleTest = async () => {
    const raw = testInput.trim();
    if (!raw) {
      onNotify(t("请先粘贴任意平台链接、淘口令或整段线报文案"));
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/affiliate/convert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: raw, bypassCache }),
      });
      const data = (await res.json().catch(() => ({}))) as AffiliateConvertResponse & { error?: string };
      if (!res.ok) {
        onNotify(data.error ?? t("转链测试失败"));
        return;
      }
      setTestResult(data);
      if (data.stats.total === 0) {
        onNotify(t("未在文本中识别到可转链的电商链接或口令"));
      } else {
        onNotify(
          t("识别 {total} 条：成功 {ok} / 跳过 {skip} / 失败 {fail}", {
            total: data.stats.total,
            ok: data.stats.converted,
            skip: data.stats.skipped,
            fail: data.stats.failed,
          }),
        );
      }
    } finally {
      setTesting(false);
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTest(true);
      onNotify(t("已复制发单文案"));
      window.setTimeout(() => setCopiedTest(false), 1600);
    } catch {
      onNotify(t("复制失败，请手动全选复制"));
    }
  };

  if (loading || !settings || !draft) {
    return (
      <div className="flex items-center gap-2 py-12 text-[13px] text-ink-500">
        <Loader2 size={15} className="animate-spin" />
        {t("正在加载返利转链配置…")}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-10">
      {/* 顶部标题与总状态 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[18px] font-semibold text-ink-950">
            <Link2 size={18} className="text-accent" />
            {t("多平台返利自动转链（折淘客）")}
          </h1>
          <p className="mt-1 text-[12.5px] text-ink-500">
            {t(
              "自动识别线报里的京东、淘宝/淘口令、拼多多、唯品会、抖音、美团、饿了么及中转短链（如 yuebai.love），按平台路由折淘客 API 替换为你自己的返利短链。",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={
              "rounded-md border px-2.5 py-1 font-mono text-[12px] font-medium " +
              (readyCount > 0
                ? "border-deal-border bg-deal-subtle text-deal"
                : "border-ink-200 bg-surface-hover text-ink-500")
            }
          >
            {readyCount}/{AFFILIATE_PLATFORMS.length} {t("平台已就绪")}
          </span>
          <a
            href="http://www.zhetaoke.com/one/api3.aspx"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] text-ink-700 hover:bg-surface-hover"
          >
            <ExternalLink size={12} />
            {t("折淘客接口文档")}
          </a>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-solid px-3.5 text-[12px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            {saving ? t("保存中…") : t("保存全部配置")}
          </button>
        </div>
      </div>

      {/* Section 1: 折淘客总控 & 通用 appkey */}
      <section className="panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 pb-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink-950">{t("1. 折淘客通用秘钥与全局策略")}</h2>
            <p className="text-[12px] text-ink-500">
              {t("所有平台共用同一个折淘客 appkey（折淘客后台 → 订单中心 → 对接秘钥）；凭据仅保存在你本地 SQLite 数据库。")}
            </p>
          </div>
          <div className="flex items-center gap-2 text-[12px] text-ink-500">
            <span className="font-mono">
              {t("缓存")} {settings.cacheCount} {t("条")}
            </span>
            <button
              type="button"
              disabled={clearingCache || settings.cacheCount === 0}
              onClick={handleClearCache}
              className="inline-flex h-7 items-center gap-1 rounded border border-ink-200 bg-surface px-2 text-[11.5px] text-ink-600 hover:bg-surface-hover disabled:opacity-40"
            >
              <Trash2 size={11} />
              {t("清空缓存")}
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[12px] font-medium text-ink-800">{t("折淘客 appkey（通用必填）")}</label>
              {settings.hasZhetaokeAppKey && !draft.clearZhetaokeAppKey && (
                <div className="flex items-center gap-2">
                  <span className="rounded bg-deal-subtle px-1.5 py-0.5 font-mono text-[11px] text-deal">
                    {t("已配置")} {settings.zhetaokeAppKeyHint}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, clearZhetaokeAppKey: true, zhetaokeAppKey: "" })}
                    className="text-[11px] text-alert hover:underline"
                  >
                    {t("清除")}
                  </button>
                </div>
              )}
              {draft.clearZhetaokeAppKey && (
                <span className="text-[11px] text-alert">{t("保存后将清空已存秘钥")}</span>
              )}
            </div>
            <input
              type="password"
              autoComplete="off"
              value={draft.zhetaokeAppKey}
              onChange={(e) => setDraft({ ...draft, zhetaokeAppKey: e.target.value, clearZhetaokeAppKey: false })}
              placeholder={
                settings.hasZhetaokeAppKey && !draft.clearZhetaokeAppKey
                  ? t("留空保持现有 appkey，输入新值可覆盖")
                  : t("粘贴折淘客对接秘钥 appkey")
              }
              className={INPUT_CLS + " font-mono"}
            />
          </div>

          <div className="space-y-2 rounded-lg border border-ink-100 bg-surface-hover p-3 text-[12px]">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-ink-800">{t("启用返利自动转链引擎")}</span>
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                className="h-4 w-4 accent-brand"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-ink-800">{t("推送通知（Telegram / Webhook）时自动附带我的返利链接")}</span>
              <input
                type="checkbox"
                checked={draft.autoConvertInPush}
                onChange={(e) => setDraft({ ...draft, autoConvertInPush: e.target.checked })}
                className="h-4 w-4 accent-brand"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="text-ink-800">{t("自动追踪展开第三方中转短链（如 yuebai.love / u9c.cn）")}</span>
              <input
                type="checkbox"
                checked={draft.resolveShortRedirects}
                onChange={(e) => setDraft({ ...draft, resolveShortRedirects: e.target.checked })}
                className="h-4 w-4 accent-brand"
              />
            </label>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-ink-700">{t("发单文案头部前缀（可选）")}</label>
            <input
              type="text"
              value={draft.shareHeader}
              onChange={(e) => setDraft({ ...draft, shareHeader: e.target.value })}
              placeholder={t("如：【羊毛社速报】留空则不添加")}
              className={INPUT_CLS}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-ink-700">{t("发单文案尾部签名（可选）")}</label>
            <input
              type="text"
              value={draft.shareFooter}
              onChange={(e) => setDraft({ ...draft, shareFooter: e.target.value })}
              placeholder={t("如：—— 领券下单，手慢无 ——")}
              className={INPUT_CLS}
            />
          </div>
        </div>
      </section>

      {/* Section 2: 7 大平台参数配置 */}
      <section className="panel space-y-4 p-4 sm:p-5">
        <div className="border-b border-ink-100 pb-3">
          <h2 className="text-[14px] font-semibold text-ink-950">{t("2. 各平台联盟参数（按需填写，配几个就能自动转几个）")}</h2>
          <p className="text-[12px] text-ink-500">
            {t("遇到未配置的平台会自动保留原链接不报错；建议先填最常用的「京东」和「淘宝/天猫」，覆盖线报里 90% 以上商品。")}
          </p>
        </div>

        {/* 平台切换标签栏 */}
        <div className="flex flex-wrap gap-1.5">
          {AFFILIATE_PLATFORMS.map((pl) => {
            const r = settings.readiness[pl.key];
            const active = activePlatform === pl.key;
            return (
              <button
                key={pl.key}
                type="button"
                onClick={() => setActivePlatform(pl.key)}
                className={
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors " +
                  (active
                    ? "border-accent bg-brand-subtle text-accent"
                    : "border-ink-200 bg-surface text-ink-700 hover:bg-surface-hover")
                }
              >
                <span
                  className={
                    "h-2 w-2 rounded-full " +
                    (r.ready ? "bg-emerald-500" : r.enabled ? "bg-amber-400" : "bg-ink-300")
                  }
                />
                {pl.shortLabel}
              </button>
            );
          })}
        </div>

        {/* 当前平台表单 */}
        {(() => {
          const meta = AFFILIATE_PLATFORMS.find((p) => p.key === activePlatform)!;
          const r = settings.readiness[activePlatform];
          return (
            <div className="space-y-3 rounded-lg border border-ink-200 bg-surface-hover p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-ink-950">{meta.label}</span>
                    <span
                      className={
                        "rounded px-1.5 py-0.5 text-[11px] font-medium " +
                        (r.ready
                          ? "bg-deal-subtle text-deal"
                          : "bg-ink-200/70 text-ink-600")
                      }
                    >
                      {r.ready ? t("已就绪") : t("待配置：") + r.missing.join(" / ")}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-ink-500">
                    {t("自动识别域名：")}
                    <span className="font-mono">{meta.domains.join(" / ")}</span>
                  </p>
                  <p className="text-[11.5px] text-ink-500">{t("参数获取：")}{meta.docHint}</p>
                </div>
              </div>

              {activePlatform === "jd" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={draft.jd.enabled}
                      onChange={(e) => setDraft({ ...draft, jd: { ...draft.jd, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用京东自动转链（走折淘客工具商接口，直接出 u.jd.com 短链，无需建 APP/备案）")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("京东联盟 ID（unionId，必填）")}</label>
                    <input
                      value={draft.jd.unionId}
                      onChange={(e) => setDraft({ ...draft, jd: { ...draft.jd, unionId: e.target.value } })}
                      placeholder={t("一串纯数字，如 1002345678（需先在折淘客授权）")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("转链类型（chainType）")}</label>
                    <select
                      value={draft.jd.chainType}
                      onChange={(e) =>
                        setDraft({ ...draft, jd: { ...draft.jd, chainType: e.target.value as "1" | "2" | "3" } })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="2">{t("短链（推荐：https://u.jd.com/...）")}</option>
                      <option value="1">{t("长链（union-click.jd.com/...）")}</option>
                      <option value="3">{t("长链 + 短链（优先取短链）")}</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("自定义推广位 positionId（可选）")}</label>
                    <input
                      value={draft.jd.positionId}
                      onChange={(e) => setDraft({ ...draft, jd: { ...draft.jd, positionId: e.target.value } })}
                      placeholder={t("导购可留空；返利可填纯数字区分渠道")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("子渠道标识 subUnionId（可选）")}</label>
                    <input
                      value={draft.jd.subUnionId}
                      onChange={(e) => setDraft({ ...draft, jd: { ...draft.jd, subUnionId: e.target.value } })}
                      placeholder={t("字母/数字/下划线，订单查询时透出")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}

              {activePlatform === "taobao" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={draft.taobao.enabled}
                      onChange={(e) => setDraft({ ...draft, taobao: { ...draft.taobao, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用淘宝 / 天猫高佣转链（同时支持 m.tb.cn / s.click.taobao.com 与 ￥淘口令￥）")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("淘客授权 ID（sid，必填）")}</label>
                    <input
                      value={draft.taobao.sid}
                      onChange={(e) => setDraft({ ...draft, taobao: { ...draft.taobao, sid: e.target.value } })}
                      placeholder={t("在折淘客 → 授权管理查看")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("淘宝联盟 PID（必填）")}</label>
                    <input
                      value={draft.taobao.pid}
                      onChange={(e) => setDraft({ ...draft, taobao: { ...draft.taobao, pid: e.target.value } })}
                      placeholder="mm_12345678_98765432_11223344"
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("渠道关系 ID（relation_id，可选）")}</label>
                    <input
                      value={draft.taobao.relationId}
                      onChange={(e) => setDraft({ ...draft, taobao: { ...draft.taobao, relationId: e.target.value } })}
                      placeholder={t("仅代理/渠道备案模式需要，普通发单留空")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <label className="flex items-center gap-2 self-end pb-1.5 text-[12px] text-ink-800">
                    <input
                      type="checkbox"
                      checked={draft.taobao.preferTkl}
                      onChange={(e) => setDraft({ ...draft, taobao: { ...draft.taobao, preferTkl: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("替换淘宝链接时顺带附上 ￥淘口令￥（微信群发更方便）")}
                  </label>
                </div>
              )}

              {activePlatform === "pdd" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={draft.pdd.enabled}
                      onChange={(e) => setDraft({ ...draft, pdd: { ...draft.pdd, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用拼多多（多多进宝）转链")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("拼多多 pdd_app_key（必填）")}</label>
                    <input
                      value={draft.pdd.pddAppKey}
                      onChange={(e) => setDraft({ ...draft, pdd: { ...draft.pdd, pddAppKey: e.target.value } })}
                      placeholder={t("open.pinduoduo.com 应用 client_id")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] font-medium text-ink-800">{t("拼多多 pdd_app_secret（必填）")}</label>
                      {settings.pdd.hasPddAppSecret && !draft.pdd.clearPddAppSecret && (
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-deal-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-deal">
                            {settings.pdd.pddAppSecretHint}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft({ ...draft, pdd: { ...draft.pdd, clearPddAppSecret: true, pddAppSecret: "" } })
                            }
                            className="text-[11px] text-alert hover:underline"
                          >
                            {t("清除")}
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="password"
                      autoComplete="off"
                      value={draft.pdd.pddAppSecret}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          pdd: { ...draft.pdd, pddAppSecret: e.target.value, clearPddAppSecret: false },
                        })
                      }
                      placeholder={
                        settings.pdd.hasPddAppSecret && !draft.pdd.clearPddAppSecret
                          ? t("留空保持已存 secret")
                          : t("粘贴拼多多 client_secret")
                      }
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("多多进宝推广位 PID（必填）")}</label>
                    <input
                      value={draft.pdd.pid}
                      onChange={(e) => setDraft({ ...draft, pdd: { ...draft.pdd, pid: e.target.value } })}
                      placeholder="12345678_987654321"
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("custom_parameters（可选，仅返利需要）")}</label>
                    <input
                      value={draft.pdd.customParameters}
                      onChange={(e) => setDraft({ ...draft, pdd: { ...draft.pdd, customParameters: e.target.value } })}
                      placeholder='{"uid":"user1"}'
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}

              {activePlatform === "vip" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={draft.vip.enabled}
                      onChange={(e) => setDraft({ ...draft, vip: { ...draft.vip, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用唯品会转链")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("唯品会授权 SID（必填）")}</label>
                    <input
                      value={draft.vip.sid}
                      onChange={(e) => setDraft({ ...draft, vip: { ...draft.vip, sid: e.target.value } })}
                      placeholder={t("折淘客唯品会授权后获取")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("渠道标识 chanTag（可选）")}</label>
                    <input
                      value={draft.vip.chanTag}
                      onChange={(e) => setDraft({ ...draft, vip: { ...draft.vip, chanTag: e.target.value } })}
                      placeholder={t("推广位 PID，可留空")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}

              {activePlatform === "douyin" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-2">
                    <input
                      type="checkbox"
                      checked={draft.douyin.enabled}
                      onChange={(e) => setDraft({ ...draft, douyin: { ...draft.douyin, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用抖音商品转链")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("折淘客授权 SID（必填）")}</label>
                    <input
                      value={draft.douyin.sid}
                      onChange={(e) => setDraft({ ...draft, douyin: { ...draft.douyin, sid: e.target.value } })}
                      placeholder={t("折淘客账号授权 SID")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("自定义字段 external_info（可选）")}</label>
                    <input
                      value={draft.douyin.externalInfo}
                      onChange={(e) => setDraft({ ...draft, douyin: { ...draft.douyin, externalInfo: e.target.value } })}
                      placeholder={t("仅返利场景需填最多11位数字")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}

              {activePlatform === "meituan" && (
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-3">
                    <input
                      type="checkbox"
                      checked={draft.meituan.enabled}
                      onChange={(e) => setDraft({ ...draft, meituan: { ...draft.meituan, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用美团外卖 / 闪购 / 团购转链")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("折淘客授权 SID（必填）")}</label>
                    <input
                      value={draft.meituan.sid}
                      onChange={(e) => setDraft({ ...draft, meituan: { ...draft.meituan, sid: e.target.value } })}
                      placeholder={t("折淘客账号授权 SID")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("链接形态（linkType）")}</label>
                    <select
                      value={draft.meituan.linkType}
                      onChange={(e) =>
                        setDraft({ ...draft, meituan: { ...draft.meituan, linkType: e.target.value as "1" | "2" | "5" } })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="2">{t("H5 短链接（推荐）")}</option>
                      <option value="1">{t("H5 长链接")}</option>
                      <option value="5">{t("团口令")}</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("customer_id（可选）")}</label>
                    <input
                      value={draft.meituan.customerId}
                      onChange={(e) => setDraft({ ...draft, meituan: { ...draft.meituan, customerId: e.target.value } })}
                      placeholder={t("最多11位数字，可留空")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}

              {activePlatform === "eleme" && (
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800 md:col-span-3">
                    <input
                      type="checkbox"
                      checked={draft.eleme.enabled}
                      onChange={(e) => setDraft({ ...draft, eleme: { ...draft.eleme, enabled: e.target.checked } })}
                      className="h-4 w-4 accent-brand"
                    />
                    {t("启用饿了么 / 淘宝闪购转链")}
                  </label>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-800">{t("折淘客授权 SID（必填）")}</label>
                    <input
                      value={draft.eleme.sid}
                      onChange={(e) => setDraft({ ...draft, eleme: { ...draft.eleme, sid: e.target.value } })}
                      placeholder={t("折淘客账号授权 SID")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("默认活动 ID")}</label>
                    <input
                      value={draft.eleme.defaultActivityId}
                      onChange={(e) =>
                        setDraft({ ...draft, eleme: { ...draft.eleme, defaultActivityId: e.target.value } })
                      }
                      placeholder="10144"
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-ink-700">{t("customer_id（可选）")}</label>
                    <input
                      value={draft.eleme.customerId}
                      onChange={(e) => setDraft({ ...draft, eleme: { ...draft.eleme, customerId: e.target.value } })}
                      placeholder={t("最多11位数字，可留空")}
                      className={INPUT_CLS + " font-mono"}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {/* Section 3: 在线自动识别 & 转链测试器 */}
      <section className="panel space-y-3.5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 pb-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink-950">
              <Sparkles size={14} className="text-accent" />
              {t("3. 在线自动识别 & 转链测试器")}
            </h2>
            <p className="text-[12px] text-ink-500">
              {t("随便粘贴一段含京东 / 淘宝 / 拼多多 / 唯品会 / 抖音 / 美团 / 中转短链的文案，测试自动路由与替换效果。")}
            </p>
          </div>
          <label className="flex items-center gap-1.5 text-[12px] text-ink-600">
            <input
              type="checkbox"
              checked={bypassCache}
              onChange={(e) => setBypassCache(e.target.checked)}
              className="h-3.5 w-3.5 accent-brand"
            />
            {t("跳过 24h 缓存强制实测")}
          </label>
        </div>

        <textarea
          rows={4}
          value={testInput}
          onChange={(e) => setTestInput(e.target.value)}
          placeholder={t("示例：\n1. 先领券 https://u.jd.com/xxxxxx\n2. 淘宝好价 https://m.tb.cn/h.xxxxxx ￥AbCdEfGhIjK￥")}
          className="w-full rounded-md border border-ink-200 bg-surface p-2.5 font-mono text-[12px] text-ink-900 placeholder:text-ink-400 outline-none focus:border-accent"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-solid px-3.5 text-[12px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
          >
            {testing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {testing ? t("正在识别并转链…") : t("自动识别并测试转链")}
          </button>
          {testResult && (
            <span className="font-mono text-[11.5px] text-ink-500">
              {t("耗时 {ms}ms · 识别 {total} 条 · 成功 {ok} · 跳过 {skip} · 失败 {fail}", {
                ms: testResult.elapsedMs,
                total: testResult.stats.total,
                ok: testResult.stats.converted,
                skip: testResult.stats.skipped,
                fail: testResult.stats.failed,
              })}
            </span>
          )}
        </div>

        {testResult && (
          <div className="space-y-3 pt-1">
            {testResult.links.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[12px] font-medium text-ink-700">{t("逐条路由识别明细")}</div>
                <div className="space-y-1.5">
                  {testResult.links.map((l, idx) => (
                    <div
                      key={idx}
                      className="space-y-1 rounded-md border border-ink-200 bg-surface-hover p-2.5 text-[11.5px]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">
                          {l.platformLabel}
                        </span>
                        <span
                          className={
                            "rounded px-1.5 py-0.5 font-medium " +
                            (l.status === "converted"
                              ? "bg-deal-subtle text-deal"
                              : l.status === "failed"
                                ? "bg-alert-subtle text-alert"
                                : "bg-ink-200/80 text-ink-600")
                          }
                        >
                          {l.status === "converted"
                            ? l.fromCache
                              ? t("转链成功（缓存）")
                              : t("转链成功")
                            : l.status === "failed"
                              ? t("转链失败")
                              : l.status === "skipped_unconfigured"
                                ? t("该平台未配置")
                                : t("非电商链接")}
                        </span>
                        {l.commission && (
                          <span className="rounded bg-code-subtle px-1.5 py-0.5 font-mono text-code">
                            {t("预估佣金")} {l.commission}
                          </span>
                        )}
                      </div>
                      <div className="break-all font-mono text-ink-500">
                        {t("原：")}
                        {l.original}
                      </div>
                      {l.resolvedUrl && (
                        <div className="break-all font-mono text-ink-500">
                          {t("解短链：")}
                          {l.resolvedUrl}
                        </div>
                      )}
                      {l.convertedUrl && (
                        <div className="break-all font-mono font-medium text-deal">
                          {t("新链：")}
                          {l.convertedUrl}
                        </div>
                      )}
                      {l.convertedTkl && (
                        <div className="break-all font-mono font-medium text-accent">
                          {t("新口令：")}
                          {l.convertedTkl}
                        </div>
                      )}
                      {l.error && <div className="text-alert">{l.error}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-ink-700">{t("转换后的发单文案")}</span>
                <button
                  type="button"
                  onClick={() => void copyText(testResult.shareCopy)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-ink-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-800 hover:bg-surface-hover"
                >
                  {copiedTest ? <Check size={12} className="text-deal" /> : <Copy size={12} />}
                  {copiedTest ? t("已复制") : t("一键复制文案")}
                </button>
              </div>
              <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap break-all rounded-md border border-ink-200 bg-surface p-3 font-mono text-[12px] text-ink-900">
                {testResult.shareCopy}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
