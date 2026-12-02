import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleX,
  Clock,
  ExternalLink,
  FlaskConical,
  History,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Filter,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingDown,
  X,
  Zap,
} from "lucide-react";
import { KIND_LABEL, OBTAIN_LABEL, categoryLabel, timeAgo } from "../lib/sources.ts";
import { AI_PROVIDER_LABELS, inferAiProvider } from "../../../shared/ai-models.ts";
import type { AiFailoverNotice, AiLearningOverview, AiModelPreset, AiPayload, AiSettings, AiSourceMode, AiStage, AiStats, PublicAiModelProfile, Source } from "../types.ts";
import { t } from "../lib/i18n.ts";

const STAGE_META: Record<AiStage, { label: string; cls: string }> = {
  sync: { label: t("推送前同步"), cls: "bg-brand-subtle text-accent border-brand-border" },
  queue: { label: t("异步队列"), cls: "bg-ink-100 text-ink-700 border-ink-200" },
  backfill: { label: t("历史补审"), cls: "bg-code-subtle text-code border-code-border" },
  test: { label: t("连通测试"), cls: "bg-deal-subtle text-deal border-deal-border" },
};

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

type TestResult = {
  ok: boolean;
  ms: number;
  model: string;
  results: {
    title: string;
    keep: boolean;
    category: string;
    kind?: string;
    obtain?: string;
    quality?: number | null;
    reason: string;
  }[];
  error?: string;
  failover?: AiFailoverNotice | null;
  switched?: boolean;
  activeProfile?: PublicAiModelProfile;
  settings?: AiSettings;
};

type BackfillMode = "pending" | "recent" | "rejected";

function SwitchRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className="flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-2.5 text-left transition-colors hover:border-ink-300"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink-900">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-snug break-words text-ink-500">{hint}</div>}
      </div>
      <span
        className={
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors " +
          (value ? "bg-solid" : "bg-ink-300")
        }
      >
        <span
          className={
            "inline-block h-3.5 w-3.5 transform rounded-full bg-knob shadow-sm transition-transform " +
            (value ? "translate-x-4.5" : "translate-x-0.5")
          }
        />
      </span>
    </button>
  );
}

