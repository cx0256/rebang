import { useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Save, SlidersHorizontal, Sparkles, Trash2, Users } from "lucide-react";
import { DEAL_CHANNELS, DEAL_PLATFORMS } from "../../../shared/deal-facets.ts";
import { DEAL_TIER_META, type DealTier } from "../../../shared/deal-tier.ts";
import {
  TIER_PREF_MATCH_TYPES,
  type AdminTierPolicy,
  type AdminTierPolicyRule,
  type TierPrefMatchType,
  type UserTierPreference,
} from "../../../shared/tier-engine.ts";
import { t } from "../lib/i18n.ts";

type CrowdOverview = {
  totalUserOverrides: number;
  totalUserPreferences: number;
  distinctUsers: number;
  adminItemOverrides: number;
  reachedConsensus: number;
  behaviorInsights?: {
    windowHours: number;
    activeUsers: number;
    totalEvents: number;
    risingTopics: Array<{ term: string; score: number; users: number; stars: number; opens: number }>;
    negativeSignals: Array<{ term: string; ratio: number; users: number; negatives: number; regionalIgnored: number }>;
    regionalTrends: Array<{ region: string; label: string; hotScore: number; users: number }>;
    summaryLines: string[];
  };
  trends: Array<{
    targetKey: string;
    targetType: "item" | "product" | "pref";
    matchType?: TierPrefMatchType;
    matchValue?: string;
    tier: DealTier;
    votes: number;
    confidence: number;
    distribution: Partial<Record<DealTier, number>>;
    updatedAt: string;
  }>;
};

const TIER_OPTS: ReadonlyArray<{ key: DealTier; label: string }> = [
  { key: "urgent", label: "🚨 紧急神车" },
  { key: "high", label: "🔥 高价值" },
  { key: "daily", label: "💙 日常羊毛" },
];

const TIER_PILL_CLS: Record<DealTier, string> = {
  urgent: "border-alert-border/80 bg-alert-subtle text-alert",
  high: "border-deal-border/80 bg-deal-subtle text-deal",
  daily: "border-ink-200 bg-ink-100 text-ink-700",
};

const INPUT_CLS =
  "h-8 rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] text-ink-900 placeholder:text-ink-400 outline-none focus:border-accent";

function MatchValueInput({
  matchType,
  value,
  onChange,
}: {
  matchType: TierPrefMatchType;
  value: string;
  onChange: (v: string) => void;
}) {
  if (matchType === "platform") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLS + " w-full"}>
        <option value="">{t("选择平台…")}</option>
        {DEAL_PLATFORMS.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label} ({p.key})
          </option>
        ))}
      </select>
    );
  }
  if (matchType === "channel") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLS + " w-full"}>
        <option value="">{t("选择渠道…")}</option>
        {DEAL_CHANNELS.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label} ({c.key})
          </option>
        ))}
      </select>
    );
  }
  if (matchType === "price_signal") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLS + " w-full"}>
        <option value="">{t("选择价格信号…")}</option>
        <option value="record_low">{t("破历史低价 (record_low)")}</option>
        <option value="great_deal">{t("低于90天均价15%+ (great_deal)")}</option>
      </select>
    );
  }
  const placeholder = TIER_PREF_MATCH_TYPES.find((x) => x.key === matchType)?.placeholder ?? "";
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={INPUT_CLS + " w-full"}
    />
  );
}

