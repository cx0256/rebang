import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Edit3,
  FlaskConical,
  GripVertical,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";

export type RebangCategoryKey = "social" | "tech" | "finance" | "news" | "entertainment";
export type RebangTabKey = string;
export type RebangCustomCategory = "custom" | RebangCategoryKey;

export interface RebangCustomTab {
  id: string;
  name: string;
  platforms: string[];
  createdAt: string;
  updatedAt: string;
}

export interface RebangSubBoardParams {
  fid?: string;
  stid?: string;
  sort?: "hot" | "latest";
  hidePinned?: boolean;
}

export interface RebangSubBoard {
  id: string;
  providerId: "nga";
  name: string;
  subtitle: string;
  params: RebangSubBoardParams;
  color: string;
  showInAll: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RebangProviderPreset {
  key: string;
  name: string;
  subtitle: string;
  params: RebangSubBoardParams;
  requiresCookie?: boolean;
}

export interface NgaDirectoryForum {
  id: string;
  name: string;
  subtitle: string;
  category: string;
  group: string;
  params: RebangSubBoardParams;
  recommended?: boolean;
  requiresCookie?: boolean;
}

interface NgaDirectoryPayload {
  forums: NgaDirectoryForum[];
  categories: { name: string; count: number }[];
  fromLive?: boolean;
}

let cachedNgaDirectory: NgaDirectoryPayload | null = null;

export interface RebangProviderMeta {
  id: "nga";
  name: string;
  color: string;
  link: string;
  cookieSite: "nga";
  description: string;
  presets: RebangProviderPreset[];
}

export interface RebangCustomSource {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  enabled: boolean;
  apiUrl: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  format: "json" | "rss";
  itemsPath: string;
  titleField: string;
  urlField: string;
  descField?: string;
  hotField?: string;
  authorField?: string;
  coverField?: string;
  timeField?: string;
  urlPrefix?: string;
  createdAt: string;
  updatedAt: string;
}

export type RebangViewMode = "compact" | "grid2" | "grid3";

export interface RebangUserConfig {
  tabOrder: RebangTabKey[];
  tabViewModes?: Record<string, RebangViewMode>;
  favoritePlatforms: string[];
  allPlatformOrder: string[];
  customTabs: RebangCustomTab[];
  subBoards: RebangSubBoard[];
  customSources: RebangCustomSource[];
}

export interface RebangCatalogPlatform {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  defaultEnabled: boolean;
  isCustom?: boolean;
  isSubBoard?: boolean;
  parentId?: string;
  showInAll?: boolean;
  enabled?: boolean;
  cachedCount: number;
  updatedAt: string | null;
}

interface CustomSourceDraft {
  id?: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  enabled: boolean;
  apiUrl: string;
  method: "GET" | "POST";
  headersText: string;
  body: string;
  format: "json" | "rss";
  itemsPath: string;
  titleField: string;
  urlField: string;
  descField: string;
  hotField: string;
  authorField: string;
  coverField: string;
  timeField: string;
  urlPrefix: string;
}

interface TestResult {
  ok: boolean;
  count: number;
  sample: { id: string; title: string; url: string; hot?: string | number; desc?: string }[];
  detectedKeys: string[];
  durationMs: number;
  error?: string;
}

const COLOR_SWATCHES = [
  "#6366f1",
  "#2563eb",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#334155",
];

const CATEGORY_LABELS: Record<RebangCustomCategory, string> = {
  custom: "自定义源",
  social: "综合社交",
  tech: "科技开发",
  finance: "财经商业",
  news: "新闻深度",
  entertainment: "影音消费",
};

function makeEmptyDraft(): CustomSourceDraft {
  return {
    name: "",
    subtitle: "自定义接口",
    category: "custom",
    color: "#6366f1",
    link: "",
    enabled: true,
    apiUrl: "",
    method: "GET",
    headersText: "",
    body: "",
    format: "json",
    itemsPath: "",
    titleField: "title,name,word",
    urlField: "url,mobileUrl,link",
    descField: "desc,description,summary",
    hotField: "hot,hotValue,score",
    authorField: "author,source",
    coverField: "pic,cover,image",
    timeField: "timestamp,pubDate,time",
    urlPrefix: "",
  };
}

function sourceToDraft(s: RebangCustomSource): CustomSourceDraft {
  const headersLines = Object.entries(s.headers || {}).map(([k, v]) => `${k}: ${v}`);
  return {
    id: s.id,
    name: s.name,
    subtitle: s.subtitle,
    category: s.category,
    color: s.color,
    link: s.link,
    enabled: s.enabled,
    apiUrl: s.apiUrl,
    method: s.method,
    headersText: headersLines.join("\n"),
    body: s.body ?? "",
    format: s.format,
    itemsPath: s.itemsPath,
    titleField: s.titleField,
    urlField: s.urlField,
    descField: s.descField ?? "",
    hotField: s.hotField ?? "",
    authorField: s.authorField ?? "",
    coverField: s.coverField ?? "",
    timeField: s.timeField ?? "",
    urlPrefix: s.urlPrefix ?? "",
  };
}

function parseHeadersText(text: string): Record<string, string> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k.trim()) out[k.trim()] = String(v ?? "").trim();
    }
    return out;
  }
  const out: Record<string, string> = {};
  for (const line of trimmed.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

export function RebangMineManager({
  open,
  initialSection = "platforms",
  initialTabId = "mine",
  ngaOnly = false,
  canManageCustomSources = false,
  catalog,
  providers,
  config,
  onClose,
  onUpdateFavorites,
  onUpdateAllOrder,
  onUpdateCustomTab,
  onCreateCustomTab,
  onDeleteCustomTab,
  onConfigChanged,
  onNotify,
}: {
  open: boolean;
  initialSection?: "platforms" | "custom";
  initialTabId?: string;
  ngaOnly?: boolean;
  canManageCustomSources?: boolean;
  catalog: RebangCatalogPlatform[];
  providers: RebangProviderMeta[];
  config: RebangUserConfig;
  onClose: () => void;
  onUpdateFavorites: (nextFavorites: string[]) => Promise<void>;
  onUpdateAllOrder: (nextOrder: string[]) => Promise<void>;
  onUpdateCustomTab: (tabId: string, patch: { name?: string; platforms?: string[] }) => Promise<void>;
  onCreateCustomTab: (name: string, platforms?: string[]) => Promise<RebangCustomTab | null>;
  onDeleteCustomTab: (tabId: string) => Promise<void>;
  onConfigChanged: (nextConfig: RebangUserConfig) => void;
  onNotify: (msg: string) => void;
}) {
  const [section, setSection] = useState<"platforms" | "custom">(
    canManageCustomSources ? initialSection : "platforms",
  );
  const [activeTabId, setActiveTabId] = useState<string>(initialTabId);
  const [ngaView, setNgaView] = useState<boolean>(ngaOnly);
  const [creatingTab, setCreatingTab] = useState(false);
  const [newTabName, setNewTabName] = useState("");
  const [renameText, setRenameText] = useState("");
  const [busyTabAction, setBusyTabAction] = useState(false);

  const [subUrlInput, setSubUrlInput] = useState("");
  const [subNameInput, setSubNameInput] = useState("");
  const [subSortInput, setSubSortInput] = useState<"hot" | "latest">("hot");
  const [subHidePinned, setSubHidePinned] = useState(true);
  const [subShowInAll, setSubShowInAll] = useState(false);
  const [subTesting, setSubTesting] = useState(false);
  const [subSaving, setSubSaving] = useState(false);
  const [subTestResult, setSubTestResult] = useState<{
    ok: boolean;
    count: number;
    sample: { id: string; title: string; url: string; hot?: string | number }[];
    error?: string;
    durationMs?: number;
  } | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [ngaDirForums, setNgaDirForums] = useState<NgaDirectoryForum[]>(() => cachedNgaDirectory?.forums ?? []);
  const [ngaDirCategories, setNgaDirCategories] = useState<{ name: string; count: number }[]>(
    () => cachedNgaDirectory?.categories ?? [],
  );
  const [ngaDirLoading, setNgaDirLoading] = useState(false);
  const [ngaDirSearch, setNgaDirSearch] = useState("");
  const [ngaDirCategory, setNgaDirCategory] = useState<string>("all");

  const [searchText, setSearchText] = useState("");
  const [catFilter, setCatFilter] = useState<"all" | RebangCustomCategory>("all");
  const [dragPid, setDragPid] = useState<string | null>(null);
  const [dragOverPid, setDragOverPid] = useState<string | null>(null);

  const [editing, setEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<CustomSourceDraft>(() => makeEmptyDraft());
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const catalogMap = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const customTabMap = useMemo(() => new Map(config.customTabs.map((t) => [t.id, t])), [config.customTabs]);
  const currentCustomTab = customTabMap.get(activeTabId) ?? null;

  // 若选中的自定义 Tab 被删了，安全回落到 mine
  useEffect(() => {
    if (activeTabId !== "mine" && activeTabId !== "all" && !customTabMap.has(activeTabId)) {
      setActiveTabId("mine");
    }
  }, [activeTabId, customTabMap]);

  useEffect(() => {
    setRenameText(currentCustomTab?.name ?? "");
  }, [currentCustomTab?.id, currentCustomTab?.name]);

  const loadNgaDirectory = async (force = false) => {
    if (!force && cachedNgaDirectory && cachedNgaDirectory.forums.length > 0) {
      setNgaDirForums(cachedNgaDirectory.forums);
      setNgaDirCategories(cachedNgaDirectory.categories);
      return;
    }
    setNgaDirLoading(true);
    try {
      const res = await fetch(`/api/rebang/providers/nga/directory${force ? "?refresh=1" : ""}`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        forums?: NgaDirectoryForum[];
        categories?: { name: string; count: number }[];
        fromLive?: boolean;
      };
      const forums = Array.isArray(data.forums) ? data.forums : [];
      const categories = Array.isArray(data.categories) ? data.categories : [];
      if (forums.length > 0) {
        cachedNgaDirectory = { forums, categories, fromLive: data.fromLive };
        setNgaDirForums(forums);
        setNgaDirCategories(categories);
      }
    } catch {
      // 回落到内置 presets（已在下方 fallback）
    } finally {
      setNgaDirLoading(false);
    }
  };

  useEffect(() => {
    if (open && ngaView) {
      void loadNgaDirectory(false);
    }
  }, [open, ngaView]);

  // 当前所选 Tab 下有序的平台 ID 列表
  const activeTabPlatformIds = useMemo(() => {
    if (activeTabId === "mine") return config.favoritePlatforms;
    if (activeTabId === "all") {
      const enabledIds = catalog
        .filter((p) => (p.isSubBoard ? p.enabled !== false && p.showInAll : p.isCustom ? p.enabled !== false : p.defaultEnabled))
        .map((p) => p.id);
      if (!config.allPlatformOrder.length) return enabledIds;
      const idxMap = new Map(config.allPlatformOrder.map((id, i) => [id, i]));
      return [...enabledIds].sort((a, b) => {
        const ia = idxMap.get(a);
        const ib = idxMap.get(b);
        if (ia !== undefined && ib !== undefined) return ia - ib;
        if (ia !== undefined) return -1;
        if (ib !== undefined) return 1;
        return 0;
      });
    }
    return currentCustomTab?.platforms ?? [];
  }, [activeTabId, config.favoritePlatforms, config.allPlatformOrder, catalog, currentCustomTab]);

  const activePlatformSet = useMemo(() => new Set(activeTabPlatformIds), [activeTabPlatformIds]);
  const favoriteSet = useMemo(() => new Set(config.favoritePlatforms), [config.favoritePlatforms]);

  const filteredCatalog = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return catalog.filter((p) => {
      if (catFilter !== "all" && p.category !== catFilter) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.subtitle.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalog, catFilter, searchText]);

  if (!open) return null;

  const commitPlatformOrderForActiveTab = async (nextIds: string[]) => {
    if (activeTabId === "mine") {
      await onUpdateFavorites(nextIds);
    } else if (activeTabId === "all") {
      await onUpdateAllOrder(nextIds);
    } else if (currentCustomTab) {
      await onUpdateCustomTab(currentCustomTab.id, { platforms: nextIds });
    }
  };

  const togglePlatformInActiveTab = async (pid: string) => {
    if (activeTabId === "all") return;
    const exists = activePlatformSet.has(pid);
    const next = exists
      ? activeTabPlatformIds.filter((id) => id !== pid)
      : [...activeTabPlatformIds, pid];
    await commitPlatformOrderForActiveTab(next);
  };

  const movePlatformInActiveTab = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeTabPlatformIds.length) return;
    const next = [...activeTabPlatformIds];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    await commitPlatformOrderForActiveTab(next);
  };

  const handlePlatformDrop = async (targetId: string) => {
    if (!dragPid || dragPid === targetId) {
      setDragPid(null);
      setDragOverPid(null);
      return;
    }
    const next = [...activeTabPlatformIds];
    const fromIdx = next.indexOf(dragPid);
    const toIdx = next.indexOf(targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved!);
      await commitPlatformOrderForActiveTab(next);
    }
    setDragPid(null);
    setDragOverPid(null);
  };

  const submitCreateTab = async () => {
    const trimmed = newTabName.trim();
    if (!trimmed) {
      onNotify("请输入新标签页名称");
      return;
    }
    setBusyTabAction(true);
    try {
      const created = await onCreateCustomTab(trimmed, []);
      if (created) {
        setNewTabName("");
        setCreatingTab(false);
        setActiveTabId(created.id);
      }
    } finally {
      setBusyTabAction(false);
    }
  };

  const submitRenameTab = async () => {
    if (!currentCustomTab) return;
    const trimmed = renameText.trim();
    if (!trimmed) {
      onNotify("标签页名称不能为空");
      return;
    }
    if (trimmed === currentCustomTab.name) return;
    setBusyTabAction(true);
    try {
      await onUpdateCustomTab(currentCustomTab.id, { name: trimmed });
    } finally {
      setBusyTabAction(false);
    }
  };

  const handleDeleteCurrentTab = async () => {
    if (!currentCustomTab) return;
    if (!window.confirm(`确定删除自定义标签页「${currentCustomTab.name}」吗？（不会删除已添加的自定义 API 数据源）`)) {
      return;
    }
    setBusyTabAction(true);
    try {
      const targetId = currentCustomTab.id;
      setActiveTabId("mine");
      await onDeleteCustomTab(targetId);
    } finally {
      setBusyTabAction(false);
    }
  };

  const startCreate = () => {
    setDraft(makeEmptyDraft());
    setTestResult(null);
    setFormError(null);
    setEditing(true);
    setSection("custom");
  };

  const startEdit = (source: RebangCustomSource) => {
    setDraft(sourceToDraft(source));
    setTestResult(null);
    setFormError(null);
    setEditing(true);
    setSection("custom");
  };

  const applyTemplate = (kind: "generic" | "dailyhot" | "newsnow" | "rss") => {
    setTestResult(null);
    setFormError(null);
    if (kind === "dailyhot") {
      setDraft((d) => ({
        ...d,
        format: "json",
        method: "GET",
        itemsPath: "data",
        titleField: "title",
        urlField: "url,mobileUrl",
        descField: "desc",
        hotField: "hot",
        authorField: "author",
        coverField: "cover",
        timeField: "timestamp",
      }));
    } else if (kind === "newsnow") {
      setDraft((d) => ({
        ...d,
        format: "json",
        method: "GET",
        itemsPath: "items",
        titleField: "title",
        urlField: "url,mobileUrl",
        descField: "extra.hover,extra.info",
        hotField: "extra.info",
        timeField: "pubDate",
      }));
    } else if (kind === "rss") {
      setDraft((d) => ({
        ...d,
        format: "rss",
        method: "GET",
        subtitle: d.subtitle === "自定义接口" ? "自定义 RSS" : d.subtitle,
      }));
    } else {
      setDraft((d) => ({
        ...d,
        format: "json",
        method: "GET",
        itemsPath: "",
        titleField: "title,name,word",
        urlField: "url,link,mobileUrl",
        descField: "desc,description,summary",
        hotField: "hot,hotValue,score",
      }));
    }
  };

  const buildPayload = () => {
    let headers: Record<string, string> = {};
    try {
      headers = parseHeadersText(draft.headersText);
    } catch {
      throw new Error("请求头格式有误：请使用每行 Key: Value 或合法 JSON 对象");
    }
    return {
      name: draft.name.trim(),
      subtitle: draft.subtitle.trim() || (draft.format === "rss" ? "自定义 RSS" : "自定义接口"),
      category: draft.category,
      color: draft.color,
      link: draft.link.trim(),
      enabled: draft.enabled,
      apiUrl: draft.apiUrl.trim(),
      method: draft.method,
      headers,
      body: draft.method === "POST" ? draft.body : "",
      format: draft.format,
      itemsPath: draft.itemsPath.trim(),
      titleField: draft.titleField.trim(),
      urlField: draft.urlField.trim(),
      descField: draft.descField.trim(),
      hotField: draft.hotField.trim(),
      authorField: draft.authorField.trim(),
      coverField: draft.coverField.trim(),
      timeField: draft.timeField.trim(),
      urlPrefix: draft.urlPrefix.trim(),
    };
  };

  const runTest = async () => {
    setFormError(null);
    setTestResult(null);
    let payload: ReturnType<typeof buildPayload>;
    try {
      payload = buildPayload();
      if (!payload.name) payload.name = "测试源";
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      return;
    }
    setTesting(true);
    try {
      const res = await fetch("/api/rebang/custom-sources/test", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as TestResult;
      setTestResult(data);
    } catch (err) {
      setTestResult({
        ok: false,
        count: 0,
        sample: [],
        detectedKeys: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const saveSource = async () => {
    setFormError(null);
    let payload: ReturnType<typeof buildPayload>;
    try {
      payload = buildPayload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (!payload.name) {
      setFormError("请填写平台名称");
      return;
    }
    if (!/^https?:\/\//i.test(payload.apiUrl)) {
      setFormError("API 地址必须以 http:// 或 https:// 开头");
      return;
    }
    setSaving(true);
    try {
      const isEdit = Boolean(draft.id);
      const url = isEdit
        ? `/api/rebang/custom-sources/${encodeURIComponent(draft.id!)}`
        : "/api/rebang/custom-sources";
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { source?: RebangCustomSource; config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) {
        throw new Error(data.error || `保存失败 (HTTP ${res.status})`);
      }
      onConfigChanged(data.config);
      setEditing(false);
      setTestResult(null);
      onNotify(isEdit ? `已更新自定义数据源「${payload.name}」` : `已添加数据源「${payload.name}」并加入「我的」`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleSourceEnabled = async (source: RebangCustomSource) => {
    try {
      const res = await fetch(`/api/rebang/custom-sources/${encodeURIComponent(source.id)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !source.enabled }),
      });
      const data = (await res.json()) as { config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "更新失败");
      onConfigChanged(data.config);
      onNotify(`${source.name} 已${source.enabled ? "停用" : "启用"}`);
    } catch (err) {
      onNotify(`操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const deleteSource = async (source: RebangCustomSource) => {
    if (!window.confirm(`确定删除自定义数据源「${source.name}」吗？`)) return;
    try {
      const res = await fetch(`/api/rebang/custom-sources/${encodeURIComponent(source.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = (await res.json()) as { config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "删除失败");
      onConfigChanged(data.config);
      onNotify(`已删除自定义数据源「${source.name}」`);
    } catch (err) {
      onNotify(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const toggleFavFromCustomList = async (id: string) => {
    const exists = favoriteSet.has(id);
    const next = exists
      ? config.favoritePlatforms.filter((pid) => pid !== id)
      : [...config.favoritePlatforms, id];
    await onUpdateFavorites(next);
  };

  const getTabLabel = (id: string) => {
    if (id === "mine") return "我的";
    if (id === "all") return "全部平台";
    return customTabMap.get(id)?.name ?? id;
  };

  const subBoardSet = useMemo(() => new Set((config.subBoards ?? []).map((s) => s.id)), [config.subBoards]);

  const effectiveNgaForums = useMemo<NgaDirectoryForum[]>(() => {
    if (ngaDirForums.length > 0) return ngaDirForums;
    const ngaProvider = providers.find((p) => p.id === "nga");
    return (ngaProvider?.presets ?? []).map((p) => ({
      id: p.params.stid ? `nga:stid:${p.params.stid}` : `nga:fid:${p.params.fid}`,
      name: p.name.replace(/^NGA\s*[·・]\s*/, ""),
      subtitle: p.subtitle,
      category: "常用推荐",
      group: "精选分区",
      params: p.params,
      recommended: true,
      requiresCookie: p.requiresCookie,
    }));
  }, [ngaDirForums, providers]);

  const recommendedNgaCount = useMemo(
    () => effectiveNgaForums.filter((f) => f.recommended).length,
    [effectiveNgaForums],
  );

  const filteredNgaForums = useMemo(() => {
    const q = ngaDirSearch.trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      const matched = effectiveNgaForums.filter((f) => {
        const hay = `${f.name} ${f.subtitle} ${f.category} ${f.group} ${f.params.fid ?? ""} ${f.params.stid ?? ""} ${f.id}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
      return matched.sort((a, b) => {
        const aExact = a.name.toLowerCase().includes(q) ? 1 : 0;
        const bExact = b.name.toLowerCase().includes(q) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0);
      });
    }
    if (ngaDirCategory === "recommended") {
      return effectiveNgaForums.filter((f) => f.recommended);
    }
    if (ngaDirCategory === "all") {
      return effectiveNgaForums;
    }
    return effectiveNgaForums.filter((f) => f.category === ngaDirCategory);
  }, [effectiveNgaForums, ngaDirSearch, ngaDirCategory]);

  const addDirectorySubBoard = async (forum: NgaDirectoryForum) => {
    setSubError(null);
    setSubSaving(true);
    const displayName = forum.name.startsWith("NGA") ? forum.name : `NGA · ${forum.name}`;
    const targetTag = forum.params.stid ? `stid=${forum.params.stid}` : `fid=${forum.params.fid}`;
    const subtitle = forum.subtitle.includes(targetTag) ? forum.subtitle : `${targetTag} · ${forum.subtitle}`;
    try {
      const res = await fetch("/api/rebang/sub-boards", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: displayName,
          subtitle,
          params: forum.params,
          showInAll: false,
          targetTabId: activeTabId === "all" ? "mine" : activeTabId,
        }),
      });
      const data = (await res.json()) as { subBoard?: RebangSubBoard; config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "添加分区失败");
      onConfigChanged(data.config);
      onNotify(`已添加「${displayName}」并加入「${getTabLabel(activeTabId === "all" ? "mine" : activeTabId)}」`);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubSaving(false);
    }
  };

  const testCustomSubBoard = async () => {
    setSubError(null);
    setSubTestResult(null);
    if (!subUrlInput.trim()) {
      setSubError("请输入版块 fid（如 334、-7）、合集 stid 或 NGA 版块链接");
      return;
    }
    setSubTesting(true);
    try {
      const res = await fetch("/api/rebang/sub-boards/test", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: subUrlInput.trim(),
          name: subNameInput.trim() || undefined,
          params: { sort: subSortInput, hidePinned: subHidePinned },
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        count: number;
        sample: { id: string; title: string; url: string; hot?: string | number }[];
        error?: string;
        durationMs?: number;
      };
      setSubTestResult(data);
    } catch (err) {
      setSubTestResult({
        ok: false,
        count: 0,
        sample: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubTesting(false);
    }
  };

  const saveCustomSubBoard = async () => {
    setSubError(null);
    if (!subUrlInput.trim()) {
      setSubError("请输入版块 fid（如 334、-7）、合集 stid 或 NGA 版块链接");
      return;
    }
    setSubSaving(true);
    try {
      const res = await fetch("/api/rebang/sub-boards", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: subUrlInput.trim(),
          name: subNameInput.trim() || undefined,
          params: { sort: subSortInput, hidePinned: subHidePinned },
          showInAll: subShowInAll,
          targetTabId: activeTabId === "all" ? "mine" : activeTabId,
        }),
      });
      const data = (await res.json()) as { subBoard?: RebangSubBoard; config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config || !data.subBoard) throw new Error(data.error || "保存分区失败");
      onConfigChanged(data.config);
      setSubUrlInput("");
      setSubNameInput("");
      setSubTestResult(null);
      onNotify(`已添加分区「${data.subBoard.name}」`);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubSaving(false);
    }
  };

  const toggleSubBoardShowInAll = async (sub: RebangSubBoard) => {
    try {
      const res = await fetch(`/api/rebang/sub-boards/${encodeURIComponent(sub.id)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ showInAll: !sub.showInAll }),
      });
      const data = (await res.json()) as { config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "更新失败");
      onConfigChanged(data.config);
      onNotify(sub.showInAll ? `「${sub.name}」已设为仅在自选 Tab 显示` : `「${sub.name}」已同步显示到「全部平台」`);
    } catch (err) {
      onNotify(`操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const toggleSubBoardSort = async (sub: RebangSubBoard) => {
    const nextSort = sub.params.sort === "latest" ? "hot" : "latest";
    try {
      const res = await fetch(`/api/rebang/sub-boards/${encodeURIComponent(sub.id)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params: { ...sub.params, sort: nextSort } }),
      });
      const data = (await res.json()) as { config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "更新失败");
      onConfigChanged(data.config);
      onNotify(`「${sub.name}」已切换为${nextSort === "hot" ? "热评优先" : "最新活跃"}`);
    } catch (err) {
      onNotify(`操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const deleteSubBoard = async (sub: RebangSubBoard) => {
    if (!window.confirm(`确定删除论坛分区「${sub.name}」吗？（将同步从所有 Tab 中移出）`)) return;
    try {
      const res = await fetch(`/api/rebang/sub-boards/${encodeURIComponent(sub.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = (await res.json()) as { config?: RebangUserConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || "删除失败");
      onConfigChanged(data.config);
      onNotify(`已删除分区「${sub.name}」`);
    } catch (err) {
      onNotify(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div
      className="backdrop-enter fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={ngaView ? "NGA 玩家社区 · 分区设置" : "管理热榜标签页与自定义数据源"}
        className="drawer-enter drawer-shadow flex h-full w-full flex-col border-ink-200 bg-surface sm:max-w-[700px] sm:border-l"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3 sm:px-5">
          {ngaView ? (
            <div className="flex items-center gap-2.5">
              {!ngaOnly && (
                <button
                  type="button"
                  onClick={() => setNgaView(false)}
                  className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-canvas px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-surface-hover"
                  title="返回标签页与平台"
                >
                  <ArrowLeft size={13} />
                  返回
                </button>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#B8860B]" />
                  <h2 className="text-[15px] font-semibold text-ink-950">NGA 玩家社区 · 分区设置</h2>
                </div>
                <p className="mt-0.5 text-[12px] text-ink-500">
                  仅管理 NGA 细分版块与合集，添加后自动作为独立热榜卡片加入所选标签页
                </p>
              </div>
            </div>
          ) : (
            <div>
              <h2 className="text-[15px] font-semibold text-ink-950">
                {canManageCustomSources ? "管理热榜标签页、平台与数据源" : "管理我的热榜标签页与平台"}
              </h2>
              <p className="mt-0.5 text-[12px] text-ink-500">
                {canManageCustomSources
                  ? "新建/编辑自定义标签页，自由增删平台并拖拽排序，或接入自定义 JSON / RSS 接口"
                  : "新建/编辑你的个人标签页，自由增删平台、拖拽排序或订阅 NGA 细分版块"}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
            title="关闭"
          >
            <X size={16} />
          </button>
        </div>

        {/* 二级切换（仅在管理员可管理自定义 API 源时展示） */}
        {!ngaView && canManageCustomSources && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-canvas/50 px-4 py-2 sm:px-5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSection("platforms");
                  setEditing(false);
                }}
                className={
                  "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors " +
                  (section === "platforms"
                    ? "bg-brand-subtle text-accent"
                    : "text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                }
              >
                标签页与平台 ({config.tabOrder.length})
              </button>
              <button
                type="button"
                onClick={() => setSection("custom")}
                className={
                  "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors " +
                  (section === "custom"
                    ? "bg-brand-subtle text-accent"
                    : "text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                }
              >
                自定义 API 源 ({config.customSources.length})
              </button>
            </div>

            <button
              type="button"
              onClick={startCreate}
              className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
            >
              <Plus size={13} />
              添加自定义源
            </button>
          </div>
        )}

        {/* 主内容区 */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {ngaView ? (
            /* 纯净的 NGA 分区设置子页面（不包含其他 31 个平台） */
            <div className="space-y-4">
              {/* 添加目标标签页选择（仅限「我的」及自定义 Tab） */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 bg-canvas/50 px-3.5 py-2.5">
                <span className="text-[12px] font-medium text-ink-700">新添加的 NGA 分区默认加入：</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {config.tabOrder
                    .filter((tid) => tid !== "all")
                    .map((tid) => {
                      const targetId = activeTabId === "all" ? "mine" : activeTabId;
                      const selected = targetId === tid;
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => setActiveTabId(tid)}
                          className={
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                            (selected
                              ? "border-brand-border bg-brand-subtle text-accent"
                              : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                          }
                        >
                          {tid === "mine" && <Star size={10} className={selected ? "fill-current" : ""} />}
                          {getTabLabel(tid)}
                        </button>
                      );
                    })}
                </div>
              </div>

              {providers
                .filter((provider) => provider.id === "nga")
                .map((provider) => (
                  <section key={provider.id} className="space-y-3 rounded-xl border border-ink-200 bg-canvas/40 p-4">
                    <p className="text-[12px] text-ink-500">{provider.description}</p>

                    {/* NGA 全部分区目录（支持分类筛选 + 即时搜索） */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-semibold text-ink-900">
                            全部 NGA 分区 ({effectiveNgaForums.length})
                          </span>
                          {ngaDirLoading && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-ink-400">
                              <Loader2 size={11} className="animate-spin" />
                              同步官方目录…
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="relative">
                            <Search
                              size={13}
                              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-400"
                            />
                            <input
                              type="text"
                              value={ngaDirSearch}
                              onChange={(e) => setNgaDirSearch(e.target.value)}
                              placeholder="搜索分区名、分类、fid / stid…"
                              className="w-52 rounded-md border border-ink-200 bg-surface py-1 pr-6 pl-7 text-[12px] text-ink-950 outline-none focus:border-accent sm:w-60"
                            />
                            {ngaDirSearch && (
                              <button
                                type="button"
                                onClick={() => setNgaDirSearch("")}
                                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                                title="清空搜索"
                              >
                                <X size={12} />
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={ngaDirLoading}
                            onClick={() => void loadNgaDirectory(true)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-500 hover:bg-surface-hover hover:text-ink-900 disabled:opacity-50"
                            title="刷新 NGA 官方分区目录"
                          >
                            <RefreshCw size={12} className={ngaDirLoading ? "animate-spin" : ""} />
                          </button>
                        </div>
                      </div>

                      {/* 分类筛选标签 */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setNgaDirCategory("all");
                            setNgaDirSearch("");
                          }}
                          className={
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                            (!ngaDirSearch.trim() && ngaDirCategory === "all"
                              ? "border-brand-border bg-brand-subtle text-accent"
                              : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                          }
                        >
                          全部 ({effectiveNgaForums.length})
                        </button>
                        {recommendedNgaCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setNgaDirCategory("recommended");
                              setNgaDirSearch("");
                            }}
                            className={
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                              (!ngaDirSearch.trim() && ngaDirCategory === "recommended"
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                            }
                          >
                            常用推荐 ({recommendedNgaCount})
                          </button>
                        )}
                        {ngaDirCategories.map((cat) => (
                          <button
                            key={cat.name}
                            type="button"
                            onClick={() => {
                              setNgaDirCategory(cat.name);
                              setNgaDirSearch("");
                            }}
                            className={
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                              (!ngaDirSearch.trim() && ngaDirCategory === cat.name
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                            }
                          >
                            {cat.name} ({cat.count})
                          </button>
                        ))}
                      </div>

                      {ngaDirSearch.trim() && (
                        <div className="text-[11px] text-ink-500">
                          全部分区共匹配到 <strong className="text-ink-900">{filteredNgaForums.length}</strong> 个结果
                        </div>
                      )}

                      {filteredNgaForums.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-ink-200 bg-surface/60 px-4 py-6 text-center text-[12px] text-ink-500">
                          未找到匹配「{ngaDirSearch}」的 NGA 分区，可在下方直接输入版块 fid / stid 或粘贴链接添加。
                        </div>
                      ) : (
                        <div className="grid max-h-[380px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                          {filteredNgaForums.map((forum) => {
                            const already = subBoardSet.has(forum.id);
                            const idTag = forum.params.stid
                              ? `stid=${forum.params.stid}`
                              : `fid=${forum.params.fid}`;
                            return (
                              <button
                                key={forum.id}
                                type="button"
                                disabled={subSaving}
                                onClick={() => void addDirectorySubBoard(forum)}
                                className={
                                  "flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-50 " +
                                  (already
                                    ? "border-brand-border bg-brand-subtle/50"
                                    : "border-ink-200 bg-surface hover:border-ink-300 hover:bg-surface-hover")
                                }
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: provider.color }}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-[12px] font-medium text-ink-950">
                                      {forum.name}
                                    </span>
                                    {forum.requiresCookie && (
                                      <span className="shrink-0 rounded bg-amber-500/15 px-1 py-0.2 text-[10px] text-amber-700">
                                        需 Cookie
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 truncate text-[11px] text-ink-400">
                                    <span className="shrink-0 font-mono text-[10px] text-ink-500">{idTag}</span>
                                    <span>·</span>
                                    <span className="truncate">
                                      {forum.category !== forum.subtitle && (ngaDirCategory === "all" || ngaDirSearch.trim())
                                        ? `${forum.category} / ${forum.subtitle}`
                                        : forum.subtitle}
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className={
                                    "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border " +
                                    (already
                                      ? "border-accent bg-accent-solid text-white"
                                      : "border-ink-300 text-ink-400")
                                  }
                                >
                                  {already ? <Check size={12} /> : <Plus size={12} />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 自定义输入 fid / stid / 网址 */}
                    <div className="space-y-3 border-t border-ink-200/70 pt-3">
                      <div className="text-[12px] font-semibold text-ink-900">自定义添加任意 NGA 版块 / 合集</div>
                      {subError && (
                        <div className="rounded-lg border border-alert-border bg-alert-subtle px-3 py-2 text-[12px] text-alert">
                          {subError}
                        </div>
                      )}
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="block sm:col-span-2">
                          <span className="mb-1 block text-[11px] text-ink-500">
                            版块 fid / 合集 stid / 直接粘贴 NGA 版块链接 *
                          </span>
                          <input
                            type="text"
                            value={subUrlInput}
                            onChange={(e) => setSubUrlInput(e.target.value)}
                            placeholder="例如：334 或 -7 或 stid=47206901 或 https://bbs.nga.cn/thread.php?fid=414"
                            className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-ink-500">自定义显示名称（选填）</span>
                          <input
                            type="text"
                            maxLength={36}
                            value={subNameInput}
                            onChange={(e) => setSubNameInput(e.target.value)}
                            placeholder="例如：NGA · 消费电子"
                            className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-ink-500">排序方式</span>
                          <select
                            value={subSortInput}
                            onChange={(e) => setSubSortInput(e.target.value as "hot" | "latest")}
                            className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
                          >
                            <option value="hot">按回复热度排序（推荐）</option>
                            <option value="latest">按最新活跃排序</option>
                          </select>
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-700">
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={subHidePinned}
                            onChange={(e) => setSubHidePinned(e.target.checked)}
                            className="accent-accent"
                          />
                          <span>自动过滤版务置顶公告帖</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={subShowInAll}
                            onChange={(e) => setSubShowInAll(e.target.checked)}
                            className="accent-accent"
                          />
                          <span>同步显示到「全部平台」</span>
                        </label>
                      </div>

                      {subTestResult && (
                        <div
                          className={
                            "rounded-lg border p-3 text-[12px] " +
                            (subTestResult.ok
                              ? "border-brand-border bg-brand-subtle/40 text-ink-900"
                              : "border-alert-border bg-alert-subtle text-alert")
                          }
                        >
                          <div className="font-medium">
                            {subTestResult.ok
                              ? `测试成功：获取到 ${subTestResult.count} 条帖子（${subTestResult.durationMs ?? 0}ms）`
                              : `测试失败：${subTestResult.error || "未知错误"}`}
                          </div>
                          {subTestResult.sample.length > 0 && (
                            <ul className="mt-2 space-y-1 border-t border-ink-200/70 pt-2">
                              {subTestResult.sample.map((it, i) => (
                                <li key={i} className="flex items-baseline gap-2 text-[11px]">
                                  <span className="font-mono text-ink-400">#{i + 1}</span>
                                  <span className="min-w-0 flex-1 truncate text-ink-900">{it.title}</span>
                                  {it.hot !== undefined && (
                                    <span className="shrink-0 font-mono text-ink-400">{String(it.hot)} 回复</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={subTesting}
                          onClick={() => void testCustomSubBoard()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-surface-hover disabled:opacity-50"
                        >
                          {subTesting ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />}
                          测试抓取
                        </button>
                        <button
                          type="button"
                          disabled={subSaving}
                          onClick={() => void saveCustomSubBoard()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
                        >
                          {subSaving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                          保存并加入「{getTabLabel(activeTabId === "all" ? "mine" : activeTabId)}」
                        </button>
                      </div>
                    </div>
                  </section>
                ))}

              {/* 已添加的 NGA 分区列表 */}
              <section>
                <h3 className="mb-2 text-[13px] font-semibold text-ink-900">
                  已添加的 NGA 分区 ({(config.subBoards ?? []).length})
                </h3>
                {(config.subBoards ?? []).length === 0 ? (
                  <div className="rounded-lg border border-dashed border-ink-200 bg-canvas/40 px-4 py-5 text-center text-[12px] text-ink-500">
                    暂未添加任何 NGA 分区，可在上方一键选择常用版块或输入自定义 fid。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {(config.subBoards ?? []).map((sub) => (
                      <div
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-surface px-3.5 py-2.5 text-[12px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: sub.color }}
                            />
                            <span className="font-semibold text-ink-950">{sub.name}</span>
                            <span className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[10px] text-ink-600">
                              {sub.params.stid ? `stid=${sub.params.stid}` : `fid=${sub.params.fid}`}
                            </span>
                            <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-[10px] font-medium text-accent">
                              {sub.params.sort === "latest" ? "最新活跃" : "热评优先"}
                            </span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleSubBoardSort(sub)}
                            className="rounded border border-ink-200 bg-canvas px-2 py-1 text-[11px] text-ink-700 hover:bg-surface-hover"
                            title="切换排序方式"
                          >
                            切{sub.params.sort === "latest" ? "热评" : "最新"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleSubBoardShowInAll(sub)}
                            className={
                              "rounded border px-2 py-1 text-[11px] transition-colors " +
                              (sub.showInAll
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-ink-200 bg-canvas text-ink-600 hover:bg-surface-hover")
                            }
                            title="控制是否同步在「全部平台」展示"
                          >
                            {sub.showInAll ? "已同步全部" : "仅自选Tab"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteSubBoard(sub)}
                            className="rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                            title="删除该分区"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : section === "platforms" ? (
            <div className="space-y-5">
              {/* 标签页选择与新建 */}
              <section className="rounded-xl border border-ink-200 bg-canvas/40 p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-ink-900">选择要配置的标签页</span>
                  <button
                    type="button"
                    onClick={() => setCreatingTab((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-brand-border bg-brand-subtle px-2.5 py-1 text-[11px] font-medium text-accent hover:opacity-90"
                  >
                    <Plus size={12} />
                    新建自定义 Tab
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {config.tabOrder.map((tid) => {
                    const isDefault = tid === "mine" || tid === "all";
                    const selected = activeTabId === tid;
                    return (
                      <button
                        key={tid}
                        type="button"
                        onClick={() => setActiveTabId(tid)}
                        className={
                          "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors " +
                          (selected
                            ? "border-brand-border bg-brand-subtle text-accent"
                            : "border-ink-200 bg-surface text-ink-700 hover:bg-surface-hover")
                        }
                      >
                        {tid === "mine" && <Star size={11} className={selected ? "fill-current" : ""} />}
                        <span>{getTabLabel(tid)}</span>
                        {isDefault && <Lock size={10} className="text-ink-400" />}
                      </button>
                    );
                  })}
                </div>

                {/* 新建 Tab 输入行 */}
                {creatingTab && (
                  <div className="mt-3 flex items-center gap-2 border-t border-ink-200/70 pt-3">
                    <input
                      type="text"
                      maxLength={24}
                      value={newTabName}
                      onChange={(e) => setNewTabName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void submitCreateTab();
                      }}
                      placeholder="输入新 Tab 名称，例如：科技资讯 / 财经早报"
                      className="min-w-0 flex-1 rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      disabled={busyTabAction}
                      onClick={() => void submitCreateTab()}
                      className="rounded-md bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
                    >
                      创建
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingTab(false);
                        setNewTabName("");
                      }}
                      className="rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-600 hover:bg-surface-hover"
                    >
                      取消
                    </button>
                  </div>
                )}

                {/* 当前 Tab 属性栏：自定义 Tab 支持改名/删除，默认 Tab 提示受保护 */}
                <div className="mt-3 border-t border-ink-200/70 pt-3">
                  {currentCustomTab ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-ink-500">Tab 名称</span>
                      <input
                        type="text"
                        maxLength={24}
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void submitRenameTab();
                        }}
                        className="min-w-[140px] flex-1 rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-950 outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        disabled={busyTabAction || !renameText.trim() || renameText.trim() === currentCustomTab.name}
                        onClick={() => void submitRenameTab()}
                        className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-40"
                      >
                        <Check size={12} />
                        保存名称
                      </button>
                      <button
                        type="button"
                        disabled={busyTabAction}
                        onClick={() => void handleDeleteCurrentTab()}
                        className="inline-flex items-center gap-1 rounded-md border border-alert-border bg-alert-subtle px-2.5 py-1 text-[12px] font-medium text-alert hover:opacity-90 disabled:opacity-40"
                      >
                        <Trash2 size={12} />
                        删除 Tab
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-500">
                      <span className="inline-flex items-center gap-1">
                        <Lock size={11} className="text-ink-400" />
                        {activeTabId === "mine"
                          ? "「我的」为默认标签页（受保护不可删除），可在下方自由增删与排序平台。"
                          : "「全部平台」为默认标签页（展示全部已启用平台，受保护不可删除），支持调整平台展示顺序。"}
                      </span>
                      {activeTabId === "all" && config.allPlatformOrder.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void onUpdateAllOrder([])}
                          className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-0.5 text-[11px] text-ink-600 hover:bg-surface-hover"
                        >
                          <RotateCcw size={10} />
                          恢复默认顺序
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>

              {/* 当前 Tab 内平台排序列表 */}
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-ink-900">
                    「{getTabLabel(activeTabId)}」包含的平台 ({activeTabPlatformIds.length})
                  </h3>
                  <span className="text-[11px] text-ink-400">支持拖拽或按钮调整展示顺序并自动保存</span>
                </div>
                {activeTabPlatformIds.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-ink-200 bg-canvas/40 px-4 py-5 text-center text-[12px] text-ink-500">
                    {canManageCustomSources
                      ? "该标签页还没有添加任何平台，请在下方勾选喜欢的平台，或点击右上角「添加自定义源」。"
                      : "该标签页还没有添加任何平台，请在下方勾选喜欢的平台。"}
                  </div>
                ) : (
                  <div
                    className={
                      activeTabId === "all"
                        ? "space-y-1.5 pb-2"
                        : "max-h-[340px] space-y-1.5 overflow-y-auto pr-0.5"
                    }
                  >
                    {activeTabPlatformIds.map((id, idx) => {
                      const p = catalogMap.get(id);
                      if (!p) return null;
                      return (
                        <div
                          key={id}
                          draggable
                          onDragStart={() => setDragPid(id)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverPid(id);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handlePlatformDrop(id);
                          }}
                          onDragEnd={() => {
                            setDragPid(null);
                            setDragOverPid(null);
                          }}
                          className={
                            "flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px] transition-colors " +
                            (dragOverPid === id && dragPid !== id
                              ? "border-accent bg-brand-subtle/40"
                              : "border-ink-200 bg-surface hover:border-ink-300")
                          }
                        >
                          <GripVertical size={14} className="shrink-0 cursor-grab text-ink-400" />
                          <span className="w-5 shrink-0 font-mono text-[11px] text-ink-400">#{idx + 1}</span>
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                          <span className="font-medium text-ink-900">{p.name}</span>
                          <span className="truncate text-[11px] text-ink-400">{p.subtitle}</span>
                          {p.isSubBoard && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              分区
                            </span>
                          )}
                          {p.isCustom && (
                            <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-[10px] font-medium text-accent">
                              自定义
                            </span>
                          )}
                          {(id === "nga" || p.parentId === "nga") && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setNgaView(true);
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-brand-border bg-brand-subtle px-1.5 py-0.5 text-[10px] font-medium text-accent transition-colors hover:opacity-85"
                              title="进入 NGA 细分分区设置"
                            >
                              <span>分区设置{(config.subBoards ?? []).length > 0 ? ` (${(config.subBoards ?? []).length})` : ""}</span>
                              <ChevronRight size={10} />
                            </button>
                          )}
                          <div className="ml-auto flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void movePlatformInActiveTab(idx, -1)}
                              className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-30"
                              title="上移"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === activeTabPlatformIds.length - 1}
                              onClick={() => void movePlatformInActiveTab(idx, 1)}
                              className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-30"
                              title="下移"
                            >
                              <ArrowDown size={13} />
                            </button>
                            {activeTabId !== "all" && (
                              <button
                                type="button"
                                onClick={() => void togglePlatformInActiveTab(id)}
                                className="rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                                title={`移出「${getTabLabel(activeTabId)}」`}
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 全部可选平台（仅「我的」和自定义 Tab 可勾选增删） */}
              {activeTabId !== "all" && (
                <section>
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-ink-900">
                      向「{getTabLabel(activeTabId)}」添加或移出平台 ({filteredCatalog.length})
                    </h3>
                    <div className="relative">
                      <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-400" />
                      <input
                        type="text"
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        placeholder="搜索平台名称…"
                        className="w-44 rounded-md border border-ink-200 bg-canvas py-1 pr-2.5 pl-7 text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {(["all", "social", "tech", "finance", "news", "entertainment", "custom"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setCatFilter(k)}
                        className={
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                          (catFilter === k
                            ? "border-brand-border bg-brand-subtle text-accent"
                            : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                        }
                      >
                        {k === "all" ? "全部" : CATEGORY_LABELS[k]}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {filteredCatalog.map((p) => {
                      const added = activePlatformSet.has(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void togglePlatformInActiveTab(p.id)}
                          className={
                            "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors " +
                            (added
                              ? "border-brand-border bg-brand-subtle/50"
                              : "border-ink-200 bg-surface hover:border-ink-300 hover:bg-surface-hover")
                          }
                        >
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12px] font-medium text-ink-950">{p.name}</span>
                              {p.isSubBoard && (
                                <span className="rounded bg-amber-500/15 px-1 py-0.2 text-[10px] text-amber-700">分区</span>
                              )}
                              {p.isCustom && (
                                <span className="rounded bg-ink-100 px-1 py-0.2 text-[10px] text-ink-600">自定义</span>
                              )}
                              {p.id === "nga" && (
                                <span
                                  role="button"
                                  tabIndex={0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setNgaView(true);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setNgaView(true);
                                    }
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded border border-brand-border bg-brand-subtle px-1.5 py-0 text-[10px] font-medium text-accent transition-colors hover:opacity-80"
                                >
                                  <span>分区设置{(config.subBoards ?? []).length > 0 ? ` (${(config.subBoards ?? []).length})` : ""}</span>
                                  <ChevronRight size={10} />
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-ink-400">{p.subtitle}</div>
                          </div>
                          <span
                            className={
                              "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] " +
                              (added
                                ? "border-accent bg-accent-solid text-white"
                                : "border-ink-300 text-ink-400")
                            }
                          >
                            {added ? <Check size={12} /> : <Plus size={12} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          ) : editing ? (
            /* 添加 / 编辑自定义 API 数据源表单 */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-ink-950">
                  {draft.id ? "编辑自定义数据源" : "新增自定义 API 数据源"}
                </h3>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[11px] text-ink-400">快速模板：</span>
                  <button
                    type="button"
                    onClick={() => applyTemplate("generic")}
                    className="rounded border border-ink-200 bg-canvas px-2 py-0.5 text-[11px] text-ink-700 hover:border-accent hover:text-accent"
                  >
                    通用 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("dailyhot")}
                    className="rounded border border-ink-200 bg-canvas px-2 py-0.5 text-[11px] text-ink-700 hover:border-accent hover:text-accent"
                  >
                    DailyHotApi
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("newsnow")}
                    className="rounded border border-ink-200 bg-canvas px-2 py-0.5 text-[11px] text-ink-700 hover:border-accent hover:text-accent"
                  >
                    NewsNow
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("rss")}
                    className="rounded border border-ink-200 bg-canvas px-2 py-0.5 text-[11px] text-ink-700 hover:border-accent hover:text-accent"
                  >
                    RSS / Atom
                  </button>
                </div>
              </div>

              {formError && (
                <div className="rounded-lg border border-alert-border bg-alert-subtle px-3 py-2 text-[12px] text-alert">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink-700">平台名称 *</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="例如：自建热榜 / 行业快讯"
                    className="w-full rounded-md border border-ink-200 bg-canvas px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink-700">副标题</span>
                  <input
                    type="text"
                    value={draft.subtitle}
                    onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                    placeholder="例如：实时榜 / 每日精选"
                    className="w-full rounded-md border border-ink-200 bg-canvas px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink-700">来源分组标签</span>
                  <select
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value as RebangCustomCategory })}
                    className="w-full rounded-md border border-ink-200 bg-canvas px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                  >
                    {(Object.keys(CATEGORY_LABELS) as RebangCustomCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink-700">主页链接（选填）</span>
                  <input
                    type="url"
                    value={draft.link}
                    onChange={(e) => setDraft({ ...draft, link: e.target.value })}
                    placeholder="默认自动取 API 域名"
                    className="w-full rounded-md border border-ink-200 bg-canvas px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div>
                <span className="mb-1.5 block text-[12px] font-medium text-ink-700">标识颜色</span>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setDraft({ ...draft, color: c })}
                      className={
                        "h-6 w-6 rounded-full border-2 transition-transform " +
                        (draft.color.toLowerCase() === c ? "scale-110 border-ink-950" : "border-transparent")
                      }
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                  <input
                    type="color"
                    value={draft.color}
                    onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                    className="h-6 w-8 cursor-pointer rounded border border-ink-200 bg-transparent p-0"
                    title="自定义颜色"
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-ink-200 bg-canvas/40 p-3.5">
                <div className="text-[12px] font-semibold text-ink-900">API 请求配置</div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[110px_110px_minmax(0,1fr)]">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-ink-500">返回格式</span>
                    <select
                      value={draft.format}
                      onChange={(e) => setDraft({ ...draft, format: e.target.value as "json" | "rss" })}
                      className="w-full rounded-md border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
                    >
                      <option value="json">JSON 接口</option>
                      <option value="rss">RSS / Atom</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-ink-500">请求方法</span>
                    <select
                      value={draft.method}
                      onChange={(e) => setDraft({ ...draft, method: e.target.value as "GET" | "POST" })}
                      className="w-full rounded-md border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
                    >
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-ink-500">API 地址 *</span>
                    <input
                      type="url"
                      value={draft.apiUrl}
                      onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
                      placeholder="https://api.example.com/hot"
                      className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-accent"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="mb-1 block text-[11px] text-ink-500">
                    自定义请求头 Headers（选填，每行 Key: Value 或 JSON；微博/知乎/NGA 等域名会自动复用左侧 Cookie 托管）
                  </span>
                  <textarea
                    rows={2}
                    value={draft.headersText}
                    onChange={(e) => setDraft({ ...draft, headersText: e.target.value })}
                    placeholder={"Authorization: Bearer your-token\nReferer: https://example.com"}
                    className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-900 outline-none focus:border-accent"
                  />
                </label>

                {draft.method === "POST" && (
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-ink-500">POST 请求体 Body（选填，默认按 JSON 发送）</span>
                    <textarea
                      rows={2}
                      value={draft.body}
                      onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                      placeholder='{"page": 1, "limit": 20}'
                      className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-900 outline-none focus:border-accent"
                    />
                  </label>
                )}
              </div>

              {draft.format === "json" && (
                <div className="space-y-3 rounded-lg border border-ink-200 bg-canvas/40 p-3.5">
                  <div>
                    <div className="text-[12px] font-semibold text-ink-900">JSON 字段映射</div>
                    <p className="mt-0.5 text-[11px] text-ink-500">
                      支持点路径（如 <code className="font-mono">data.list</code>）与逗号备选字段（如 <code className="font-mono">url,mobileUrl</code>）
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block sm:col-span-2">
                      <span className="mb-1 block text-[11px] text-ink-500">列表数组路径（留空自动探测 data / items / list）</span>
                      <input
                        type="text"
                        value={draft.itemsPath}
                        onChange={(e) => setDraft({ ...draft, itemsPath: e.target.value })}
                        placeholder="留空自动探测，或填写如 data.list"
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">标题字段 *</span>
                      <input
                        type="text"
                        value={draft.titleField}
                        onChange={(e) => setDraft({ ...draft, titleField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">链接字段</span>
                      <input
                        type="text"
                        value={draft.urlField}
                        onChange={(e) => setDraft({ ...draft, urlField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">热度字段（选填）</span>
                      <input
                        type="text"
                        value={draft.hotField}
                        onChange={(e) => setDraft({ ...draft, hotField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">摘要字段（选填）</span>
                      <input
                        type="text"
                        value={draft.descField}
                        onChange={(e) => setDraft({ ...draft, descField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">作者字段（选填）</span>
                      <input
                        type="text"
                        value={draft.authorField}
                        onChange={(e) => setDraft({ ...draft, authorField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">时间字段（选填）</span>
                      <input
                        type="text"
                        value={draft.timeField}
                        onChange={(e) => setDraft({ ...draft, timeField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">封面图字段（选填）</span>
                      <input
                        type="text"
                        value={draft.coverField}
                        onChange={(e) => setDraft({ ...draft, coverField: e.target.value })}
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-ink-500">链接前缀（相对路径/ID拼接，选填）</span>
                      <input
                        type="text"
                        value={draft.urlPrefix}
                        onChange={(e) => setDraft({ ...draft, urlPrefix: e.target.value })}
                        placeholder="例如：https://example.com/post/"
                        className="w-full rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                </div>
              )}

              {testResult && (
                <div
                  className={
                    "rounded-lg border p-3 text-[12px] " +
                    (testResult.ok
                      ? "border-brand-border bg-brand-subtle/40 text-ink-900"
                      : "border-alert-border bg-alert-subtle text-alert")
                  }
                >
                  <div className="flex items-center justify-between font-medium">
                    <span>
                      {testResult.ok
                        ? `测试成功：解析到 ${testResult.count} 条内容（${testResult.durationMs}ms）`
                        : `测试失败：${testResult.error || "未知错误"}`}
                    </span>
                  </div>
                  {testResult.detectedKeys.length > 0 && (
                    <div className="mt-1.5 text-[11px] text-ink-500">
                      检测到的字段：<span className="font-mono text-ink-700">{testResult.detectedKeys.join(", ")}</span>
                    </div>
                  )}
                  {testResult.sample.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-ink-200/70 pt-2">
                      {testResult.sample.map((it, i) => (
                        <li key={i} className="flex items-baseline gap-2 text-[11px]">
                          <span className="font-mono text-ink-400">#{i + 1}</span>
                          <a
                            href={it.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="min-w-0 flex-1 truncate text-ink-900 hover:text-accent hover:underline"
                          >
                            {it.title}
                          </a>
                          {it.hot !== undefined && it.hot !== "" && (
                            <span className="shrink-0 font-mono text-ink-400">{String(it.hot)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void runTest()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-700 hover:bg-surface-hover disabled:opacity-50"
                >
                  {testing ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />}
                  测试解析
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveSource()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-4 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  {draft.id ? "保存修改" : "保存并加入「我的」"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setTestResult(null);
                    setFormError(null);
                  }}
                  className="ml-auto rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-600 hover:bg-surface-hover"
                >
                  返回列表
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {config.customSources.length === 0 ? (
                <div className="rounded-xl border border-dashed border-ink-200 bg-canvas/40 px-5 py-10 text-center">
                  <p className="text-[13px] font-medium text-ink-800">还没有自定义 API 数据源</p>
                  <p className="mt-1 text-[12px] text-ink-500">
                    支持接入任意返回 JSON 数组的热榜 API（含 DailyHotApi / NewsNow / 自建接口）或 RSS / Atom 订阅源
                  </p>
                  <button
                    type="button"
                    onClick={startCreate}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
                  >
                    <Plus size={14} />
                    添加第一个自定义数据源
                  </button>
                </div>
              ) : (
                config.customSources.map((s) => {
                  const inMine = favoriteSet.has(s.id);
                  return (
                    <div
                      key={s.id}
                      className="rounded-lg border border-ink-200 bg-surface p-3.5 transition-colors hover:border-ink-300"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                            <span className="text-[13px] font-semibold text-ink-950">{s.name}</span>
                            <span className="text-[11px] text-ink-400">{s.subtitle}</span>
                            <span className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-600">
                              {s.format} · {s.method}
                            </span>
                            {!s.enabled && (
                              <span className="rounded bg-alert-subtle px-1.5 py-0.5 text-[10px] text-alert">
                                已停用
                              </span>
                            )}
                          </div>
                          <div className="mt-1 truncate font-mono text-[11px] text-ink-500" title={s.apiUrl}>
                            {s.apiUrl}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void toggleFavFromCustomList(s.id)}
                            className={
                              "rounded-md p-1.5 transition-colors " +
                              (inMine
                                ? "bg-brand-subtle text-accent"
                                : "text-ink-400 hover:bg-ink-100 hover:text-ink-900")
                            }
                            title={inMine ? "已在「我的」中（点击移出）" : "加入「我的」"}
                          >
                            <Star size={14} className={inMine ? "fill-current" : ""} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleSourceEnabled(s)}
                            className={
                              "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors " +
                              (s.enabled
                                ? "border-ink-200 bg-canvas text-ink-700 hover:bg-surface-hover"
                                : "border-brand-border bg-brand-subtle text-accent")
                            }
                          >
                            {s.enabled ? "停用" : "启用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(s)}
                            className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                            title="编辑"
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteSource(s)}
                            className="rounded-md p-1.5 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                            title="删除"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