export function AiPanel({
  data,
  sources,
  reload,
  onNotify,
  sourceName = (id: string) => id,
  onOpenItem,
}: {
  data: AiPayload | null;
  sources: Source[];
  reload: () => void;
  onNotify?: (msg: string) => void;
  sourceName?: (id: string) => string;
  onOpenItem?: (id: number) => void;
}) {
  const [form, setForm] = useState<AiSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [backfilling, setBackfilling] = useState(false);
  const [reclassifying, setReclassifying] = useState(false);
  const [deduping, setDeduping] = useState(false);
  const [dedupResult, setDedupResult] = useState<{ scanned: number; merged: number; clusters: number; skippedReason?: string } | null>(null);
  const [backfillMode, setBackfillMode] = useState<BackfillMode>("pending");
  const [backfillLimit, setBackfillLimit] = useState(200);
  const [backfill, setBackfill] = useState<{
    reviewed: number;
    rejected: number;
    skippedBlocked?: number;
    scanned: number;
    mode?: BackfillMode;
    error?: string;
    failover?: AiFailoverNotice | null;
    switched?: boolean;
    activeProfile?: PublicAiModelProfile;
    settings?: AiSettings;
  } | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [showSamples, setShowSamples] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [liveStats, setLiveStats] = useState<AiStats | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [sampleFilter, setSampleFilter] = useState<"all" | "kept" | "rejected">("all");
  const [sampleQuery, setSampleQuery] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [profileNameDraft, setProfileNameDraft] = useState<string>("");
  const [renamingProfileId, setRenamingProfileId] = useState<string | null>(null);
  const [inlineNameDraft, setInlineNameDraft] = useState<string>("");
  const [renamingSaving, setRenamingSaving] = useState(false);
  const [switchingProfileId, setSwitchingProfileId] = useState<string | null>(null);
  const [togglingFallbackId, setTogglingFallbackId] = useState<string | null>(null);
  const [clearingErrorId, setClearingErrorId] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingProfileId, setDeletingProfileId] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [localFailover, setLocalFailover] = useState<AiFailoverNotice | null>(null);
  const [dismissedFailoverAt, setDismissedFailoverAt] = useState<string | null>(null);
  const [learning, setLearning] = useState<AiLearningOverview | null>(null);
  const [distilling, setDistilling] = useState(false);
  const [showMemories, setShowMemories] = useState(false);
  const [showAddModel, setShowAddModel] = useState(false);
  const [newModelDraft, setNewModelDraft] = useState({
    name: "",
    baseUrl: "",
    model: "",
    apiKey: "",
    temperature: "0",
    maxCompletionTokens: "",
    extraBodyText: "",
    autoFallbackOnError: false,
  });

  useEffect(() => {
    if (data?.settings && !form) {
      setForm({ ...data.settings });
      const activeId = data.settings.activeProfileId || data.settings.profiles?.[0]?.id || "";
      setSelectedProfileId(activeId);
      const activeProf = data.settings.profiles?.find((p) => p.id === activeId);
      if (activeProf) setProfileNameDraft(activeProf.name);
    }
  }, [data, form]);

  useEffect(() => {
    if (data?.stats) setLiveStats(data.stats);
  }, [data?.stats]);

  useEffect(() => {
    let alive = true;
    fetch("/api/ai/learning?days=14")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: AiLearningOverview | null) => {
        if (alive && j) setLearning(j);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      alive = false;
    };
  }, [data?.stats?.kept, data?.stats?.rejected]);

  useEffect(() => {
    if (!data?.settings) return;
    setForm((prev) =>
      prev
        ? {
            ...prev,
            enabled: data.settings.enabled,
            activeProfileId: data.settings.activeProfileId,
            profiles: data.settings.profiles,
            presets: data.settings.presets,
            lastFailover: data.settings.lastFailover,
            learnFromFeedback: data.settings.learnFromFeedback,
            preFilterEnabled: data.settings.preFilterEnabled,
            aiDedupEnabled: data.settings.aiDedupEnabled,
            aiDedupWindowHours: data.settings.aiDedupWindowHours,
            skipFreebieSources: data.settings.skipFreebieSources,
            sourceMode: data.settings.sourceMode,
            sourceIds: data.settings.sourceIds,
            customNoiseKeywords: data.settings.customNoiseKeywords,
          }
        : prev,
    );
  }, [
    data?.settings?.enabled,
    data?.settings?.activeProfileId,
    data?.settings?.profiles,
    data?.settings?.lastFailover,
    data?.settings?.learnFromFeedback,
    data?.settings?.preFilterEnabled,
    data?.settings?.skipFreebieSources,
    data?.settings?.sourceMode,
    data?.settings?.sourceIds,
    data?.settings?.customNoiseKeywords,
  ]);

  const st = liveStats ?? data?.stats;
  const activeJobs = st?.telemetry?.active ?? [];
  const isLiveActive = Boolean(backfilling || testing || st?.queue?.running || activeJobs.length > 0);

  // 有任务运行时 750ms 高频刷新进度与实时判定流；空闲时 5s 静默同步后台采集结果与自动切换状态
  useEffect(() => {
    if (!data) return;
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch("/api/ai/live");
        if (!r.ok || !alive) return;
        const j = (await r.json()) as {
          stats?: AiStats;
          activeProfileId?: string;
          lastFailover?: AiFailoverNotice | null;
          profiles?: PublicAiModelProfile[];
        };
        if (j.stats && alive) setLiveStats(j.stats);
        if (alive && j.profiles) {
          setForm((prev) => (prev ? { ...prev, profiles: j.profiles } : prev));
        }
        if (alive && j.lastFailover) {
          setLocalFailover((prev) => (!prev || j.lastFailover!.at > prev.at ? j.lastFailover! : prev));
        }
        if (alive && j.activeProfileId && data.settings.activeProfileId && j.activeProfileId !== data.settings.activeProfileId) {
          reload();
        }
      } catch {
        /* ignore */
      }
    };
    if (isLiveActive) void poll();
    const timer = window.setInterval(() => void poll(), isLiveActive ? 750 : 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [Boolean(data), isLiveActive, data?.settings?.activeProfileId]);

  // 活动任务计时器：每秒平滑更新已运行秒数
  useEffect(() => {
    if (!isLiveActive) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [isLiveActive]);

  const recentFiltered = useMemo(() => {
    const list = st?.recent ?? [];
    const q = sampleQuery.trim().toLowerCase();
    return list.filter((r) => {
      if (sampleFilter === "kept" && !r.keep) return false;
      if (sampleFilter === "rejected" && r.keep !== false) return false;
      if (!q) return true;
      const src = r.sourceId ? sourceName(r.sourceId).toLowerCase() : "";
      return (
        r.title.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        src.includes(q)
      );
    });
  }, [st?.recent, sampleFilter, sampleQuery, sourceName]);

  if (!data || !form || !st) {
    return <div className="panel p-6 text-[13px] text-ink-500">{t("正在读取 AI 配置…")}</div>;
  }

  const s = data.settings;
  const profiles: PublicAiModelProfile[] = form.profiles ?? s.profiles ?? [];
  const presets: AiModelPreset[] = s.presets ?? [];
  const effectiveSelectedId = selectedProfileId || s.activeProfileId || profiles[0]?.id || "";
  const selectedProfile = profiles.find((p) => p.id === effectiveSelectedId) ?? profiles[0] ?? null;
  const activeProfile = profiles.find((p) => p.id === (form.activeProfileId || s.activeProfileId)) ?? null;
  const eligibleFallbackProfiles = profiles.filter(
    (p) => p.id !== (activeProfile?.id ?? s.activeProfileId) && Boolean(p.autoFallbackOnError) && p.hasKey && Boolean(p.baseUrl && p.model),
  );
  const availablePresets = presets.filter((preset) => !profiles.some((p) => p.id === preset.id));
  const total = st.kept + st.rejected + st.pending;
  const keptPct = total ? Math.round((st.kept / total) * 100) : 0;
  const enabledSources = sources.filter((src) => src.enabled);

  const failoverCandidates = [localFailover, st.lastFailover ?? null, s.lastFailover ?? null].filter(
    (x): x is AiFailoverNotice => Boolean(x),
  );
  failoverCandidates.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  const rawFailover: AiFailoverNotice | null = failoverCandidates[0] ?? null;
  const visibleFailover = rawFailover && rawFailover.at !== dismissedFailoverAt ? rawFailover : null;

  function applySwitchedSettings(nextSettings: AiSettings) {
    const nextActiveId = nextSettings.activeProfileId ?? "";
    const nextProf = nextSettings.profiles?.find((p) => p.id === nextActiveId);
    setSelectedProfileId(nextActiveId);
    if (nextProf) setProfileNameDraft(nextProf.name);
    setForm((prev) =>
      prev
        ? {
            ...prev,
            activeProfileId: nextSettings.activeProfileId,
            profiles: nextSettings.profiles,
            baseUrl: nextSettings.baseUrl,
            model: nextSettings.model,
            apiKey: "",
            temperature: nextSettings.temperature,
            maxCompletionTokens: nextSettings.maxCompletionTokens,
            extraBody: nextSettings.extraBody,
            autoFallbackOnError: Boolean(nextSettings.autoFallbackOnError),
            lastFailover: nextSettings.lastFailover,
            hasKey: nextSettings.hasKey,
            keyHint: nextSettings.keyHint,
            ready: nextSettings.ready,
          }
        : { ...nextSettings },
    );
  }

  async function dismissFailover() {
    if (rawFailover) setDismissedFailoverAt(rawFailover.at);
    setLocalFailover(null);
    setLiveStats((prev) => (prev ? { ...prev, lastFailover: null } : prev));
    try {
      await fetch("/api/ai/failover/dismiss", { method: "POST" });
    } catch {
      /* ignore */
    }
  }

  function resetTransientResults() {
    setTest(null);
    setBackfill(null);
    setDedupResult(null);
    setModelError(null);
  }

  function selectProfileForEdit(prof: PublicAiModelProfile, keepError = false) {
    setSelectedProfileId(prof.id);
    setProfileNameDraft(prof.name);
    setForm((prev) =>
      prev
        ? {
            ...prev,
            baseUrl: prof.baseUrl,
            model: prof.model,
            apiKey: "",
            temperature: prof.temperature ?? 0,
            maxCompletionTokens: prof.maxCompletionTokens,
            extraBody: prof.extraBody,
            autoFallbackOnError: Boolean(prof.autoFallbackOnError),
          }
        : prev,
    );
    setTest(null);
    if (!keepError) setModelError(null);
  }

  async function submitInlineRename(profileId: string) {
    const clean = inlineNameDraft.trim();
    if (!clean) {
      setModelError(t("模型显示名称不能为空"));
      return;
    }
    const existing = profiles.find((p) => p.id === profileId);
    if (existing && existing.name === clean) {
      setRenamingProfileId(null);
      return;
    }
    setRenamingSaving(true);
    setModelError(null);
    try {
      const r = await fetch(`/api/ai/models/${encodeURIComponent(profileId)}/name`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const j = (await r.json()) as AiPayload & { profile?: PublicAiModelProfile; error?: string };
      if (!r.ok) {
        const msg = j.error || t("修改模型名称失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      const nextName = j.profile?.name ?? clean;
      if (j.settings) {
        setForm((prev) => (prev ? { ...prev, profiles: j.settings.profiles } : { ...j.settings }));
      }
      if (profileId === effectiveSelectedId) {
        setProfileNameDraft(nextName);
      }
      setRenamingProfileId(null);
      reload();
      onNotify?.(t("已将模型重命名为「{name}」", { name: nextName }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("修改模型名称失败");
      setModelError(msg);
      onNotify?.(msg);
    } finally {
      setRenamingSaving(false);
    }
  }

  async function clearProfileErrorMark(profileId: string) {
    setClearingErrorId(profileId);
    try {
      const r = await fetch(`/api/ai/models/${encodeURIComponent(profileId)}/clear-error`, { method: "POST" });
      const j = (await r.json()) as AiPayload & { error?: string };
      if (r.ok && j.settings) {
        setForm((prev) => (prev ? { ...prev, profiles: j.settings.profiles } : { ...j.settings }));
        reload();
        onNotify?.(t("已清除模型异常标记"));
      }
    } finally {
      setClearingErrorId(null);
    }
  }

  async function refreshLiveProfiles() {
    try {
      const r = await fetch("/api/ai/live");
      if (!r.ok) return;
      const j = (await r.json()) as { profiles?: PublicAiModelProfile[] };
      if (j.profiles) {
        setForm((prev) => (prev ? { ...prev, profiles: j.profiles } : prev));
      }
    } catch {
      /* ignore */
    }
  }

  async function toggleProfileAutoFallback(profileId: string, nextValue: boolean) {
    setTogglingFallbackId(profileId);
    setModelError(null);
    setForm((prev) => {
      if (!prev) return prev;
      const nextProfiles = (prev.profiles ?? s.profiles ?? []).map((p) =>
        p.id === profileId ? { ...p, autoFallbackOnError: nextValue } : p,
      );
      return {
        ...prev,
        profiles: nextProfiles,
        ...(profileId === effectiveSelectedId ? { autoFallbackOnError: nextValue } : {}),
      };
    });
    try {
      const r = await fetch(`/api/ai/models/${encodeURIComponent(profileId)}/auto-fallback`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autoFallbackOnError: nextValue }),
      });
      const j = (await r.json()) as AiPayload & { profile?: PublicAiModelProfile; error?: string };
      if (!r.ok) {
        const msg = j.error || t("更新自动切换配置失败");
        setModelError(msg);
        onNotify?.(msg);
        reload();
        return;
      }
      if (j.settings) {
        setForm((prev) =>
          prev
            ? {
                ...prev,
                profiles: j.settings.profiles,
                ...(profileId === effectiveSelectedId
                  ? { autoFallbackOnError: Boolean(j.profile?.autoFallbackOnError ?? nextValue) }
                  : {}),
              }
            : { ...j.settings },
        );
      }
      reload();
      const targetName = j.profile?.name ?? profiles.find((p) => p.id === profileId)?.name ?? profileId;
      onNotify?.(
        nextValue
          ? t("已为「{name}」开启查询失败自动切换", { name: targetName })
          : t("已为「{name}」关闭查询失败自动切换", { name: targetName }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("更新自动切换配置失败");
      setModelError(msg);
      onNotify?.(msg);
      reload();
    } finally {
      setTogglingFallbackId(null);
    }
  }

  async function switchToProfile(profileId: string) {
    if (!profileId || profileId === (form?.activeProfileId || s.activeProfileId)) return;
    setSwitchingProfileId(profileId);
    resetTransientResults();
    setLocalFailover(null);
    try {
      const r = await fetch("/api/ai/models/switch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profileId }),
      });
      const j = (await r.json()) as AiPayload & { error?: string; code?: string };
      if (!r.ok) {
        const msg = j.error || t("切换模型失败");
        setModelError(msg);
        onNotify?.(msg);
        const target = profiles.find((p) => p.id === profileId);
        if (target) selectProfileForEdit(target, true);
        return;
      }
      if (j.settings) {
        const nextActiveId = j.settings.activeProfileId ?? "";
        const nextProf = j.settings.profiles?.find((p) => p.id === nextActiveId);
        applySwitchedSettings(j.settings);
        onNotify?.(t("已切换至模型：{name}", { name: nextProf?.name ?? j.settings.model }));
      }
      reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("切换模型请求失败");
      setModelError(msg);
      onNotify?.(msg);
    } finally {
      setSwitchingProfileId(null);
    }
  }

  async function saveSelectedProfile(activate: boolean) {
    if (!form) return;
    setSavingProfile(true);
    setModelError(null);
    try {
      const rawKey = (form.apiKey ?? "").startsWith("••••") ? "" : (form.apiKey ?? "").trim();
      const targetId = selectedProfile?.id || effectiveSelectedId || undefined;
      const provider = selectedProfile?.provider || inferAiProvider(form.baseUrl);
      const r = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: targetId,
          name: profileNameDraft.trim() || selectedProfile?.name || form.model.trim(),
          provider,
          baseUrl: form.baseUrl.trim(),
          model: form.model.trim(),
          apiKey: rawKey || undefined,
          temperature: typeof form.temperature === "number" ? form.temperature : 0,
          maxCompletionTokens: form.maxCompletionTokens,
          extraBody: form.extraBody,
          autoFallbackOnError: Boolean(form.autoFallbackOnError),
          docUrl: selectedProfile?.docUrl,
          keyUrl: selectedProfile?.keyUrl,
          isCustom: selectedProfile?.isCustom,
          activate,
          shareKeyWithProvider: provider === "teleai",
        }),
      });
      const j = (await r.json()) as AiPayload & { profile?: PublicAiModelProfile; error?: string };
      if (!r.ok) {
        const msg = j.error || t("保存模型配置失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      setTest(null);
      if (activate) {
        setBackfill(null);
        setDedupResult(null);
      }
      if (j.settings) {
        const syncedId = j.profile?.id ?? j.settings.activeProfileId ?? "";
        const synced = j.settings.profiles?.find((p) => p.id === syncedId);
        setSelectedProfileId(syncedId);
        if (synced) setProfileNameDraft(synced.name);
        setForm((prev) =>
          prev
            ? {
                ...prev,
                activeProfileId: j.settings.activeProfileId,
                profiles: j.settings.profiles,
                baseUrl: synced?.baseUrl ?? j.settings.baseUrl,
                model: synced?.model ?? j.settings.model,
                apiKey: "",
                temperature: synced?.temperature ?? j.settings.temperature,
                maxCompletionTokens: synced?.maxCompletionTokens ?? j.settings.maxCompletionTokens,
                extraBody: synced?.extraBody ?? j.settings.extraBody,
                autoFallbackOnError: Boolean(synced?.autoFallbackOnError ?? j.settings.autoFallbackOnError),
                hasKey: j.settings.hasKey,
                keyHint: j.settings.keyHint,
                ready: j.settings.ready,
              }
            : { ...j.settings },
        );
      }
      reload();
      onNotify?.(
        activate
          ? t("已保存并切换为当前模型：{name}", { name: j.profile?.name ?? form.model })
          : t("模型「{name}」配置已保存", { name: j.profile?.name ?? form.model }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("保存模型配置失败");
      setModelError(msg);
      onNotify?.(msg);
    } finally {
      setSavingProfile(false);
    }
  }

  async function addPresetModel(preset: AiModelPreset) {
    setSavingProfile(true);
    setModelError(null);
    try {
      const r = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: preset.id,
          name: preset.name,
          provider: preset.provider,
          baseUrl: preset.baseUrl,
          model: preset.model,
          temperature: preset.temperature ?? 0,
          maxCompletionTokens: preset.maxCompletionTokens,
          extraBody: preset.extraBody,
          docUrl: preset.docUrl,
          keyUrl: preset.keyUrl,
          isCustom: false,
          activate: false,
        }),
      });
      const j = (await r.json()) as AiPayload & { profile?: PublicAiModelProfile; error?: string };
      if (!r.ok) {
        const msg = j.error || t("添加预设模型失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      if (j.profile) {
        selectProfileForEdit(j.profile);
      }
      setShowAddModel(false);
      reload();
      onNotify?.(t("已添加模型「{name}」，请填写 API Key 后切换使用", { name: preset.name }));
    } finally {
      setSavingProfile(false);
    }
  }

  async function addCustomModel() {
    if (!newModelDraft.baseUrl.trim() || !newModelDraft.model.trim()) {
      setModelError(t("请填写完整的 API 端点与模型名"));
      return;
    }
    let parsedExtraBody: Record<string, unknown> | undefined;
    if (newModelDraft.extraBodyText.trim()) {
      try {
        const obj = JSON.parse(newModelDraft.extraBodyText.trim()) as unknown;
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          setModelError(t("扩展请求参数 extraBody 必须是合法 JSON 对象"));
          return;
        }
        parsedExtraBody = obj as Record<string, unknown>;
      } catch {
        setModelError(t("扩展请求参数 extraBody 不是合法 JSON，请检查括号与引号"));
        return;
      }
    }
    setSavingProfile(true);
    setModelError(null);
    try {
      const tempNum = Number(newModelDraft.temperature);
      const maxTokNum = newModelDraft.maxCompletionTokens.trim() ? Number(newModelDraft.maxCompletionTokens) : undefined;
      const r = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: newModelDraft.name.trim() || newModelDraft.model.trim(),
          baseUrl: newModelDraft.baseUrl.trim(),
          model: newModelDraft.model.trim(),
          apiKey: newModelDraft.apiKey.trim() || undefined,
          temperature: Number.isFinite(tempNum) ? tempNum : 0,
          maxCompletionTokens: maxTokNum && Number.isFinite(maxTokNum) ? maxTokNum : undefined,
          extraBody: parsedExtraBody,
          autoFallbackOnError: newModelDraft.autoFallbackOnError,
          isCustom: true,
          activate: Boolean(newModelDraft.apiKey.trim()),
        }),
      });
      const j = (await r.json()) as AiPayload & { profile?: PublicAiModelProfile; error?: string };
      if (!r.ok) {
        const msg = j.error || t("添加自定义模型失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      if (j.profile) selectProfileForEdit(j.profile);
      setNewModelDraft({
        name: "",
        baseUrl: "",
        model: "",
        apiKey: "",
        temperature: "0",
        maxCompletionTokens: "",
        extraBodyText: "",
        autoFallbackOnError: false,
      });
      setShowAddModel(false);
      reload();
      onNotify?.(
        newModelDraft.apiKey.trim()
          ? t("已添加并切换至自定义模型「{name}」", { name: j.profile?.name ?? newModelDraft.model })
          : t("已添加模型「{name}」", { name: j.profile?.name ?? newModelDraft.model }),
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function refreshLearning() {
    try {
      const r = await fetch("/api/ai/learning?days=14");
      if (r.ok) setLearning((await r.json()) as AiLearningOverview);
    } catch {
      /* ignore */
    }
  }

  async function runDistillNow() {
    setDistilling(true);
    try {
      const r = await fetch("/api/ai/learning/distill", { method: "POST" });
      const j = (await r.json()) as {
        ok?: boolean;
        skipped?: boolean;
        version?: number;
        rules?: string[];
        error?: string;
        overview?: AiLearningOverview;
        failover?: AiFailoverNotice | null;
        settings?: AiSettings;
      };
      if (j.overview) setLearning(j.overview);
      if (j.failover) {
        setLocalFailover(j.failover);
        setDismissedFailoverAt(null);
      }
      if (j.failover?.switched && j.settings) {
        applySwitchedSettings(j.settings);
        reload();
      }
      if (!r.ok || !j.ok) {
        onNotify?.(j.error || t("经验总结失败"));
        return;
      }
      if (j.skipped) {
        onNotify?.(j.error || t("暂无新的纠偏记录需要总结"));
      } else {
        onNotify?.(
          j.failover?.switched
            ? j.failover.message
            : t("已沉淀新偏好铁律 v{v}（共 {n} 条，所有模型即时生效）", { v: j.version ?? 1, n: j.rules?.length ?? 0 }),
        );
      }
    } finally {
      setDistilling(false);
    }
  }

  async function rollbackDigestVersion(version: number) {
    const r = await fetch("/api/ai/learning/digest/rollback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version }),
    });
    const j = (await r.json()) as { ok?: boolean; error?: string; overview?: AiLearningOverview };
    if (j.overview) setLearning(j.overview);
    onNotify?.(j.ok ? t("已回退至偏好铁律 v{v}", { v: version }) : (j.error || t("回退失败")));
  }

  async function deleteMemoryRow(id: number) {
    const r = await fetch(`/api/ai/learning/memory/${id}`, { method: "DELETE" });
    const j = (await r.json()) as { ok?: boolean; overview?: AiLearningOverview };
    if (j.overview) setLearning(j.overview);
    if (j.ok) onNotify?.(t("已从 AI 记忆中移除该条纠偏"));
  }

  async function clearSelectedProfileKey() {
    if (!selectedProfile || !form) return;
    setSavingProfile(true);
    setModelError(null);
    try {
      const r = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: selectedProfile.id,
          name: profileNameDraft.trim() || selectedProfile.name,
          provider: selectedProfile.provider,
          baseUrl: form.baseUrl.trim() || selectedProfile.baseUrl,
          model: form.model.trim() || selectedProfile.model,
          clearApiKey: true,
          activate: false,
        }),
      });
      const j = (await r.json()) as AiPayload & { error?: string };
      if (!r.ok) {
        const msg = j.error || t("清除密钥失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      setForm((prev) => (prev ? { ...prev, apiKey: "" } : prev));
      setTest(null);
      reload();
      onNotify?.(t("已清除「{name}」的 API Key", { name: selectedProfile.name }));
    } finally {
      setSavingProfile(false);
    }
  }

  async function removeProfile(prof: PublicAiModelProfile) {
    setDeletingProfileId(prof.id);
    setModelError(null);
    try {
      const r = await fetch(`/api/ai/models/${encodeURIComponent(prof.id)}`, { method: "DELETE" });
      const j = (await r.json()) as AiPayload & { error?: string };
      if (!r.ok) {
        const msg = j.error || t("删除模型失败");
        setModelError(msg);
        onNotify?.(msg);
        return;
      }
      setConfirmDeleteId(null);
      if (effectiveSelectedId === prof.id && j.settings) {
        const fallback = j.settings.profiles?.find((p) => p.id === j.settings.activeProfileId) ?? j.settings.profiles?.[0];
        if (fallback) selectProfileForEdit(fallback);
      }
      reload();
      onNotify?.(t("已删除模型「{name}」（若为内置预设可随时在「+ 添加模型」中重新添加）", { name: prof.name }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("删除模型请求失败");
      setModelError(msg);
      onNotify?.(msg);
    } finally {
      setDeletingProfileId(null);
    }
  }

  async function save(patch: Partial<AiSettings>, toastText = t("AI 配置已保存")) {
    setSaving(true);
    try {
      const r = await fetch("/api/ai", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.ok) {
        const j = (await r.json()) as AiPayload;
        const saved = j.settings as unknown as Record<string, unknown>;
        setForm((prev) => {
          if (!prev) return { ...j.settings };
          const next: Record<string, unknown> = { ...prev };
          // 只回写本次 patch 提交的字段，其余未保存草稿（端点/模型/Key/提示词）保持用户输入。
          // 之前整块 setForm({ ...j.settings }) 会把草稿冲成服务端旧值——点任意一个自动保存开关就丢 Key。
          for (const key of Object.keys(patch)) {
            if (key in saved) next[key] = saved[key];
          }
          // 本次提交的明文 Key 已经落库：清空输入框，让 keyHint 占位提示接手
          if (typeof patch.apiKey === "string" && patch.apiKey.trim() && !patch.apiKey.startsWith("••••")) {
            next.apiKey = "";
          }
          return next as unknown as AiSettings;
        });
        reload();
        onNotify?.(toastText);
      } else {
        onNotify?.(t("保存失败"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    setModelError(null);
    try {
      const draft: Record<string, unknown> = {
        profileId: effectiveSelectedId || undefined,
        baseUrl: form?.baseUrl ?? "",
        model: form?.model ?? "",
        apiKey: (form?.apiKey ?? "").startsWith("••••") ? "" : (form?.apiKey ?? ""),
        temperature: form?.temperature,
        maxCompletionTokens: form?.maxCompletionTokens,
        extraBody: form?.extraBody,
        autoFallbackOnError: Boolean(form?.autoFallbackOnError),
        timeoutSec: form?.timeoutSec,
        extraPrompt: form?.extraPrompt,
        systemPrompt: form?.systemPrompt,
        learnFromFeedback: form?.learnFromFeedback,
        feedbackLimit: form?.feedbackLimit,
      };
      const r = await fetch("/api/ai/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const j = (await r.json().catch(() => null)) as TestResult | { error?: string } | null;
      if (!j || !("ok" in j)) {
        const errMsg = (j && "error" in j && j.error) || t("测试请求失败（HTTP {code}）", { code: r.status });
        setTest({ ok: false, ms: 0, model: form?.model ?? "", results: [], error: errMsg });
        onNotify?.(errMsg);
        return;
      }
      setTest(j);
      if (j.failover) {
        setLocalFailover(j.failover);
        setDismissedFailoverAt(null);
      } else if (j.ok) {
        setLocalFailover((prev) => (prev && !prev.switched ? null : prev));
      }
      if (j.switched && j.settings) {
        applySwitchedSettings(j.settings);
        reload();
      } else {
        void refreshLiveProfiles();
      }
      onNotify?.(
        j.ok
          ? j.failover?.switched
            ? j.failover.message
            : t("连通正常：{model}（{ms} ms）", { model: j.model, ms: j.ms })
          : j.error || t("连通测试失败：{err}", { err: j.model }),
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : t("连通测试请求异常");
      setTest({ ok: false, ms: 0, model: form?.model ?? "", results: [], error: errMsg });
      onNotify?.(errMsg);
    } finally {
      setTesting(false);
    }
  }

  async function runBackfill() {
    setBackfilling(true);
    setBackfill(null);
    try {
      const r = await fetch("/api/ai/backfill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: backfillLimit, mode: backfillMode }),
      });
      const j = (await r.json()) as NonNullable<typeof backfill>;
      setBackfill(j);
      if (j.failover) {
        setLocalFailover(j.failover);
        setDismissedFailoverAt(null);
        if (j.failover.switched) {
          onNotify?.(j.failover.message);
        } else if (j.error) {
          onNotify?.(j.error);
        }
      } else if (j.error) {
        onNotify?.(j.error);
      }
      if (j.switched && j.settings) {
        applySwitchedSettings(j.settings);
      }
      reload();
    } finally {
      setBackfilling(false);
    }
  }

  async function runReclassify() {
    setReclassifying(true);
    try {
      const r = await fetch("/api/ai/reclassify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "other" }),
      });
      const j = (await r.json()) as { scanned: number; updated: number; movedFromOther: number };
      reload();
      onNotify?.(t("已扫描 {n} 条「其它」，成功归类 {m} 条（零 Token）", { n: j.scanned, m: j.movedFromOther }));
    } finally {
      setReclassifying(false);
    }
  }

  async function runDedup() {
    setDeduping(true);
    setDedupResult(null);
    try {
      const r = await fetch("/api/ai/dedup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 80 }),
      });
      const j = (await r.json()) as { scanned: number; merged: number; clusters: number; skippedReason?: string };
      setDedupResult(j);
      reload();
      onNotify?.(
        j.skippedReason
          ? j.skippedReason
          : t("已比对 {n} 条，合并 {m} 条重复（当前共 {c} 个聚类）", { n: j.scanned, m: j.merged, c: j.clusters }),
      );
    } finally {
      setDeduping(false);
    }
  }

  const toggleSourceId = (id: string) => {
    const next = form.sourceIds.includes(id)
      ? form.sourceIds.filter((x) => x !== id)
      : [...form.sourceIds, id];
    setForm({ ...form, sourceIds: next });
    void save({ sourceIds: next });
  };

  const canTest = Boolean(form.baseUrl.trim() && form.model.trim());

  const failoverBannerNode = visibleFailover ? (
    <div
      role="status"
      className={
        "flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-[12px] " +
        (visibleFailover.switched
          ? "border-brand-border bg-brand-subtle/60 text-ink-900"
          : "border-alert-border bg-alert-subtle text-alert")
      }
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
          {visibleFailover.switched ? (
            <RefreshCw size={13} className="shrink-0 text-accent" />
          ) : (
            <AlertTriangle size={13} className="shrink-0 text-alert" />
          )}
          <span>
            {visibleFailover.switched
              ? t("查询失败已自动切换模型")
              : visibleFailover.autoFallbackEnabled
                ? t("查询失败 · 无可用切换模型（已保留当前模型）")
                : t("当前模型查询失败（未开启自动切换）")}
          </span>
          {visibleFailover.at && (
            <span className="font-mono text-[11px] font-normal text-ink-500">
              · {timeAgo(visibleFailover.at)}
            </span>
          )}
        </div>
        <div className={visibleFailover.switched ? "text-ink-700" : "text-alert"}>
          {visibleFailover.message}
        </div>
        {visibleFailover.switched && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-600">
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-alert">
              {t("原模型：{name}", { name: visibleFailover.fromProfileName })}
            </span>
            <span>→</span>
            <span className="rounded bg-deal-subtle px-1.5 py-0.5 font-mono font-medium text-deal">
              {t("当前生效：{name} ({model})", {
                name: visibleFailover.toProfileName ?? visibleFailover.toModel ?? "",
                model: visibleFailover.toModel ?? "",
              })}
            </span>
          </div>
        )}
        {visibleFailover.failedCandidates && visibleFailover.failedCandidates.length > 0 && (
          <div className="text-[11px] text-ink-500">
            {t("已跳过异常候选：")}
            {visibleFailover.failedCandidates.map((c) => `${c.profileName}（${c.error}）`).join("；")}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => void dismissFailover()}
        className="shrink-0 text-[11px] underline opacity-80 hover:opacity-100"
      >
        {t("关闭")}
      </button>
    </div>
  ) : null;

  const testResultNode = testing ? (
    <div className="flex items-center gap-2 rounded-lg border border-brand-border bg-brand-subtle/40 px-3 py-2 text-[12px] text-accent">
      <Loader2 size={13} className="animate-spin shrink-0" />
      <span>{t("正在向 {model} 发送 4 条标准样本进行连通测试…", { model: form.model || selectedProfile?.model || "AI" })}</span>
    </div>
  ) : test ? (
    <div
      className={
        "rounded-lg border p-3 text-[12px] " +
        (test.ok ? "border-deal-border bg-deal-subtle" : "border-alert-border bg-alert-subtle")
      }
    >
      <div className="mb-2 flex items-center justify-between gap-2 font-medium">
        <div className="flex flex-wrap items-center gap-2">
          {test.ok ? <CircleCheck size={13} className="text-deal" /> : <CircleX size={13} className="text-alert" />}
          <span>
            {test.ok ? (test.failover?.switched ? t("已自动切换并连通") : t("连通正常")) : t("调用失败")} · {test.model} · {test.ms} ms
          </span>
          {test.error && <span className="font-normal text-alert">{test.error}</span>}
        </div>
        <button
          type="button"
          onClick={() => setTest(null)}
          className="shrink-0 text-[11px] font-normal text-ink-500 hover:text-ink-900"
        >
          {t("收起")}
        </button>
      </div>
      {test.failover?.switched && (
        <div className="mb-2 rounded-md border border-brand-border bg-surface/85 px-2.5 py-1.5 text-[11.5px] text-ink-800">
          {test.failover.message}
        </div>
      )}
      {test.results.map((r) => (
        <div key={r.title} className="flex flex-wrap items-center gap-2 py-1 text-[12px]">
          <span className={"shrink-0 " + (r.keep ? "text-deal" : "text-alert")}>
            {r.keep ? <Check size={12} /> : <CircleX size={12} />}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{r.title}</span>
          {r.kind && r.kind !== "noise" && (
            <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium text-accent">
              {t(KIND_LABEL[r.kind] ?? r.kind)}
            </span>
          )}
          <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-600">
            {t(categoryLabel(r.category))}
          </span>
          {r.obtain && (
            <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-600">
              {t(OBTAIN_LABEL[r.obtain] ?? r.obtain)}
            </span>
          )}
          {typeof r.quality === "number" && (
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-accent">
              ★{r.quality}
            </span>
          )}
          <span className="shrink-0 text-ink-500">{r.reason}</span>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      {/* 1. 状态与测试/补审工具 */}
      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-subtle text-accent">
            <Bot size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink-900">{t("AI 语义审核引擎")}</h2>
              {s.ready ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-deal-subtle px-1.5 py-0.5 text-[11px] font-medium text-deal">
                  <CircleCheck size={11} /> {t("运行中")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-code-subtle px-1.5 py-0.5 text-[11px] font-medium text-code">
                  <AlertTriangle size={11} /> {t("未启用")}
                </span>
              )}
              {st.queue && (
                <span className="rounded-md bg-ink-100 px-2 py-0.5 font-mono text-[11px] whitespace-nowrap text-ink-600">
                  {t("异步队列：")}{st.queue.queued}{t(" 待审")}{st.queue.running ? t("（运行中）") : ""}{t(" · 已处理 ")}{st.queue.processed}
                  {st.queue.dropped > 0 ? t(" · 丢弃 {n}", { n: st.queue.dropped }) : ""}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[12px] text-ink-500">
              {activeProfile ? `${activeProfile.name} · ` : ""}
              {activeProfile?.baseUrl || s.baseUrl
                ? (activeProfile?.model || s.model) + " @ " + (activeProfile?.baseUrl || s.baseUrl).replace(/^https?:\/\//, "")
                : t("还没有配置端点")}
              {(activeProfile?.hasKey ?? s.hasKey) ? " · Key " + (activeProfile?.keyHint || s.keyHint) : t(" · 未设置 Key")}
              {activeProfile?.autoFallbackOnError ? t(" · 已开失败自动切换") : ""}
              {t(" · 推送前等待/极速抢码时机请到「推送规则」设置")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {profiles.length > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface-hover px-2 py-1 text-[12px]">
                <span className="text-[11px] font-medium text-ink-500">{t("当前模型")}</span>
                <select
                  value={form.activeProfileId || s.activeProfileId || ""}
                  disabled={Boolean(switchingProfileId)}
                  onChange={(e) => void switchToProfile(e.target.value)}
                  aria-label={t("切换当前 AI 模型")}
                  className="max-w-[200px] rounded bg-transparent pr-1 font-medium text-ink-900 outline-none"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.autoFallbackOnError ? " ⇄" : ""}
                      {p.health ? " [异常]" : ""}
                      {p.hasKey ? "" : "（未配 Key）"}
                    </option>
                  ))}
                </select>
                {switchingProfileId && <Loader2 size={12} className="animate-spin text-accent" />}
              </div>
            )}
            <button
              type="button"
              onClick={runTest}
              disabled={testing || !canTest}
              title={t("直接用下方选中模型的端点、参数与提示词草稿发起测试")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
            >
              {testing ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />}
              {t("测试当前草稿")}
            </button>
          </div>
        </div>

        {/* 补审 / 重审工具条 */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-2.5">
          <div className="text-[12px] text-ink-700">
            <span className="font-medium text-ink-900">{t("历史库补审 / 重审：")}</span>
            {t("改完补充规则或提示词后，可立即拿历史条目复审验证")}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={backfillMode}
              onChange={(e) => setBackfillMode(e.target.value as BackfillMode)}
              className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-800 outline-none focus:border-brand"
            >
              <option value="pending">{t("仅审未审条目 (pending)")}</option>
              <option value="recent">{t("重审近期已入库 (校准分类/评分)")}</option>
              <option value="rejected">{t("复核已被 AI 拦截 (防误杀)")}</option>
            </select>
            <select
              value={backfillLimit}
              onChange={(e) => setBackfillLimit(Number(e.target.value))}
              className="rounded-lg border border-ink-200 bg-surface px-2 py-1 font-mono text-[12px] text-ink-800 outline-none focus:border-brand"
            >
              <option value={50}>{t("50 条")}</option>
              <option value={200}>{t("200 条")}</option>
              <option value={500}>{t("500 条")}</option>
            </select>
            <button
              type="button"
              onClick={runBackfill}
              disabled={backfilling || !s.ready}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
            >
              {backfilling ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              {t("立即执行")}
            </button>

            <button
              type="button"
              onClick={runReclassify}
              disabled={reclassifying}
              title={t("补判未审条目、修硬矛盾（价格/撤销/交易），不改动 AI 已判的语义结论")}
              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
            >
              {reclassifying ? <Loader2 size={12} className="animate-spin" /> : null}
              {t("重整分类 (0 Token)")}
            </button>
          </div>
        </div>

        {failoverBannerNode}
        {testResultNode}

        {backfill && (
          <div className="space-y-1.5 rounded-lg border border-ink-200 bg-surface p-3 text-[12px] text-ink-700">
            <div>
              {t("执行完成（")}{backfill.mode ?? "pending"}{t("）：扫描 ")}{backfill.scanned}{t(" 条，判定 ")}{backfill.reviewed}{t(" 条（通过")}{" "}
              {backfill.reviewed - backfill.rejected}{t(" / 拦掉 ")}{backfill.rejected}{t("）")}
              {backfill.skippedBlocked ? (
                <span className="text-ink-500">
                  {" "}
                  {t("· 已跳过 ")}{backfill.skippedBlocked}{t(" 条命中全局屏蔽词（省额度）")}
                </span>
              ) : null}
              {backfill.reviewed === 0 && (backfill.skippedBlocked ?? 0) > 0 && !backfill.error ? (
                <span className="ml-1 text-ink-500">{t("— 当前没有未被屏蔽的待审条目")}</span>
              ) : null}
              {backfill.error && <span className="text-alert"> · {backfill.error}</span>}
            </div>
            {backfill.failover?.switched && (
              <div className="rounded-md border border-brand-border bg-brand-subtle/50 px-2.5 py-1.5 text-[11.5px] text-ink-800">
                {backfill.failover.message}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. 实时审核台与执行流水 */}
      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isLiveActive ? (
              <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                <span className="ai-pulse-ring absolute inline-flex h-full w-full rounded-full bg-accent-solid" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-accent-solid" />
              </span>
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-deal" />
            )}
            <h3 className="text-[14px] font-semibold text-ink-900">
              {isLiveActive ? t("AI 实时审核进行中") : t("AI 执行监控")}
            </h3>
            <span className="text-[12px] text-ink-500">
              {isLiveActive
                ? t("每完成一批请求自动刷新结论与进度")
                : st.telemetry?.history?.length
                  ? t("最近记录 {n} 轮执行", { n: st.telemetry.history.length })
                  : t("等待下次采集或手动补审触发")}
            </span>
          </div>
          {(st.telemetry?.history?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2 py-1 text-[12px] text-ink-600 hover:bg-ink-100"
            >
              {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              {showHistory ? t("收起全部流水") : t("最近执行流水 ({n})", { n: st.telemetry?.history?.length ?? 0 })}
            </button>
          )}
        </div>

        {activeJobs.length > 0 && (
          <div className="space-y-3">
            {activeJobs.map((job) => {
              const pct = job.total > 0 ? Math.min(100, Math.round(((job.done + job.failed) / job.total) * 100)) : 0;
              const elapsed = Math.max(0, nowTick - new Date(job.startedAt).getTime());
              const meta = STAGE_META[job.stage];
              return (
                <div
                  key={job.id}
                  className="ai-enter space-y-2.5 rounded-lg border border-brand-border bg-brand-subtle/40 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={"rounded border px-1.5 py-0.5 text-[11px] font-medium " + meta.cls}>
                        {meta.label}
                      </span>
                      <span className="text-[13px] font-medium text-ink-950">
                        {job.sourceId ? `${sourceName(job.sourceId)} · ${job.label.replace(job.sourceId + " · ", "")}` : job.label}
                      </span>
                      <span className="font-mono text-[11px] text-ink-500">{job.model}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-ink-600">
                      <span>
                        {t("第 ")}{Math.min(job.completedBatches + 1, job.totalBatches)}/{job.totalBatches}{t(" 批")}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={11} /> {fmtDuration(elapsed)}
                      </span>
                    </div>
                  </div>

                  {/* 柔和流光进度条 */}
                  <div className="relative h-2 overflow-hidden rounded-full bg-knob/80 ring-1 ring-brand-border/60">
                    <div
                      className="relative h-full overflow-hidden rounded-full bg-accent-solid transition-[width] duration-300 ease-out"
                      style={{ width: Math.max(6, pct) + "%" }}
                    >
                      <span className="ai-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/45 to-transparent" />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                      <span className="text-ink-900">
                        {t("进度 ")}{job.done}/{job.total}{t("（")}{pct}%{t("）")}
                      </span>
                      <span className="text-deal">{t("通过 ")}{job.kept}</span>
                      <span className="text-alert">{t("拦截 ")}{job.rejected}</span>
                      {job.failed > 0 && <span className="text-code">{t("失败 ")}{job.failed}</span>}
                    </div>
                  </div>

                  {job.recentEvents.length > 0 && (
                    <div className="space-y-1 border-t border-brand-border/50 pt-2">
                      <div className="text-[11px] font-medium text-ink-500">{t("刚落库的判定")}</div>
                      {job.recentEvents.slice(0, 4).map((ev, idx) => (
                        <div
                          key={ev.title + idx}
                          className="ai-enter flex items-center gap-2 rounded bg-knob/85 px-2.5 py-1 text-[12px]"
                        >
                          <span className={"shrink-0 " + (ev.keep ? "text-deal" : "text-alert")}>
                            {ev.keep ? <Check size={12} /> : <CircleX size={12} />}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{ev.title}</span>
                          {typeof ev.quality === "number" && (
                            <span className="shrink-0 rounded bg-brand-subtle px-1 py-0.5 font-mono text-[11px] text-accent">
                              ★{ev.quality}
                            </span>
                          )}
                          <span className="max-w-[220px] shrink-0 truncate text-[11px] text-ink-500">{ev.reason}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {(st.telemetry?.history?.length ?? 0) > 0 && (
          <div className="space-y-1.5">
            {(st.telemetry?.history ?? []).slice(0, showHistory ? 25 : 4).map((run) => {
              const meta = STAGE_META[run.stage];
              const passRatio = run.reviewed > 0 ? Math.round((run.kept / run.reviewed) * 100) : 0;
              return (
                <div
                  key={run.id}
                  className="flex flex-wrap items-center gap-2.5 rounded-lg border border-ink-200 bg-surface-hover px-3 py-2 text-[12px]"
                >
                  <span className={"shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium " + meta.cls}>
                    {meta.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-800">
                    {run.sourceId ? sourceName(run.sourceId) : run.label}
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-ink-200" title={t("留存 {n} / 拦截 {m}", { n: run.kept, m: run.rejected })}>
                      <div className="h-full bg-deal" style={{ width: passRatio + "%" }} />
                    </div>
                    <span className="font-mono text-[12px] tabular-nums text-ink-700">
                      {run.reviewed}{t(" 条（")}<span className="text-deal">{run.kept}</span>/<span className="text-ink-500">{run.rejected}</span>{t("）")}
                    </span>
                  </div>
                  {run.skippedBlocked ? (
                    <span className="font-mono text-[11px] text-ink-400">{t("屏蔽跳过 ")}{run.skippedBlocked}</span>
                  ) : null}
                  {run.error ? (
                    <span className="max-w-[180px] truncate rounded bg-alert-subtle px-1.5 py-0.5 text-[11px] text-alert">
                      {run.error}
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] tabular-nums text-ink-500">
                      {fmtDuration(run.durationMs)}
                      {run.ttfbAvgMs !== null ? t(" · 首字 {n}ms", { n: run.ttfbAvgMs }) : ""}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-ink-400">{timeAgo(run.finishedAt)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 判定分布 */}
      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity size={14} className="text-ink-500" />
            <h3 className="text-[14px] font-semibold text-ink-900">{t("判定分布")}</h3>
            <span className="text-[12px] text-ink-500">{t("共 {n} 条待/已审活跃条目", { n: total })}</span>
          </div>
          {(st.blockedSkipped ?? 0) > 0 && (
            <span className="text-[12px] text-ink-500">
              {t("另有 ")}<span className="font-mono text-ink-700">{st.blockedSkipped}</span>{t(" 条命中全局屏蔽词，已免送 AI 省额度")}
            </span>
          )}
        </div>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-ink-100">
          <div className="h-full bg-deal transition-[width] duration-500" style={{ width: keptPct + "%" }} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-deal">{st.kept}</div>
            <div className="text-[12px] text-ink-500">{t("判定有效")}</div>
          </div>
          <div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-700">{st.rejected}</div>
            <div className="text-[12px] text-ink-500">{t("判定噪音")}</div>
          </div>
          <div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-900">{st.pending}</div>
            <div className="text-[12px] text-ink-500">{t("真正待送审")}</div>
          </div>
          <div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-400">{st.blockedSkipped ?? 0}</div>
            <div className="text-[12px] text-ink-500">{t("屏蔽词跳过（省额度）")}</div>
          </div>
        </div>
        {st.byCategory.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {st.byCategory.map((c) => (
              <span key={c.category} className="rounded-md bg-ink-100 px-2 py-0.5 text-[12px] text-ink-700">
                {t(categoryLabel(c.category))} <span className="font-mono">{c.n}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 3. 第一道规则初筛与送审范围控制 */}
      <div className="panel space-y-4 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Filter size={15} className="text-accent" />
            <h3 className="text-[14px] font-semibold text-ink-900">{t("规则初筛与送审范围（省额度 · 提速度）")}</h3>
          </div>
          <span className="text-[12px] text-ink-500">{t("采集入库后，先过规则初筛再决定是否送入 AI")}</span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <SwitchRow
            label={t("启用入口噪音预拦截（规则初筛）")}
            hint={t("自动跳过求助/问价/游戏更新补丁等明显非福利帖，不送 AI 也不主动直推")}
            value={form.preFilterEnabled}
            onChange={(v) => {
              setForm({ ...form, preFilterEnabled: v });
              void save({ preFilterEnabled: v }, v ? t("已开启规则初筛") : t("已关闭规则初筛（全量直通 AI）"));
            }}
          />
          <SwitchRow
            label={t("纯白嫖专源免送 AI 直通")}
            hint={t("Epic/Steam/GamerPower/CheapShark/ITAD/SharewareOnSale 等纯白嫖源直接判真福利省额度")}
            value={form.skipFreebieSources}
            onChange={(v) => {
              setForm({ ...form, skipFreebieSources: v });
              void save({ skipFreebieSources: v }, v ? t("纯白嫖专源已设为免审直通") : t("纯白嫖专源已恢复送 AI"));
            }}
          />
        </div>

        <div className="rounded-lg border border-ink-200 bg-surface-hover p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-ink-900">{t("AI 语义去重（自动）")}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-ink-500">
{t("开启后全自动运行：入库审核通过时比对一次，Telegram 推送前再比对一次。同一活动/事件即使各家措辞完全不同，也只保留 1 条、只推 1 次。")}
                {st?.dedup ? t(" 已合并 {n} 条、{c} 个聚类。", { n: st.dedup.mergedItems, c: st.dedup.clusterCount }) : ""}
                {st?.dedup?.degraded && st.dedup.degraded.count > 0
                  ? t(" ⚠ 已降级 {n} 次（最近：{reason}），期间仅规则去重生效。", { n: st.dedup.degraded.count, reason: st.dedup.degraded.lastReason ?? t("未知") })
                  : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <label className="flex items-center gap-1 text-[12px] text-ink-600">
                {t("对比窗口")}
                <input
                  type="number"
                  min={6}
                  max={168}
                  value={form.aiDedupWindowHours}
                  onChange={(e) => setForm({ ...form, aiDedupWindowHours: Number(e.target.value) })}
                  onBlur={() => void save({ aiDedupWindowHours: form.aiDedupWindowHours })}
                  className="w-14 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-center font-mono text-[12px]"
                />
                {t("小时")}
              </label>
              <button
                type="button"
                role="switch"
                aria-checked={form.aiDedupEnabled}
                aria-label={t("AI 语义去重（自动）")}
                onClick={() => {
                  const next = !form.aiDedupEnabled;
                  setForm({ ...form, aiDedupEnabled: next });
                  void save({ aiDedupEnabled: next }, next ? t("已开启 AI 语义去重") : t("已关闭 AI 语义去重"));
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:border-ink-300"
              >
                <span className={"relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors " + (form.aiDedupEnabled ? "bg-solid" : "bg-ink-300")}>
                  <span className={"inline-block h-3 w-3 transform rounded-full bg-knob shadow-sm transition-transform " + (form.aiDedupEnabled ? "translate-x-3.5" : "translate-x-0.5")} />
                </span>
                <span className={form.aiDedupEnabled ? "text-deal" : "text-ink-500"}>{form.aiDedupEnabled ? t("已开启") : t("已关闭")}</span>
              </button>
              <button
                type="button"
                onClick={() => void runDedup()}
                disabled={deduping || !s.ready}
                title={t("对近 N 小时已入库条目跑一次语义聚类，历史重复也会被折叠")}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
              >
                {deduping ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                {t("立即聚类去重")}
              </button>
            </div>
          </div>
          {dedupResult && (
            <div className="mt-1 text-[12px] text-ink-600">
              {dedupResult.skippedReason
                ? dedupResult.skippedReason
                : t("已比对 {n} 条，合并 {m} 条重复，当前共 {c} 个聚类。", { n: dedupResult.scanned, m: dedupResult.merged, c: dedupResult.clusters })}
            </div>
          )}
        </div>

<div className="rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-600">
          {t("自定义拦截词已与「")}<span className="font-medium text-ink-900">{t("订阅与屏蔽")}</span>{t("」合并为统一规则：命中全局屏蔽词或正则的条目，同样会在入库送 AI 前直接跳过、节省审核额度。")}
        </div>

        <div className="rounded-lg border border-ink-200 bg-surface-hover p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-900">{t("送审数据源范围")}</span>
            <div className="flex items-center gap-1.5">
              {[
                { key: "all" as AiSourceMode, label: t("全部启用源") },
                { key: "exclude" as AiSourceMode, label: t("排除指定源") },
                { key: "only" as AiSourceMode, label: t("仅审指定源") },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => {
                    setForm({ ...form, sourceMode: m.key });
                    void save({ sourceMode: m.key });
                  }}
                  className={
                    "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors " +
                    (form.sourceMode === m.key
                      ? "border-brand-border bg-brand-subtle text-accent"
                      : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          {form.sourceMode !== "all" && (
            <div className="mt-2 flex max-h-[150px] flex-wrap gap-1.5 overflow-auto rounded-lg border border-ink-200 bg-surface p-2">
              {enabledSources.map((src) => {
                const active = form.sourceIds.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => toggleSourceId(src.id)}
                    className={
                      "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[12px] transition-colors " +
                      (active
                        ? "border-brand-border bg-brand-subtle font-medium text-accent"
                        : "border-ink-200 bg-surface-hover text-ink-700 hover:bg-ink-100")
                    }
                  >
                    {active && <Check size={11} />}
                    {src.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3.5 轻量持久化自我学习与人工干预下降趋势 */}
      {learning && (
        <div className="panel space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <TrendingDown size={15} className="text-deal" />
                <h3 className="text-[14px] font-semibold text-ink-900">{t("AI 自我学习与人工干预趋势（跨模型通用 · 零延迟）")}</h3>
              </div>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {t("以 AI 自动审核为主，仅在条目详情点「顺手纠偏」或处理极少数待复核时沉淀记忆；累计满 {n} 条纠偏后后台自动压缩偏好铁律，不拖慢审核速度。", { n: learning.summary.autoDistillThreshold })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={distilling || !s.ready || learning.summary.memoryCount === 0}
                onClick={() => void runDistillNow()}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-brand-border bg-brand-subtle px-2.5 py-1 text-[12px] font-medium text-accent hover:opacity-90 disabled:opacity-50"
              >
                {distilling ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                {distilling ? t("总结中…") : t("立即总结新经验")}
              </button>
              <button
                type="button"
                onClick={() => void refreshLearning()}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-700 hover:bg-ink-100"
              >
                <RefreshCw size={12} />
                {t("刷新")}
              </button>
            </div>
          </div>

          {/* 4 项北极星指标 */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
              <div className="text-[11px] text-ink-500">{t("近 7 天人工干预率")}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-[20px] font-semibold text-ink-950">
                  {learning.summary.current7dInterventionRate}%
                </span>
                {learning.summary.interventionDeltaPct !== 0 && (
                  <span
                    className={
                      "rounded px-1.5 py-0.5 font-mono text-[11px] font-medium " +
                      (learning.summary.interventionDeltaPct < 0
                        ? "bg-deal-subtle text-deal"
                        : "bg-code-subtle text-code")
                    }
                  >
                    {learning.summary.interventionDeltaPct < 0 ? "↓" : "↑"}
                    {Math.abs(learning.summary.interventionDeltaPct)}%
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                {t("前 7 天")} {learning.summary.prev7dInterventionRate}% · {t("越低越省心")}
              </div>
            </div>

            <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
              <div className="text-[11px] text-ink-500">{t("AI 一次通过率（14天）")}</div>
              <div className="mt-1 font-mono text-[20px] font-semibold text-deal">
                {learning.summary.aiFirstPassRate}%
              </div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                {t("共审 {t} 条 · 人工推翻 {o} 条", { t: learning.summary.totalReviewed14d, o: learning.summary.totalOverrides14d })}
              </div>
            </div>

            <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
              <div className="text-[11px] text-ink-500">{t("当前待复核边界条目")}</div>
              <div className="mt-1 font-mono text-[20px] font-semibold text-ink-950">
                {learning.summary.pendingReviewCount}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                {t("随准确率提升自动收敛趋近 0")}
              </div>
            </div>

            <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
              <div className="text-[11px] text-ink-500">{t("持久化纠偏记忆本")}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-[20px] font-semibold text-ink-950">{learning.summary.memoryCount}</span>
                <span className="text-[11px] text-ink-500">
                  {t("待压缩 {u}/{m}", { u: learning.summary.undigestedCount, m: learning.summary.autoDistillThreshold })}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ink-200">
                <div
                  className="h-full rounded-full bg-brand transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((learning.summary.undigestedCount / Math.max(learning.summary.autoDistillThreshold, 1)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          </div>

          {/* 14 天每日人工干预率迷你趋势条 */}
          <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] text-ink-500">
              <span className="font-medium text-ink-800">{t("近 14 天人工干预率趋势（悬停看每日详情）")}</span>
              <span>{t("柱高 = 当日干预率（越矮越好）")}</span>
            </div>
            <div className="flex h-14 items-end gap-1">
              {learning.dailyTrend.map((d) => {
                const maxRate = Math.max(10, ...learning.dailyTrend.map((x) => x.interventionRate));
                const h = d.totalReviewed === 0 && d.humanInterventions === 0
                  ? 4
                  : Math.max(8, Math.round((d.interventionRate / maxRate) * 100));
                return (
                  <div
                    key={d.day}
                    title={`${d.day} · 审核 ${d.totalReviewed} 条 · 人工干预 ${d.humanInterventions} 次 (${d.interventionRate}%) · 一次通过 ${d.firstPassRate}%${d.avgBatchMs ? ` · 批均 ${d.avgBatchMs}ms` : ""}`}
                    className="group flex flex-1 flex-col items-center gap-1"
                  >
                    <div
                      className={
                        "w-full rounded-t transition-all " +
                        (d.humanInterventions === 0
                          ? "bg-deal/40 group-hover:bg-deal"
                          : d.interventionRate <= 5
                            ? "bg-brand/60 group-hover:bg-brand"
                            : "bg-code/70 group-hover:bg-code")
                      }
                      style={{ height: `${h}%` }}
                    />
                    <span className="hidden font-mono text-[9px] text-ink-400 sm:inline">{d.day.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 多模型横向表现对比表 */}
          {learning.byModel.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-ink-200 bg-surface">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-ink-200 bg-surface-hover text-[11px] text-ink-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t("审核模型")}</th>
                    <th className="px-3 py-2 font-medium">{t("14天审核数")}</th>
                    <th className="px-3 py-2 font-medium">{t("一次通过率")}</th>
                    <th className="px-3 py-2 font-medium">{t("人工推翻（误杀/误放）")}</th>
                    <th className="px-3 py-2 font-medium">{t("单批均耗时")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {learning.byModel.map((m) => (
                    <tr key={m.model}>
                      <td className="px-3 py-2 font-mono font-medium text-ink-900">{m.model}</td>
                      <td className="px-3 py-2 font-mono text-ink-700">{m.totalReviewed}</td>
                      <td className="px-3 py-2 font-mono font-medium text-deal">{m.firstPassRate}%</td>
                      <td className="px-3 py-2 font-mono text-ink-700">
                        {m.humanOverrides} <span className="text-ink-400">({m.overrideFalseReject}/{m.overrideFalseKeep})</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-ink-600">{m.avgBatchMs ? fmtDuration(m.avgBatchMs) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 已沉淀的个人偏好铁律（定长 ≤250 字，自动注入任意模型） */}
          <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-ink-900">
                <span>{t("已沉淀的个人偏好铁律（自动同步给所有模型）")}</span>
                {learning.activeDigest && (
                  <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-[10px] text-accent">
                    v{learning.activeDigest.version} · {learning.activeDigest.sourceModel}
                  </span>
                )}
              </div>
              {learning.digestHistory.length > 1 && (
                <div className="flex items-center gap-1.5 text-[11px] text-ink-500">
                  <History size={12} />
                  <select
                    aria-label={t("回退偏好铁律版本")}
                    value={learning.activeDigest?.version ?? ""}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (v) void rollbackDigestVersion(v);
                    }}
                    className="rounded border border-ink-200 bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-700 outline-none"
                  >
                    {learning.digestHistory.map((h) => (
                      <option key={h.version} value={h.version}>
                        v{h.version} ({h.createdAt.slice(5, 16).replace("T", " ")})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {learning.activeDigest && learning.activeDigest.rules.length > 0 ? (
              <ul className="space-y-1 text-[12px] text-ink-700">
                {learning.activeDigest.rules.map((rule, idx) => (
                  <li key={idx} className="leading-relaxed">
                    <span className="mr-1.5 font-mono text-ink-400">{idx + 1}.</span>
                    {rule}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-ink-500">
                {t("尚未提炼压缩铁律。当你在条目详情中点过几次「顺手纠偏」后，系统会在后台自动总结成精炼铁律，所有模型即刻生效。")}
              </p>
            )}
          </div>

          {/* 持久化纠偏记忆本（可展开删除） */}
          <div>
            <button
              type="button"
              onClick={() => setShowMemories((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-700 hover:text-accent"
            >
              {showMemories ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              {t("查看持久化人工纠偏记忆本（共 {n} 条）", { n: learning.summary.memoryCount })}
            </button>
            {showMemories && (
              <div className="mt-2 max-h-[260px] space-y-1.5 overflow-auto rounded-lg border border-ink-200 bg-surface p-2.5">
                {learning.memories.length === 0 ? (
                  <div className="py-3 text-center text-[12px] text-ink-400">{t("暂无人工纠偏记录")}</div>
                ) : (
                  learning.memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-2 rounded-md border border-ink-100 bg-surface-hover/60 px-2.5 py-2 text-[12px]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={
                              "rounded px-1.5 py-0.5 text-[10px] font-medium " +
                              (m.feedbackType === "override_keep"
                                ? "bg-deal-subtle text-deal"
                                : m.feedbackType === "override_reject"
                                  ? "bg-alert-subtle text-alert"
                                  : "bg-ink-100 text-ink-600")
                            }
                          >
                            {m.feedbackType === "override_keep"
                              ? t("误杀→保留")
                              : m.feedbackType === "override_reject"
                                ? t("误放→拦截")
                                : m.feedbackType === "confirm_ok"
                                  ? t("人工确认")
                                  : t("分类改判")}
                          </span>
                          <span className="truncate font-medium text-ink-900">{m.title}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                          <span className="font-mono">{m.sourceId}</span>
                          {m.aiModel && <span className="font-mono">· {m.aiModel}</span>}
                          {m.reason && <span>· {m.reason}</span>}
                          <span>· {m.digested ? t("已压缩进铁律") : t("实时召回中")}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deleteMemoryRow(m.id)}
                        title={t("删除此条记忆")}
                        className="shrink-0 rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. 模型连接、性能并发与提示词自定义 */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-ink-900">{t("AI 模型切换与独立配置")}</h3>
            <p className="mt-0.5 text-[11px] text-ink-500">
              {t("各模型独立保存端点、API Key 与生成参数；切换时自动重置冷却状态与旧测试结果，中国电信 TeleAI 星辰同平台模型共享 Key。")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setShowAddModel((v) => !v);
                setModelError(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-subtle px-2.5 py-1 text-[12px] font-medium text-accent transition-colors hover:opacity-90"
            >
              <Plus size={13} />
              {showAddModel ? t("收起添加") : t("添加模型")}
            </button>
            <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => {
                  setForm({ ...form, enabled: e.target.checked });
                  void save({ enabled: e.target.checked }, e.target.checked ? t("已启用 AI 语义审核") : t("已关闭 AI 语义审核"));
                }}
                className="h-3.5 w-3.5 accent-brand"
              />
              {t("启用 AI 语义审核")}
            </label>
          </div>
        </div>

        {/* 模型切换/保存错误提示与自动切换状态 */}
        {failoverBannerNode}
        {modelError && (
          <div className="flex items-start justify-between gap-2 rounded-lg border border-alert-border bg-alert-subtle px-3 py-2 text-[12px] text-alert">
            <div className="flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>{modelError}</span>
            </div>
            <button
              type="button"
              onClick={() => setModelError(null)}
              className="shrink-0 text-[11px] underline hover:opacity-80"
            >
              {t("关闭")}
            </button>
          </div>
        )}

        {/* 当前模型自动切换就绪状态提示 */}
        {activeProfile && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-surface-hover px-3 py-2 text-[11.5px] text-ink-600">
            <div className="flex flex-wrap items-center gap-1.5">
              <RefreshCw size={12} className={activeProfile.autoFallbackOnError ? "text-accent" : "text-ink-400"} />
              {activeProfile.autoFallbackOnError ? (
                eligibleFallbackProfiles.length > 0 ? (
                  <span>
                    {t("当前模型「{name}」已开启查询失败自动切换 · 可用备用模型 {n} 个：", {
                      name: activeProfile.name,
                      n: eligibleFallbackProfiles.length,
                    })}
                    <strong className="font-medium text-ink-900">
                      {eligibleFallbackProfiles.map((p) => p.name).join("、")}
                    </strong>
                  </span>
                ) : (
                  <span className="text-code">
                    {t("当前模型「{name}」已开启查询失败自动切换，但暂无其他已配 Key 且开启该选项的备用模型（失败时将保留当前模型并报错）", {
                      name: activeProfile.name,
                    })}
                  </span>
                )
              ) : (
                <span>
                  {t("当前模型「{name}」未开启查询失败自动切换（查询失败时仅在当前模型报错，不会自动切换）", {
                    name: activeProfile.name,
                  })}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={togglingFallbackId === activeProfile.id}
              onClick={() => void toggleProfileAutoFallback(activeProfile.id, !activeProfile.autoFallbackOnError)}
              className="shrink-0 rounded-md border border-ink-200 bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-700 hover:border-brand hover:text-accent disabled:opacity-50"
            >
              {activeProfile.autoFallbackOnError ? t("关闭当前自动切换") : t("开启当前自动切换")}
            </button>
          </div>
        )}

        {/* 多模型卡片切换列表 */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {profiles.map((prof) => {
            const isActive = prof.id === (form.activeProfileId || s.activeProfileId);
            const isSelected = prof.id === effectiveSelectedId;
            const isSwitching = switchingProfileId === prof.id;
            const isTogglingFallback = togglingFallbackId === prof.id;
            const providerLabel = AI_PROVIDER_LABELS[prof.provider] ?? prof.provider;
            return (
              <div
                key={prof.id}
                onClick={() => selectProfileForEdit(prof)}
                className={
                  "group relative flex cursor-pointer flex-col justify-between rounded-xl border p-3 transition-all " +
                  (isActive && prof.health
                    ? "border-alert bg-alert-subtle/30 shadow-xs"
                    : isActive
                      ? "border-brand bg-brand-subtle/50 shadow-xs"
                      : prof.health
                        ? isSelected
                          ? "border-alert bg-alert-subtle/30"
                          : "border-alert-border bg-alert-subtle/20 hover:border-alert"
                        : isSelected
                          ? "border-ink-400 bg-surface-hover"
                          : "border-ink-200 bg-surface hover:border-ink-300 hover:bg-surface-hover/60")
                }
              >
                <div>
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      {renamingProfileId === prof.id ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            autoFocus
                            maxLength={60}
                            value={inlineNameDraft}
                            disabled={renamingSaving}
                            onChange={(e) => setInlineNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void submitInlineRename(prof.id);
                              } else if (e.key === "Escape") {
                                setRenamingProfileId(null);
                              }
                            }}
                            aria-label={t("模型显示名称")}
                            className="min-w-0 flex-1 rounded border border-brand bg-surface px-1.5 py-0.5 text-[12px] font-semibold text-ink-900 outline-none"
                          />
                          <button
                            type="button"
                            disabled={renamingSaving}
                            onClick={() => void submitInlineRename(prof.id)}
                            title={t("保存名称")}
                            className="shrink-0 rounded bg-solid p-1 text-on-solid hover:bg-solid-hover disabled:opacity-50"
                          >
                            {renamingSaving ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                          </button>
                          <button
                            type="button"
                            disabled={renamingSaving}
                            onClick={() => setRenamingProfileId(null)}
                            title={t("取消")}
                            className="shrink-0 rounded border border-ink-200 bg-surface p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <div className="truncate text-[13px] font-semibold text-ink-900">{prof.name}</div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                              setRenamingProfileId(prof.id);
                              setInlineNameDraft(prof.name);
                            }}
                            title={t("修改模型名称")}
                            aria-label={t("修改模型名称")}
                            className="shrink-0 rounded p-0.5 text-ink-400 opacity-75 transition-colors hover:bg-ink-100 hover:text-accent group-hover:opacity-100"
                          >
                            <Pencil size={11} />
                          </button>
                        </div>
                      )}
                      <div className="mt-0.5 truncate font-mono text-[11px] text-ink-500">{prof.model}</div>
                    </div>
                    {isActive ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-brand px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        <Check size={10} />
                        {t("当前使用")}
                      </span>
                    ) : profiles.length > 1 ? (
                      confirmDeleteId === prof.id ? (
                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={deletingProfileId === prof.id}
                            onClick={() => void removeProfile(prof)}
                            className="inline-flex items-center gap-0.5 rounded bg-alert px-1.5 py-0.5 text-[10px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                          >
                            {deletingProfileId === prof.id && <Loader2 size={9} className="animate-spin" />}
                            {t("确认删除")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-[10px] text-ink-600 hover:bg-ink-100"
                          >
                            {t("取消")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(prof.id);
                          }}
                          title={t("删除此模型配置")}
                          className="rounded p-1 text-ink-400 transition-colors hover:bg-alert-subtle hover:text-alert"
                        >
                          <Trash2 size={13} />
                        </button>
                      )
                    ) : null}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">{providerLabel}</span>
                    {prof.hasKey ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-deal-subtle px-1.5 py-0.5 font-mono text-deal">
                        <KeyRound size={10} />
                        {prof.keyHint}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded bg-code-subtle px-1.5 py-0.5 text-code">
                        {t("未配 Key")}
                      </span>
                    )}
                    {prof.autoFallbackOnError && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">
                        <RefreshCw size={9} />
                        {t("失败自动切换")}
                      </span>
                    )}
                    {prof.health && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded bg-alert-subtle px-1.5 py-0.5 font-medium text-alert"
                        title={prof.health.error}
                      >
                        <AlertTriangle size={10} />
                        {prof.health.label}
                      </span>
                    )}
                  </div>

                  {prof.health && (
                    <div
                      className="mt-2 rounded-lg border border-alert-border/70 bg-alert-subtle/60 px-2 py-1.5 text-[11px] text-alert"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-1.5 font-medium">
                        <span className="truncate">
                          {prof.health.switchedAway ? t("异常并已自动切走") : t("最近查询异常")}
                          {prof.health.failCount > 1 ? t("（连续 {n} 次）", { n: prof.health.failCount }) : ""}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="font-mono text-[10px] font-normal opacity-80">{timeAgo(prof.health.at)}</span>
                          <button
                            type="button"
                            disabled={clearingErrorId === prof.id}
                            onClick={() => void clearProfileErrorMark(prof.id)}
                            className="rounded px-1 py-0.5 text-[10px] font-medium underline hover:bg-alert-subtle disabled:opacity-50"
                          >
                            {t("清除")}
                          </button>
                        </div>
                      </div>
                      <div className="mt-0.5 line-clamp-2 leading-snug opacity-90" title={prof.health.error}>
                        {prof.health.error}
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(prof.autoFallbackOnError)}
                      disabled={isTogglingFallback}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleProfileAutoFallback(prof.id, !prof.autoFallbackOnError);
                      }}
                      title={t("启用后，该模型查询失败时将自动切换，且可作为其他模型的备用切换目标")}
                      className={
                        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors disabled:opacity-50 " +
                        (prof.autoFallbackOnError
                          ? "border-brand-border bg-brand-subtle text-accent"
                          : "border-ink-200 bg-surface text-ink-500 hover:border-ink-300 hover:text-ink-800")
                      }
                    >
                      {isTogglingFallback ? <Loader2 size={9} className="animate-spin" /> : <RefreshCw size={9} />}
                      {prof.autoFallbackOnError ? t("自动切换：开") : t("自动切换：关")}
                    </button>
                    {prof.docUrl && (
                      <a
                        href={prof.docUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-0.5 text-ink-500 hover:text-accent"
                      >
                        {t("文档")}
                        <ExternalLink size={10} />
                      </a>
                    )}
                    {prof.keyUrl && (
                      <a
                        href={prof.keyUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-0.5 text-ink-500 hover:text-accent"
                      >
                        {t("获取 Key")}
                        <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                  {!isActive && (
                    <button
                      type="button"
                      disabled={isSwitching}
                      onClick={(e) => {
                        e.stopPropagation();
                        void switchToProfile(prof.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-800 hover:border-brand hover:text-accent disabled:opacity-50"
                    >
                      {isSwitching && <Loader2 size={10} className="animate-spin" />}
                      {t("切换使用")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 扩展：添加预设或自定义模型 */}
        {showAddModel && (
          <div className="space-y-3 rounded-xl border border-brand-border bg-brand-subtle/30 p-3.5">
            {availablePresets.length > 0 && (
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-800">{t("一键添加内置厂商预设")}</div>
                <div className="flex flex-wrap gap-1.5">
                  {availablePresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={savingProfile}
                      onClick={() => void addPresetModel(preset)}
                      title={preset.description}
                      className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-800 hover:border-brand hover:text-accent"
                    >
                      <Plus size={12} />
                      <span>{preset.name}</span>
                      <span className="text-[11px] text-ink-400">({preset.providerLabel})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-ink-200/70 pt-3">
              <div className="mb-2 text-[12px] font-medium text-ink-800">{t("或新增自定义 OpenAI 兼容模型")}</div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  value={newModelDraft.name}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, name: e.target.value })}
                  placeholder={t("显示名称（如：硅基流动 Qwen3）")}
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <input
                  value={newModelDraft.baseUrl}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, baseUrl: e.target.value })}
                  placeholder="API 端点（如 https://api.xxx.com/v1）"
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <input
                  value={newModelDraft.model}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, model: e.target.value })}
                  placeholder={t("模型 ID（区分大小写）")}
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <input
                  type="password"
                  value={newModelDraft.apiKey}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, apiKey: e.target.value })}
                  placeholder={t("API Key（可选，填写后自动激活）")}
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={2}
                  value={newModelDraft.temperature}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, temperature: e.target.value })}
                  placeholder="temperature (0~2)"
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <input
                  type="number"
                  min={128}
                  max={32768}
                  value={newModelDraft.maxCompletionTokens}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, maxCompletionTokens: e.target.value })}
                  placeholder="max_completion_tokens (可选)"
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  value={newModelDraft.extraBodyText}
                  onChange={(e) => setNewModelDraft({ ...newModelDraft, extraBodyText: e.target.value })}
                  placeholder={t('可选扩展 JSON 参数，如 {"chat_template_kwargs":{"enable_thinking":false}}')}
                  className="min-w-[260px] flex-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-800 outline-none focus:border-brand"
                />
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-700">
                  <input
                    type="checkbox"
                    checked={newModelDraft.autoFallbackOnError}
                    onChange={(e) => setNewModelDraft({ ...newModelDraft, autoFallbackOnError: e.target.checked })}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  <span>{t("查询失败自动切换")}</span>
                </label>
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => void addCustomModel()}
                  className="inline-flex items-center gap-1 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
                >
                  {savingProfile ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                  {t("确认添加")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 当前选中模型的独立配置编辑器 */}
        <div className="space-y-3 rounded-xl border border-ink-200 bg-surface-hover/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-ink-900">
              <SlidersHorizontal size={13} className="text-accent" />
              <span>
                {t("正在编辑模型：")}
                {selectedProfile?.name ?? form.model}
              </span>
              {selectedProfile?.id === (form.activeProfileId || s.activeProfileId) ? (
                <span className="rounded bg-deal-subtle px-1.5 py-0.5 text-[10px] font-medium text-deal">{t("当前生效")}</span>
              ) : (
                <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-normal text-ink-600">{t("备选配置")}</span>
              )}
              {selectedProfile?.health && (
                <span
                  className="inline-flex items-center gap-1 rounded bg-alert-subtle px-1.5 py-0.5 text-[10px] font-medium text-alert"
                  title={selectedProfile.health.error}
                >
                  <AlertTriangle size={10} />
                  {selectedProfile.health.label}
                </span>
              )}
            </div>
            {selectedProfile?.provider === "teleai" && (
              <span className="text-[11px] text-ink-500">
                {t("TeleAI 星辰：模型名区分大小写，保存 Key 后自动共享给其余星辰模型")}
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("显示名称")}</span>
              <input
                maxLength={60}
                value={profileNameDraft}
                onChange={(e) => setProfileNameDraft(e.target.value)}
                placeholder={selectedProfile?.model || t("输入模型显示名称（如：魔搭 DeepSeek）")}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("API 端点（OpenAI 兼容）")}</span>
              <input
                value={form.baseUrl}
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                placeholder="https://api-maas.teleai.com.cn/v1"
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("模型名（Model ID）")}</span>
              <input
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                placeholder="Xing4.1-Preview"
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">
                API Key{" "}
                {selectedProfile?.hasKey && (
                  <span className="font-normal text-ink-500">
                    {t("（当前 ")}
                    {selectedProfile.keyHint}
                    {t("）")}
                  </span>
                )}
              </span>
              <input
                type="password"
                value={(form.apiKey ?? "").startsWith("••••") ? "" : (form.apiKey ?? "")}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                placeholder={selectedProfile?.hasKey ? t("已配置，留空保持不变") : t("输入该模型的 Bearer API Key")}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("采样温度 temperature (0~2)")}</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={form.temperature ?? 0}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("最大输出 max_completion_tokens")}</span>
              <input
                type="number"
                min={128}
                max={32768}
                step={128}
                value={form.maxCompletionTokens ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    maxCompletionTokens: e.target.value.trim() ? Number(e.target.value) : undefined,
                  })
                }
                placeholder={t("留空使用服务端默认（TeleAI 推荐 2048）")}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
          </div>

          <SwitchRow
            label={t("查询失败自动切换")}
            hint={t("启用后，当前模型查询返回错误时自动切换至其他已配置可用且同样开启该选项的模型继续处理；无可用模型时保留当前模型并提示错误。未启用时查询失败不会切换模型。")}
            value={Boolean(form.autoFallbackOnError)}
            onChange={(v) => {
              setForm({ ...form, autoFallbackOnError: v });
              if (selectedProfile) {
                void toggleProfileAutoFallback(selectedProfile.id, v);
              }
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-200/70 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => void saveSelectedProfile(true)}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
              >
                {savingProfile ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                {selectedProfile?.id === s.activeProfileId ? t("保存当前模型") : t("保存并切换使用")}
              </button>
              {selectedProfile?.id !== s.activeProfileId && (
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => void saveSelectedProfile(false)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
                >
                  <Save size={12} />
                  {t("仅保存")}
                </button>
              )}
              <button
                type="button"
                onClick={runTest}
                disabled={testing || !canTest}
                title={t("测试当前编辑中的模型端点与 Key 是否连通")}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
              >
                {testing ? <Loader2 size={12} className="animate-spin" /> : <FlaskConical size={12} />}
                {t("连通测试")}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedProfile?.hasKey && selectedProfile.id !== s.activeProfileId && (
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => void clearSelectedProfileKey()}
                  title={t("清除该模型已保存的 API Key")}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-50"
                >
                  <KeyRound size={12} />
                  {t("清除 Key")}
                </button>
              )}
              {selectedProfile && selectedProfile.id !== s.activeProfileId && profiles.length > 1 && (
                confirmDeleteId === selectedProfile.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deletingProfileId === selectedProfile.id}
                      onClick={() => void removeProfile(selectedProfile)}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-alert px-2.5 py-1.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {deletingProfileId === selectedProfile.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      {t("确认删除")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-600 hover:bg-ink-100"
                    >
                      {t("取消")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedProfile.id)}
                    title={t("删除当前选中的模型配置")}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-alert-border bg-surface px-2.5 py-1.5 text-[12px] font-medium text-alert hover:bg-alert-subtle"
                  >
                    <Trash2 size={12} />
                    {t("删除模型")}
                  </button>
                )
              )}
            </div>
          </div>

          {/* 就地展示连通测试进行中状态与测试结果，无需回滚到页面顶部 */}
          {testResultNode}
        </div>

        {/* 性能参数 */}
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block rounded-lg border border-ink-200 bg-surface-hover p-3">
            <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("单次调用上限 (20~500)")}</span>
            <input
              type="number"
              min={20}
              max={500}
              step={10}
              value={form.maxItems}
              onChange={(e) => setForm({ ...form, maxItems: Number(e.target.value) })}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <label className="block rounded-lg border border-ink-200 bg-surface-hover p-3">
            <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("每批条数 (2~20)")}</span>
            <input
              type="number"
              min={2}
              max={20}
              value={form.batchSize}
              onChange={(e) => setForm({ ...form, batchSize: Number(e.target.value) })}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <label className="block rounded-lg border border-ink-200 bg-surface-hover p-3">
            <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("并发批数 (1~8)")}</span>
            <input
              type="number"
              min={1}
              max={8}
              value={form.concurrency}
              onChange={(e) => setForm({ ...form, concurrency: Number(e.target.value) })}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <label className="block rounded-lg border border-ink-200 bg-surface-hover p-3">
            <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("单批超时秒数 (5~60)")}</span>
            <input
              type="number"
              min={5}
              max={60}
              value={form.timeoutSec}
              onChange={(e) => setForm({ ...form, timeoutSec: Number(e.target.value) })}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
        </div>

        <div className="rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-2 text-[12px] leading-relaxed text-ink-600">
          {t("当前分波节奏：每次 HTTP 请求打包 ")}<span className="font-mono font-medium text-ink-900">{form.batchSize}</span>{t(" 条 ×")}{" "}
          <span className="font-mono font-medium text-ink-900">{form.concurrency}</span>{t(" 并发 = 每波")}{" "}
          <span className="font-mono font-medium text-ink-900">{form.batchSize * form.concurrency}</span>{t(" 条 · 采集后先同步审核前")}{" "}
          <span className="font-mono font-medium text-ink-900">{s.syncPrePushLimit ?? 20}</span>{t(" 条再推（可在「推送规则」调整），超出部分进异步队列每波最多")}{" "}
          <span className="font-mono font-medium text-ink-900">{Math.min(Math.max(form.batchSize * form.concurrency, 12), 48)}</span>{t(" 条 · 上方「单次调用上限」仅限制直接批调用，「历史补审 50/200/500」则由右侧下拉单独控制。")}
        </div>

        {/* 偏好自适应 */}
        <div className="rounded-lg border border-ink-200 bg-surface-hover p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[12px] font-medium text-ink-900">{t("从收藏与关闭自动学习偏好")}</div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                {t("自动提取最近收藏（正样本 ")}{data.feedback?.positive ?? 0}{t(" 条）与手动关闭（负样本 ")}{data.feedback?.negative ?? 0}{t(" 条）作为审核参考")}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1 text-[12px] text-ink-600">
                {t("各取最近")}
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={form.feedbackLimit}
                  onChange={(e) => setForm({ ...form, feedbackLimit: Number(e.target.value) })}
                  className="w-12 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-center font-mono text-[12px]"
                />
                {t("条")}
              </label>
              <button
                type="button"
                onClick={() => setShowSamples((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-700 hover:bg-ink-100"
              >
                {showSamples ? <ChevronUp size={12} /> : <ChevronDown size={12} />}{t(" 查看样本")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !form.learnFromFeedback;
                  setForm({ ...form, learnFromFeedback: next });
                  void save({ learnFromFeedback: next }, next ? t("已开启偏好自适应") : t("已关闭偏好自适应"));
                }}
                className={
                  "rounded-lg border px-3 py-1 text-[12px] font-medium transition-colors " +
                  (form.learnFromFeedback
                    ? "border-deal-border bg-deal-subtle text-deal"
                    : "border-ink-200 bg-ink-100 text-ink-600")
                }
              >
                {form.learnFromFeedback ? t("自动学习中") : t("已关闭")}
              </button>
            </div>
          </div>

          {showSamples && (
            <div className="mt-3 grid gap-2.5 border-t border-ink-200 pt-2.5 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-medium text-deal">{t("注入的正样本（最近收藏）")}</div>
                <ul className="space-y-1 text-[12px] text-ink-700">
                  {(data.feedback?.positiveSamples ?? []).map((sample, idx) => (
                    <li key={idx} className="truncate">
                      · {sample}
                    </li>
                  ))}
                  {!(data.feedback?.positiveSamples?.length) && <li className="text-ink-400">{t("暂无收藏样本")}</li>}
                </ul>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-alert">{t("注入的负样本（最近关闭）")}</div>
                <ul className="space-y-1 text-[12px] text-ink-700">
                  {(data.feedback?.negativeSamples ?? []).map((sample, idx) => (
                    <li key={idx} className="truncate">
                      · {sample}
                    </li>
                  ))}
                  {!(data.feedback?.negativeSamples?.length) && <li className="text-ink-400">{t("暂无关闭样本")}</li>}
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* 补充审核规则（推荐） */}
        <label className="block">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-800">
              {t("补充审核规则（推荐 · 自动追加在系统默认口径后，不破坏 JSON 格式）")}
            </span>
            <span className="text-[11px] text-ink-500">{t("可随时追加偏好，如「需要绑信用卡的判 false」「AI 模型免费额度一律留」")}</span>
          </div>
          <textarea
            value={form.extraPrompt}
            onChange={(e) => setForm({ ...form, extraPrompt: e.target.value })}
            rows={3}
            placeholder={t("例如：1. 需要企业认证/营业执照的活动判 keep=false；2. 开源免费 AI 接口/白嫖算力券优先给 quality=5...")}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[12px] leading-relaxed text-ink-800 outline-none focus:border-brand"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const isEditingActive = !selectedProfile || selectedProfile.id === s.activeProfileId;
              void save({
                enabled: form.enabled,
                ...(isEditingActive
                  ? {
                      baseUrl: form.baseUrl,
                      model: form.model,
                      apiKey: (form.apiKey ?? "").startsWith("••••") ? "" : (form.apiKey ?? ""),
                      temperature: form.temperature,
                      maxCompletionTokens: form.maxCompletionTokens,
                      extraBody: form.extraBody,
                      autoFallbackOnError: Boolean(form.autoFallbackOnError),
                    }
                  : {}),
                maxItems: form.maxItems,
                batchSize: form.batchSize,
                concurrency: form.concurrency,
                timeoutSec: form.timeoutSec,
                feedbackLimit: form.feedbackLimit,
                extraPrompt: form.extraPrompt,
                systemPrompt: form.systemPrompt,
              });
            }}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            {t("保存并发与审核口径")}
          </button>
          <button
            type="button"
            onClick={() => setShowPrompt((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            <Zap size={13} />
            {showPrompt ? t("收起完整主提示词") : t("高级：自定义完整主提示词")}
          </button>
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            <RefreshCw size={13} />{t(" 刷新")}
          </button>
        </div>

        {showPrompt && (
          <div className="border-t border-ink-100 pt-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[12px] font-medium text-ink-700">
                {t("完整系统主提示词")}
                {s.promptIsDefault ? (
                  <span className="ml-1 font-normal text-ink-500">{t("（当前使用内置默认，留空可随时吃满版本更新）")}</span>
                ) : (
                  <span className="ml-1 font-normal text-accent">{t("（已完全自定义覆盖）")}</span>
                )}
              </span>
              {!s.promptIsDefault && (
                <button
                  type="button"
                  onClick={() => {
                    setForm({ ...form, systemPrompt: "" });
                    void save({ systemPrompt: "" }, t("已恢复内置主提示词"));
                  }}
                  className="text-[12px] font-medium text-accent hover:underline"
                >
                  {t("恢复默认主提示词")}
                </button>
              )}
            </div>
            <textarea
              value={form.systemPrompt || (s.promptIsDefault ? s.defaultPrompt : "")}
              onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })}
              rows={11}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink-800 outline-none focus:border-brand"
            />
          </div>
        )}
      </div>

      {/* 5. 最近判定样本 */}
      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-ink-900">{t("最近判定样本")}</h3>
            <span className="text-[12px] text-ink-500">{t("按实际 AI 判定时间倒序，展示最近 {n} 条", { n: st.recent.length })}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md border border-ink-200 bg-surface p-0.5 text-[12px]">
              {[
                { key: "all" as const, label: t("全部 {n}", { n: st.recent.length }) },
                { key: "kept" as const, label: t("通过 {n}", { n: st.recent.filter((r) => r.keep).length }) },
                { key: "rejected" as const, label: t("拦截 {n}", { n: st.recent.filter((r) => r.keep === false).length }) },
              ].map((tabItem) => (
                <button
                  key={tabItem.key}
                  type="button"
                  onClick={() => setSampleFilter(tabItem.key)}
                  className={
                    "rounded px-2 py-0.5 font-medium transition-colors " +
                    (sampleFilter === tabItem.key ? "bg-canvas-subtle font-semibold text-ink-950 shadow-[inset_0_0_0_1px_var(--color-brand-border)]" : "text-ink-500 hover:text-ink-950")
                  }
                >
                  {tabItem.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-ink-400" />
              <input
                value={sampleQuery}
                onChange={(e) => setSampleQuery(e.target.value)}
                placeholder={t("搜标题 / 理由 / 来源")}
                className="w-40 rounded-md border border-ink-200 bg-surface py-1 pr-2 pl-6 text-[12px] text-ink-800 outline-none focus:border-brand"
              />
            </div>
          </div>
        </div>

        <div className="divide-y divide-ink-100">
          {recentFiltered.map((r) => (
            <div key={r.id} className="py-2.5 first:pt-1 last:pb-1">
              <div className="flex items-start gap-2">
                <span className={"mt-0.5 shrink-0 " + (r.keep ? "text-deal" : "text-alert")}>
                  {r.keep ? <Check size={13} /> : <CircleX size={13} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    {onOpenItem ? (
                      <button
                        type="button"
                        onClick={() => onOpenItem(r.id)}
                        className="group inline-flex min-w-0 flex-1 items-center gap-1 text-left text-[13px] font-medium text-ink-900 hover:text-accent hover:underline"
                      >
                        <span className="truncate">{r.title}</span>
                        <ExternalLink size={11} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                      </button>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-900">{r.title}</span>
                    )}
                    <span className="shrink-0 font-mono text-[11px] text-ink-400">
                      {r.reviewedAt ? timeAgo(r.reviewedAt) : ""}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {r.sourceId && (
                      <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">{sourceName(r.sourceId)}</span>
                    )}
                    {r.kind && r.kind !== "noise" && (
                      <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">
                        {t(KIND_LABEL[r.kind] ?? r.kind)}
                      </span>
                    )}
                    {r.category && (
                      <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">
                        {t(categoryLabel(r.category))}
                      </span>
                    )}
                    {r.obtain && r.obtain !== "free" && (
                      <span className="rounded bg-code-subtle px-1.5 py-0.5 text-code">
                        {t(OBTAIN_LABEL[r.obtain] ?? r.obtain)}
                      </span>
                    )}
                    {typeof r.quality === "number" && (
                      <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-accent">★{r.quality}</span>
                    )}
                    <span className="font-mono text-ink-400">{Math.round(r.score)}{t(" 分")}</span>
                    {r.reason && (
                      <span className={"ml-0.5 " + (r.keep ? "text-ink-600" : "text-alert/90")}>
                        · {r.reason}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
          {!recentFiltered.length && (
            <div className="py-6 text-center text-[12px] text-ink-500">
              {st.recent.length ? t("没有匹配的样本") : t("还没有判定记录")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