export function TierPolicySection({
  isAdminScope,
  onChanged,
  onNotify,
}: {
  isAdminScope: boolean;
  onChanged?: () => void;
  onNotify?: (msg: string) => void;
}) {
  const [prefs, setPrefs] = useState<UserTierPreference[]>([]);
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [matchType, setMatchType] = useState<TierPrefMatchType>("keyword");
  const [matchValue, setMatchValue] = useState("");
  const [targetTier, setTargetTier] = useState<DealTier>("high");
  const [savingPref, setSavingPref] = useState(false);

  // 管理员 P3/P4 状态
  const [policy, setPolicy] = useState<AdminTierPolicy | null>(null);
  const [overview, setOverview] = useState<CrowdOverview | null>(null);
  const [adminRuleType, setAdminRuleType] = useState<TierPrefMatchType>("keyword");
  const [adminRuleValue, setAdminRuleValue] = useState("");
  const [adminRuleTier, setAdminRuleTier] = useState<DealTier>("high");
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [recomputing, setRecomputing] = useState(false);

  const loadAll = async () => {
    setLoadingPrefs(true);
    try {
      const r1 = await fetch("/api/tier/preferences");
      if (r1.ok) {
        const d1 = (await r1.json()) as { preferences?: UserTierPreference[] };
        setPrefs(d1.preferences ?? []);
      }
      if (isAdminScope) {
        const r2 = await fetch("/api/admin/tier/policy");
        if (r2.ok) {
          const d2 = (await r2.json()) as { policy: AdminTierPolicy; overview: CrowdOverview };
          setPolicy(d2.policy);
          setOverview(d2.overview);
        }
      }
    } finally {
      setLoadingPrefs(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [isAdminScope]);

  const addUserPref = async () => {
    const val = matchValue.trim();
    if (!val) return;
    setSavingPref(true);
    try {
      const res = await fetch("/api/tier/preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ matchType, matchValue: val, targetTier }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        preferences?: UserTierPreference[];
      };
      if (!res.ok || !data.ok) {
        onNotify?.(data.error ?? t("保存个人调级偏好失败"));
        return;
      }
      if (data.preferences) setPrefs(data.preferences);
      setMatchValue("");
      onChanged?.();
      onNotify?.(t("已保存个人调级偏好（优先于管理员与大数据默认）"));
    } finally {
      setSavingPref(false);
    }
  };

  const togglePref = async (id: number, enabled: boolean) => {
    const res = await fetch(`/api/tier/preferences/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const data = (await res.json().catch(() => ({}))) as { preferences?: UserTierPreference[] };
    if (res.ok && data.preferences) {
      setPrefs(data.preferences);
      onChanged?.();
    }
  };

  const removePref = async (id: number) => {
    const res = await fetch(`/api/tier/preferences/${id}`, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { preferences?: UserTierPreference[] };
    if (res.ok && data.preferences) {
      setPrefs(data.preferences);
      onChanged?.();
      onNotify?.(t("已删除该个人调级偏好"));
    }
  };

  const savePolicy = async (next: AdminTierPolicy, toastMsg?: string) => {
    setSavingPolicy(true);
    try {
      const res = await fetch("/api/admin/tier/policy", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        policy?: AdminTierPolicy;
        overview?: CrowdOverview;
      };
      if (!res.ok || !data.policy) {
        onNotify?.(data.error ?? t("保存全局策略失败"));
        return;
      }
      setPolicy(data.policy);
      if (data.overview) setOverview(data.overview);
      onChanged?.();
      onNotify?.(toastMsg ?? t("全站默认调级策略已更新（不影响已手动调级的用户）"));
    } finally {
      setSavingPolicy(false);
    }
  };

  const addAdminRule = async (mt: TierPrefMatchType, mv: string, tier: DealTier) => {
    if (!policy || !mv.trim()) return;
    const rule: AdminTierPolicyRule = {
      id: `${Date.now().toString(36)}`,
      matchType: mt,
      matchValue: mv.trim(),
      targetTier: tier,
      enabled: true,
    };
    await savePolicy({ ...policy, rules: [...policy.rules, rule] }, t("已添加全站默认规则（仅影响未设个人偏好的用户）"));
    setAdminRuleValue("");
  };

  const runCrowdRecompute = async () => {
    setRecomputing(true);
    try {
      const res = await fetch("/api/admin/tier/recompute", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: { itemTargets: number; productTargets: number; prefTrends: number; reachedThreshold: number };
        overview?: CrowdOverview;
      };
      if (res.ok) {
        if (data.overview) setOverview(data.overview);
        onChanged?.();
        const s = data.summary;
        onNotify?.(
          t("大数据共识已汇总：单条 {a} / 标品 {b} / 偏好趋势 {c}（达阈值 {d}）", {
            a: s?.itemTargets ?? 0,
            b: s?.productTargets ?? 0,
            c: s?.prefTrends ?? 0,
            d: s?.reachedThreshold ?? 0,
          }),
        );
      }
    } finally {
      setRecomputing(false);
    }
  };

  const matchTypeLabel = (mt: TierPrefMatchType) =>
    TIER_PREF_MATCH_TYPES.find((x) => x.key === mt)?.label ?? mt;

  return (
    <div className="mt-5 space-y-5">
      {/* 5 级优先级规则总览 */}
      <div className="panel space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
              <SlidersHorizontal size={15} className="text-accent" />
              {t("我的同类档位偏好")}
            </div>
            <p className="mt-1 text-[12px] text-ink-500">
              {t("优先顺序：")}
              <strong className="font-medium text-ink-800">
                我的手动选择 &gt; 我的同类偏好 &gt; 官方默认策略 &gt; 大家公认 &gt; 智能推荐
              </strong>
            </p>
          </div>
          <span className="rounded-md bg-ink-100 px-2 py-0.5 font-mono text-[11px] font-medium text-ink-700">
            {prefs.length} {t("条规则")}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-12">
          <select
            value={matchType}
            onChange={(e) => {
              setMatchType(e.target.value as TierPrefMatchType);
              setMatchValue("");
            }}
            className={INPUT_CLS + " sm:col-span-3"}
          >
            {TIER_PREF_MATCH_TYPES.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
          <div className="sm:col-span-4">
            <MatchValueInput matchType={matchType} value={matchValue} onChange={setMatchValue} />
          </div>
          <select
            value={targetTier}
            onChange={(e) => setTargetTier(e.target.value as DealTier)}
            className={INPUT_CLS + " sm:col-span-3"}
          >
            {TIER_OPTS.map((o) => (
              <option key={o.key} value={o.key}>
                {t("归类为：")}
                {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={savingPref || !matchValue.trim()}
            onClick={() => void addUserPref()}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-solid px-3 text-[12px] font-medium text-on-solid hover:opacity-90 disabled:opacity-40 sm:col-span-2"
          >
            {savingPref ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            {t("保存偏好")}
          </button>
        </div>

        <div className="divide-y divide-ink-100 rounded-lg border border-ink-200 bg-surface">
          {loadingPrefs ? (
            <div className="p-4 text-center text-[12px] text-ink-400">{t("加载中…")}</div>
          ) : prefs.length === 0 ? (
            <div className="p-5 text-center text-[12px] text-ink-500">
              {t("暂无个人调级偏好规则。可在这里添加，或在任意条目详情的「价值档位」里一键存为同类偏好。")}
            </div>
          ) : (
            prefs.map((p) => (
              <div
                key={p.id}
                className={"flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] " + (p.enabled ? "" : "opacity-55")}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">{matchTypeLabel(p.matchType)}</span>
                  <span className="font-mono font-medium text-ink-950">{p.matchValue}</span>
                  <span className="text-ink-400">→</span>
                  <span className={"rounded border px-1.5 py-0.5 text-[11px] font-medium " + TIER_PILL_CLS[p.targetTier]}>
                    {DEAL_TIER_META[p.targetTier].shortLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void togglePref(p.id, !p.enabled)}
                    className={
                      "rounded-md px-2 py-0.5 text-[11px] font-medium " +
                      (p.enabled ? "bg-deal-subtle text-deal" : "bg-ink-100 text-ink-500")
                    }
                  >
                    {p.enabled ? t("生效中") : t("已暂停")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removePref(p.id)}
                    className="rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                    title={t("删除此偏好")}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 管理员全局默认策略 (P3) + 大数据群体共识 (P4) */}
      {isAdminScope && policy && (
        <div className="panel space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ink-100 pb-3">
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
                <Users size={15} className="text-accent" />
                {t("全站默认策略与群体共识")}
              </div>
              <p className="mt-1 text-[12px] text-ink-500">
                {t("仅决定全站默认分类和默认推送；凡用户已手动调级或设了个人偏好的内容，一律以用户自己的选择为准。")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={recomputing}
                onClick={() => void runCrowdRecompute()}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-brand-border bg-brand-subtle px-2.5 text-[12px] font-medium text-accent hover:opacity-90 disabled:opacity-50"
              >
                {recomputing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                {t("立即汇总大数据共识")}
              </button>
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => void savePolicy(policy)}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-solid px-3 text-[12px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
              >
                {savingPolicy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                {t("保存全局策略")}
              </button>
            </div>
          </div>

          {overview && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {[
                { label: "参与用户数", val: overview.distinctUsers },
                { label: "用户单条调级", val: overview.totalUserOverrides },
                { label: "用户偏好规则", val: overview.totalUserPreferences },
                { label: "已达阈值共识", val: overview.reachedConsensus },
                { label: "管理员单条定调", val: overview.adminItemOverrides },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-ink-200 bg-surface-hover p-2.5">
                  <div className="text-[11px] text-ink-500">{t(m.label)}</div>
                  <div className="mt-0.5 font-mono text-[16px] font-semibold text-ink-950">{m.val}</div>
                </div>
              ))}
            </div>
          )}

          {/* 大数据共识参数 & 默认推送档位 */}
          <div className="grid gap-3 rounded-lg border border-ink-200 bg-surface-hover p-3.5 text-[12px] md:grid-cols-3">
            <label className="flex cursor-pointer items-center justify-between gap-2 md:col-span-3">
              <span className="font-medium text-ink-900">
                {t("启用大数据群体共识（自动汇总大量用户的调级偏好，优化全站默认分类）")}
              </span>
              <input
                type="checkbox"
                checked={policy.enableCrowdConsensus}
                onChange={(e) => setPolicy({ ...policy, enableCrowdConsensus: e.target.checked })}
                className="h-4 w-4 accent-brand"
              />
            </label>
            <div className="space-y-1">
              <label className="text-[11.5px] text-ink-600">{t("最小生效独立用户数")}</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={policy.crowdMinVotes}
                onChange={(e) => setPolicy({ ...policy, crowdMinVotes: Math.max(1, Number(e.target.value) || 1) })}
                className={INPUT_CLS + " w-full font-mono"}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11.5px] text-ink-600">{t("最小一致率阈值 (0.50 ~ 0.95)")}</label>
              <input
                type="number"
                step={0.05}
                min={0.5}
                max={0.95}
                value={policy.crowdMinRatio}
                onChange={(e) => setPolicy({ ...policy, crowdMinRatio: Number(e.target.value) || 0.6 })}
                className={INPUT_CLS + " w-full font-mono"}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11.5px] text-ink-600">{t("全站默认直推档位")}</label>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {TIER_OPTS.map((o) => {
                  const checked = policy.defaultPushTiers.includes(o.key);
                  return (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => {
                        const next = checked
                          ? policy.defaultPushTiers.filter((x) => x !== o.key)
                          : [...policy.defaultPushTiers, o.key];
                        setPolicy({ ...policy, defaultPushTiers: next.length ? next : ["urgent"] });
                      }}
                      className={
                        "rounded border px-2 py-0.5 text-[11px] font-medium " +
                        (checked ? TIER_PILL_CLS[o.key] : "border-ink-200 bg-surface text-ink-400")
                      }
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 管理员一键全局规则 */}
          <div className="space-y-2.5">
            <div className="text-[12.5px] font-semibold text-ink-900">{t("管理员一键全站默认规则")}</div>
            <div className="grid gap-2 sm:grid-cols-12">
              <select
                value={adminRuleType}
                onChange={(e) => {
                  setAdminRuleType(e.target.value as TierPrefMatchType);
                  setAdminRuleValue("");
                }}
                className={INPUT_CLS + " sm:col-span-3"}
              >
                {TIER_PREF_MATCH_TYPES.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
              <div className="sm:col-span-4">
                <MatchValueInput matchType={adminRuleType} value={adminRuleValue} onChange={setAdminRuleValue} />
              </div>
              <select
                value={adminRuleTier}
                onChange={(e) => setAdminRuleTier(e.target.value as DealTier)}
                className={INPUT_CLS + " sm:col-span-3"}
              >
                {TIER_OPTS.map((o) => (
                  <option key={o.key} value={o.key}>
                    {t("默认归类：")}
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={savingPolicy || !adminRuleValue.trim()}
                onClick={() => void addAdminRule(adminRuleType, adminRuleValue, adminRuleTier)}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-solid px-3 text-[12px] font-medium text-on-solid hover:opacity-90 disabled:opacity-40 sm:col-span-2"
              >
                <Plus size={12} />
                {t("添加策略")}
              </button>
            </div>

            {policy.rules.length > 0 && (
              <div className="divide-y divide-ink-100 rounded-lg border border-ink-200 bg-surface">
                {policy.rules.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[12px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">{matchTypeLabel(r.matchType)}</span>
                      <span className="font-mono font-medium text-ink-950">{r.matchValue}</span>
                      <span className="text-ink-400">→</span>
                      <span className={"rounded border px-1.5 py-0.5 text-[11px] font-medium " + TIER_PILL_CLS[r.targetTier]}>
                        {DEAL_TIER_META[r.targetTier].shortLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void savePolicy({
                            ...policy,
                            rules: policy.rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)),
                          })
                        }
                        className={
                          "rounded-md px-2 py-0.5 text-[11px] font-medium " +
                          (r.enabled ? "bg-deal-subtle text-deal" : "bg-ink-100 text-ink-500")
                        }
                      >
                        {r.enabled ? t("启用中") : t("已停用")}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void savePolicy({ ...policy, rules: policy.rules.filter((x) => x.id !== r.id) })
                        }
                        className="rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 多维行为信号与地域趋势摘要（SQL 预聚合，喂给 AI 蒸馏且支持管理员审阅） */}
          {overview?.behaviorInsights && overview.behaviorInsights.totalEvents > 0 && (
            <div className="space-y-2.5 border-t border-ink-100 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-900">
                  <Sparkles size={13} className="text-accent" />
                  {t("多维行为信号与地域热点（时间衰减 · 防刷加权）")}
                </div>
                <span className="font-mono text-[11px] text-ink-500">
                  {overview.behaviorInsights.activeUsers} {t("位活跃用户")} · {overview.behaviorInsights.totalEvents}{" "}
                  {t("条去重行为事件")}
                </span>
              </div>

              <div className="grid gap-2.5 md:grid-cols-3">
                {overview.behaviorInsights.risingTopics.length > 0 && (
                  <div className="rounded-lg border border-deal-border/60 bg-deal-subtle/35 p-2.5 text-[11.5px]">
                    <div className="mb-1.5 font-semibold text-deal">{t("高点击/高收藏上升词")}</div>
                    <div className="space-y-1">
                      {overview.behaviorInsights.risingTopics.map((item) => (
                        <div key={item.term} className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-ink-900">{item.term}</span>
                          <span className="shrink-0 font-mono text-[10.5px] text-ink-500">
                            ★{item.stars} · ↗{item.opens} · {item.users}人
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {overview.behaviorInsights.negativeSignals.length > 0 && (
                  <div className="rounded-lg border border-alert-border/60 bg-alert-subtle/35 p-2.5 text-[11.5px]">
                    <div className="mb-1.5 font-semibold text-alert">{t("高频屏蔽/低兴趣信号")}</div>
                    <div className="space-y-1">
                      {overview.behaviorInsights.negativeSignals.map((item) => (
                        <div key={item.term} className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-ink-900">{item.term}</span>
                          <span className="shrink-0 font-mono text-[10.5px] text-ink-500">
                            负向{Math.round(item.ratio * 100)}% · {item.negatives}次
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {overview.behaviorInsights.regionalTrends.length > 0 && (
                  <div className="rounded-lg border border-brand-border/60 bg-brand-subtle/35 p-2.5 text-[11.5px]">
                    <div className="mb-1.5 font-semibold text-accent">{t("地域限定热点（已隔离跨区）")}</div>
                    <div className="space-y-1">
                      {overview.behaviorInsights.regionalTrends.map((r) => (
                        <div key={r.region} className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-ink-900">{r.label}</span>
                          <span className="shrink-0 font-mono text-[10.5px] text-ink-500">
                            热度{r.hotScore} · {r.users}人
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 热门群体调级偏好趋势（支持管理员一键采纳为 P3 默认规则） */}
          {overview && overview.trends.length > 0 && (
            <div className="space-y-2 border-t border-ink-100 pt-3">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-900">
                <Sparkles size={13} className="text-accent" />
                {t("用户调级大数据共识趋势")}
              </div>
              <div className="max-h-[220px] divide-y divide-ink-100 overflow-auto rounded-lg border border-ink-200 bg-surface">
                {overview.trends.map((tr) => (
                  <div key={tr.targetKey} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11.5px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-600">
                        {tr.targetType === "item" ? t("单条") : tr.targetType === "product" ? t("同标品") : t("偏好")}
                      </span>
                      <span className="font-mono text-ink-900">{tr.matchValue ?? tr.targetKey}</span>
                      <span className={"rounded border px-1.5 py-0.5 text-[10.5px] font-medium " + TIER_PILL_CLS[tr.tier]}>
                        {DEAL_TIER_META[tr.tier].shortLabel}
                      </span>
                      <span className="font-mono text-ink-500">
                        {tr.votes}票 · {Math.round(tr.confidence * 100)}%一致
                      </span>
                    </div>
                    {tr.matchType && tr.matchValue && (
                      <button
                        type="button"
                        onClick={() => void addAdminRule(tr.matchType!, tr.matchValue!, tr.tier)}
                        className="rounded border border-brand-border bg-brand-subtle px-2 py-0.5 text-[11px] font-medium text-accent hover:opacity-90"
                      >
                        {t("一键采纳为全局默认")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
