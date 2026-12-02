import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignJustify,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Edit3,
  Eye,
  GripVertical,
  LayoutGrid,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { timeAgo } from "../lib/sources.ts";
import {
  RebangMineManager,
  type RebangCatalogPlatform,
  type RebangCustomCategory,
  type RebangCustomTab,
  type RebangProviderMeta,
  type RebangTabKey,
  type RebangUserConfig,
  type RebangViewMode,
} from "./RebangMineManager.tsx";

export type RebangCategory = RebangTabKey;
type RebangView = RebangViewMode;
type SortMode = "rank" | "hot" | "platform";

interface RebangItem {
  id: string;
  title: string;
  url: string;
  desc?: string;
  author?: string;
  hot?: string | number;
  hotValue?: number;
  cover?: string;
  timestamp?: string;
}

interface RebangBoard {
  id: string;
  name: string;
  subtitle: string;
  category: RebangCustomCategory;
  color: string;
  link: string;
  isCustom?: boolean;
  isSubBoard?: boolean;
  parentId?: string;
  items: RebangItem[];
  updatedAt: string;
  fromCache: boolean;
  error?: string;
}

interface FlatHotItem extends RebangItem {
  uid: string;
  rank: number;
  boardId: string;
  boardName: string;
  boardColor: string;
  boardCategory: RebangCustomCategory;
  boardUpdatedAt: string;
}

const DEFAULT_TAB_ORDER: RebangTabKey[] = ["mine", "all"];

const DEFAULT_TAB_LABELS: Record<string, string> = {
  mine: "我的",
  all: "全部平台",
};

const QUICK_PICK_IDS = ["weibo", "zhihu", "juejin", "wallstreetcn", "github-trending", "bilibili"];

const READ_STORAGE_KEY = "rebang_read_uids_v1";
const TAB_VIEWS_STORAGE_KEY = "rebang_tab_views_v2";
const TAB_ORDER_STORAGE_KEY = "rebang_tab_order_v2";

function scopedKey(base: string, scope: string): string {
  return scope ? `${base}:${scope}` : base;
}

function loadLocalTabViews(scope: string): Record<string, RebangView> {
  try {
    const raw = localStorage.getItem(scopedKey(TAB_VIEWS_STORAGE_KEY, scope));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, RebangView> = {};
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (v === "compact" || v === "grid2" || v === "grid3") out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveLocalTabViews(map: Record<string, RebangView>, scope: string) {
  try {
    localStorage.setItem(scopedKey(TAB_VIEWS_STORAGE_KEY, scope), JSON.stringify(map));
  } catch {
    // ignore
  }
}

function normalizeTabOrder(input?: unknown, customTabs: RebangCustomTab[] = []): RebangTabKey[] {
  const valid = new Set<string>([...DEFAULT_TAB_ORDER, ...customTabs.map((t) => t.id)]);
  const out: RebangTabKey[] = [];
  if (Array.isArray(input)) {
    for (const k of input) {
      if (typeof k === "string" && valid.has(k) && !out.includes(k)) {
        out.push(k);
      }
    }
  }
  for (const k of DEFAULT_TAB_ORDER) {
    if (!out.includes(k)) out.push(k);
  }
  for (const tab of customTabs) {
    if (!out.includes(tab.id)) out.push(tab.id);
  }
  return out;
}

function loadLocalTabOrder(scope: string): RebangTabKey[] {
  try {
    const raw = localStorage.getItem(scopedKey(TAB_ORDER_STORAGE_KEY, scope));
    if (!raw) return [...DEFAULT_TAB_ORDER];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed.filter((k): k is string => typeof k === "string" && k.trim().length > 0);
      if (cleaned.length > 0) return cleaned;
    }
    return [...DEFAULT_TAB_ORDER];
  } catch {
    return [...DEFAULT_TAB_ORDER];
  }
}

function saveLocalTabOrder(order: RebangTabKey[], scope: string) {
  try {
    localStorage.setItem(scopedKey(TAB_ORDER_STORAGE_KEY, scope), JSON.stringify(order));
  } catch {
    // ignore
  }
}

function loadReadSet(scope: string): Set<string> {
  try {
    const raw = localStorage.getItem(scopedKey(READ_STORAGE_KEY, scope));
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.slice(-600)) : new Set();
  } catch {
    return new Set();
  }
}

function saveReadSet(set: Set<string>, scope: string) {
  try {
    localStorage.setItem(scopedKey(READ_STORAGE_KEY, scope), JSON.stringify(Array.from(set).slice(-600)));
  } catch {
    // ignore
  }
}

function formatHotDisplay(hot?: string | number): string {
  if (hot === undefined || hot === null || hot === "") return "";
  if (typeof hot === "string") return hot;
  if (hot >= 1e8) return `${(hot / 1e8).toFixed(1)}亿`;
  if (hot >= 1e4) return `${(hot / 1e4).toFixed(1)}万`;
  return String(Math.round(hot));
}

type PreviewBlock =
  | { type: "text"; text: string }
  | { type: "image"; url: string };

interface PreviewReplyItem {
  pid?: string;
  lou?: number;
  author: string;
  isAuthor?: boolean;
  date?: string;
  content: string;
  blocks?: PreviewBlock[];
  images?: string[];
}

interface RebangPreviewData {
  ok?: boolean;
  summary?: string;
  content?: string;
  contentBlocks?: PreviewBlock[];
  image?: string;
  images?: string[];
  stats?: string[];
  repliesTitle?: string;
  replies?: PreviewReplyItem[];
  page?: number;
  totalPage?: number;
  totalReplies?: number;
  relatedNews?: {
    title: string;
    abstract?: string;
    source?: string;
    time?: string;
    url: string;
    image?: string;
  }[];
  credentialUsed?: "hosted_cookie" | "browser_bridge";
  error?: string;
}

declare global {
  interface Window {
    __REBANG_BROWSER_BRIDGE__?: {
      fetchPreview?: (req: { url: string; title: string; boardId: string }) => Promise<RebangPreviewData | null>;
    };
  }
}

export function RebangPanel({
  search,
  onSearchChange,
  onNotify,
  canManage = false,
  canManageCustomSources = false,
  storageScope = "guest",
  onRequestLogin,
}: {
  search: string;
  onSearchChange?: (value: string) => void;
  onNotify: (msg: string) => void;
  canManage?: boolean;
  canManageCustomSources?: boolean;
  storageScope?: string;
  onRequestLogin?: () => void;
}) {
  const [category, setCategory] = useState<RebangCategory>(() => loadLocalTabOrder(storageScope)[0] ?? "all");
  const userPickedCategoryRef = useRef(false);
  const hydratedFirstTabRef = useRef(false);
  const [selectedPlatform, setSelectedPlatform] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortMode>("rank");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [withHotOnly, setWithHotOnly] = useState(false);

  const [catalog, setCatalog] = useState<RebangCatalogPlatform[]>([]);
  const [providers, setProviders] = useState<RebangProviderMeta[]>([]);
  const [userConfig, setUserConfig] = useState<RebangUserConfig>(() => ({
    tabOrder: loadLocalTabOrder(storageScope),
    tabViewModes: loadLocalTabViews(storageScope),
    favoritePlatforms: [],
    allPlatformOrder: [],
    customTabs: [],
    subBoards: [],
    customSources: [],
  }));
  const [boards, setBoards] = useState<RebangBoard[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingIds, setRefreshingIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [readSet, setReadSet] = useState<Set<string>>(() => loadReadSet(storageScope));
  const [detail, setDetail] = useState<FlatHotItem | null>(null);
  const [coverBroken, setCoverBroken] = useState(false);
  const [previewState, setPreviewState] = useState<
    { loading: boolean } & Omit<RebangPreviewData, "ok">
  >({ loading: false });
  const [onlyAuthorReplies, setOnlyAuthorReplies] = useState(false);
  const [loadingMoreReplies, setLoadingMoreReplies] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);

  const [managerOpen, setManagerOpen] = useState(false);
  const [managerSection, setManagerSection] = useState<"platforms" | "custom">("platforms");
  const [managerTabId, setManagerTabId] = useState<string>("mine");
  const [managerExpandNga, setManagerExpandNga] = useState(false);
  const [tabOrderOpen, setTabOrderOpen] = useState(false);
  const [draggingTab, setDraggingTab] = useState<RebangTabKey | null>(null);
  const [dragOverTab, setDragOverTab] = useState<RebangTabKey | null>(null);
  const [draggingBoardId, setDraggingBoardId] = useState<string | null>(null);
  const [dragOverBoardId, setDragOverBoardId] = useState<string | null>(null);
  const [quickNewTabName, setQuickNewTabName] = useState("");

  useEffect(() => {
    setCoverBroken(false);
    setOnlyAuthorReplies(false);
    setLoadingMoreReplies(false);
    setLightboxImg(null);
    if (!detail?.url) {
      setPreviewState({ loading: false });
      return;
    }
    const ac = new AbortController();
    setPreviewState({ loading: true });

    const loadPreview = async () => {
      // 1) 静默检测浏览器侧可选桥接（如已安装配套脚本，优先无感复用访客浏览器自身登录态）
      const bridge = window.__REBANG_BROWSER_BRIDGE__?.fetchPreview;
      if (typeof bridge === "function") {
        try {
          const bridgeRes = await Promise.race([
            bridge({ url: detail.url, title: detail.title, boardId: detail.boardId }),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
          ]);
          if (ac.signal.aborted) return;
          if (
            bridgeRes &&
            bridgeRes.ok !== false &&
            (bridgeRes.content || bridgeRes.summary || bridgeRes.replies?.length || bridgeRes.relatedNews?.length)
          ) {
            setPreviewState({
              loading: false,
              summary: bridgeRes.summary,
              content: bridgeRes.content,
              contentBlocks: bridgeRes.contentBlocks,
              image: bridgeRes.image,
              images: bridgeRes.images,
              stats: bridgeRes.stats,
              repliesTitle: bridgeRes.repliesTitle,
              replies: bridgeRes.replies,
              page: bridgeRes.page,
              totalPage: bridgeRes.totalPage,
              totalReplies: bridgeRes.totalReplies,
              relatedNews: bridgeRes.relatedNews,
              credentialUsed: "browser_bridge",
            });
            return;
          }
        } catch {
          // 静默降级至服务端预览（不打断用户）
        }
      }

      // 2) 服务端预览：自动携带本网站登录凭证，并静默复用左侧「Cookie 托管」凭证，失败无感降级
      try {
        const qs = new URLSearchParams({
          url: detail.url,
          title: detail.title,
        });
        const res = await fetch(`/api/rebang/preview?${qs.toString()}`, {
          signal: ac.signal,
          credentials: "same-origin",
        });
        const data = (await res.json()) as RebangPreviewData;
        if (ac.signal.aborted) return;
        if (data.ok) {
          setPreviewState({
            loading: false,
            summary: data.summary,
            content: data.content,
            contentBlocks: data.contentBlocks,
            image: data.image,
            images: data.images,
            stats: data.stats,
            repliesTitle: data.repliesTitle,
            replies: data.replies,
            page: data.page,
            totalPage: data.totalPage,
            totalReplies: data.totalReplies,
            relatedNews: data.relatedNews,
            credentialUsed: data.credentialUsed,
          });
        } else {
          setPreviewState({ loading: false, error: data.error });
        }
      } catch {
        if (!ac.signal.aborted) setPreviewState({ loading: false });
      }
    };

    void loadPreview();
    return () => ac.abort();
  }, [detail?.uid, detail?.url, detail?.title, detail?.boardId]);

  const loadNextPreviewPage = useCallback(async () => {
    if (!detail?.url || loadingMoreReplies) return;
    const currentPage = previewState.page ?? 1;
    const totalPage = previewState.totalPage ?? 1;
    if (currentPage >= totalPage) return;
    const nextPage = currentPage + 1;
    setLoadingMoreReplies(true);
    try {
      const qs = new URLSearchParams({
        url: detail.url,
        title: detail.title,
        page: String(nextPage),
      });
      const res = await fetch(`/api/rebang/preview?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const data = (await res.json()) as RebangPreviewData;
      if (data.ok) {
        setPreviewState((prev) => {
          const existing = prev.replies ?? [];
          const seen = new Set(existing.map((r) => (r.pid ? `pid:${r.pid}` : `lou:${r.lou ?? ""}:${r.content.slice(0, 24)}`)));
          const added = (data.replies ?? []).filter((r) => {
            const key = r.pid ? `pid:${r.pid}` : `lou:${r.lou ?? ""}:${r.content.slice(0, 24)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return {
            ...prev,
            replies: [...existing, ...added],
            page: data.page ?? nextPage,
            totalPage: data.totalPage ?? prev.totalPage,
          };
        });
      }
    } catch {
      onNotify("加载下一页失败，请稍后重试");
    } finally {
      setLoadingMoreReplies(false);
    }
  }, [detail?.url, detail?.title, loadingMoreReplies, previewState.page, previewState.totalPage, onNotify]);

  const channelRef = useRef<HTMLDivElement | null>(null);
  const tabOrderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tabOrderOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (tabOrderRef.current && !tabOrderRef.current.contains(e.target as Node)) {
        setTabOrderOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [tabOrderOpen]);

  // 每个 Tab 独立视图模式：默认采用「每个源一个小方块」的三列卡片网格（grid3）
  const viewMode: RebangView = userConfig.tabViewModes?.[category] ?? "grid3";

  const setTabViewMode = useCallback(
    async (tabId: string, nextMode: RebangView) => {
      const nextMap: Record<string, RebangView> = {
        ...(userConfig.tabViewModes ?? {}),
        [tabId]: nextMode,
      };
      saveLocalTabViews(nextMap, storageScope);
      setUserConfig((prev) => ({ ...prev, tabViewModes: nextMap }));
      if (!canManage) return;
      try {
        const res = await fetch("/api/rebang/config", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tabViewModes: { [tabId]: nextMode } }),
        });
        if (res.ok) {
          const saved = (await res.json()) as RebangUserConfig;
          if (saved.tabViewModes) saveLocalTabViews(saved.tabViewModes, storageScope);
          setUserConfig(saved);
        }
      } catch {
        // 已保存在本地 localStorage，静默忽略网络错误
      }
    },
    [userConfig.tabViewModes, canManage, storageScope],
  );

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await fetch("/api/rebang/platforms", { credentials: "same-origin" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        platforms: RebangCatalogPlatform[];
        providers?: RebangProviderMeta[];
        config?: RebangUserConfig;
      };
      setCatalog(data.platforms ?? []);
      if (data.providers) setProviders(data.providers);
      if (data.config) {
        const customTabs = data.config.customTabs ?? [];
        const normalizedOrder = normalizeTabOrder(data.config.tabOrder, customTabs);
        const mergedViews: Record<string, RebangView> = {
          ...loadLocalTabViews(storageScope),
          ...(data.config.tabViewModes ?? {}),
        };
        saveLocalTabOrder(normalizedOrder, storageScope);
        saveLocalTabViews(mergedViews, storageScope);
        setUserConfig({
          ...data.config,
          tabViewModes: mergedViews,
          allPlatformOrder: data.config.allPlatformOrder ?? [],
          customTabs,
          subBoards: data.config.subBoards ?? [],
          tabOrder: normalizedOrder,
        });
        const preferredTab =
          !canManage &&
          normalizedOrder[0] === "mine" &&
          (data.config.favoritePlatforms ?? []).length === 0
            ? "all"
            : normalizedOrder[0];
        if (!hydratedFirstTabRef.current && !userPickedCategoryRef.current && preferredTab) {
          hydratedFirstTabRef.current = true;
          setCategory(preferredTab);
        } else if (!normalizedOrder.includes(category) && preferredTab) {
          setCategory(preferredTab);
        }
      }
    } catch {
      // ignore
    }
  }, [category, canManage, storageScope]);

  const persistTabOrder = useCallback(
    async (nextOrder: RebangTabKey[], notifyText?: string) => {
      if (!canManage) return;
      const clean = normalizeTabOrder(nextOrder, userConfig.customTabs);
      saveLocalTabOrder(clean, storageScope);
      setUserConfig((prev) => ({ ...prev, tabOrder: clean }));
      try {
        const res = await fetch("/api/rebang/config", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tabOrder: clean }),
        });
        if (res.ok) {
          const saved = (await res.json()) as RebangUserConfig;
          saveLocalTabOrder(saved.tabOrder, storageScope);
          setUserConfig(saved);
        }
        if (notifyText) onNotify(notifyText);
      } catch {
        onNotify("Tab 顺序已保存到本地");
      }
    },
    [userConfig.customTabs, onNotify, canManage, storageScope],
  );

  const moveTab = useCallback(
    (key: RebangTabKey, delta: -1 | 1) => {
      if (!canManage) return;
      const idx = userConfig.tabOrder.indexOf(key);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= userConfig.tabOrder.length) return;
      const next = [...userConfig.tabOrder];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item!);
      void persistTabOrder(next, "已保存 Tab 排序");
    },
    [userConfig.tabOrder, persistTabOrder, canManage],
  );

  const handleTabDrop = useCallback(
    (targetKey: RebangTabKey) => {
      if (!canManage || !draggingTab || draggingTab === targetKey) {
        setDraggingTab(null);
        setDragOverTab(null);
        return;
      }
      const next = [...userConfig.tabOrder];
      const fromIdx = next.indexOf(draggingTab);
      const toIdx = next.indexOf(targetKey);
      if (fromIdx >= 0 && toIdx >= 0) {
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved!);
        void persistTabOrder(next, "已更新并保存 Tab 顺序");
      }
      setDraggingTab(null);
      setDragOverTab(null);
    },
    [canManage, draggingTab, userConfig.tabOrder, persistTabOrder],
  );

  const fetchBoards = useCallback(async (targetCategory: RebangCategory, force = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (targetCategory !== "all") qs.set("category", targetCategory);
      if (force && canManage) qs.set("refresh", "1");
      const res = await fetch(`/api/rebang/all?${qs.toString()}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`请求失败 (HTTP ${res.status})`);
      const data = (await res.json()) as { boards: RebangBoard[] };
      setBoards(data.boards ?? []);
      if (force) onNotify(`已刷新 ${data.boards?.length ?? 0} 个热榜平台`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [onNotify, canManage]);

  const refreshSinglePlatform = useCallback(
    async (platformId: string) => {
      setRefreshingIds((prev) => ({ ...prev, [platformId]: true }));
      try {
        const qs = canManage ? "?refresh=1" : "";
        const res = await fetch(`/api/rebang/${encodeURIComponent(platformId)}${qs}`, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const updated = (await res.json()) as RebangBoard;
        setBoards((prev) => {
          const exists = prev.some((b) => b.id === updated.id);
          return exists ? prev.map((b) => (b.id === updated.id ? updated : b)) : [updated, ...prev];
        });
        onNotify(`${updated.name} 已更新（${updated.items.length} 条）`);
      } catch (err) {
        onNotify(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setRefreshingIds((prev) => ({ ...prev, [platformId]: false }));
      }
    },
    [onNotify, canManage],
  );

  // 点选某个未在当前批次加载的平台（如默认关闭的扩展平台）时按需拉取
  const selectPlatform = useCallback(
    async (platformId: string) => {
      setSelectedPlatform(platformId);
      if (platformId === "all") return;
      if (!boards.some((b) => b.id === platformId)) {
        await refreshSinglePlatform(platformId);
      }
    },
    [boards, refreshSinglePlatform],
  );

  const updateFavorites = useCallback(
    async (nextFavorites: string[]) => {
      if (!canManage) return;
      setUserConfig((prev) => ({ ...prev, favoritePlatforms: nextFavorites }));
      try {
        const res = await fetch("/api/rebang/config", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favoritePlatforms: nextFavorites }),
        });
        if (res.ok) {
          const saved = (await res.json()) as RebangUserConfig;
          setUserConfig(saved);
        }
        if (category === "mine") {
          void fetchBoards("mine", false);
        }
      } catch {
        onNotify("保存收藏平台失败");
      }
    },
    [category, fetchBoards, onNotify, canManage],
  );

  const updateAllOrder = useCallback(
    async (nextOrder: string[]) => {
      if (!canManage) return;
      setUserConfig((prev) => ({ ...prev, allPlatformOrder: nextOrder }));
      try {
        const res = await fetch("/api/rebang/config", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ allPlatformOrder: nextOrder }),
        });
        if (res.ok) {
          const saved = (await res.json()) as RebangUserConfig;
          setUserConfig(saved);
        }
        if (category === "all") {
          void fetchBoards("all", false);
        }
        onNotify(nextOrder.length ? "已保存「全部平台」展示顺序" : "已恢复「全部平台」默认顺序");
      } catch {
        onNotify("保存平台顺序失败");
      }
    },
    [category, fetchBoards, onNotify, canManage],
  );

  const createCustomTab = useCallback(
    async (name: string, platforms: string[] = []): Promise<RebangCustomTab | null> => {
      try {
        const res = await fetch("/api/rebang/tabs", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, platforms }),
        });
        const data = (await res.json()) as { tab?: RebangCustomTab; config?: RebangUserConfig; error?: string };
        if (!res.ok || !data.tab || !data.config) {
          onNotify(data.error || "创建标签页失败");
          return null;
        }
        saveLocalTabOrder(data.config.tabOrder, storageScope);
        setUserConfig(data.config);
        onNotify(`已新建标签页「${data.tab.name}」`);
        return data.tab;
      } catch (err) {
        onNotify(`创建失败：${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    },
    [onNotify, storageScope],
  );

  const updateCustomTab = useCallback(
    async (tabId: string, patch: { name?: string; platforms?: string[] }) => {
      try {
        const res = await fetch(`/api/rebang/tabs/${encodeURIComponent(tabId)}`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { tab?: RebangCustomTab; config?: RebangUserConfig; error?: string };
        if (!res.ok || !data.config) {
          onNotify(data.error || "更新标签页失败");
          return;
        }
        saveLocalTabOrder(data.config.tabOrder, storageScope);
        setUserConfig(data.config);
        if (category === tabId) {
          void fetchBoards(tabId, false);
        }
        if (patch.name) onNotify(`已更新标签页名称为「${patch.name}」`);
      } catch (err) {
        onNotify(`更新失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [category, fetchBoards, onNotify, storageScope],
  );

  const deleteCustomTab = useCallback(
    async (tabId: string) => {
      try {
        const res = await fetch(`/api/rebang/tabs/${encodeURIComponent(tabId)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        const data = (await res.json()) as { ok?: boolean; config?: RebangUserConfig; error?: string };
        if (!res.ok || !data.config) {
          onNotify(data.error || "删除标签页失败");
          return;
        }
        saveLocalTabOrder(data.config.tabOrder, storageScope);
        setUserConfig(data.config);
        if (category === tabId) {
          setCategory(data.config.tabOrder[0] ?? "mine");
        }
        onNotify("已删除自定义标签页");
      } catch (err) {
        onNotify(`删除失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [category, onNotify, storageScope],
  );

  const toggleFavoritePlatform = useCallback(
    async (platformId: string, platformName?: string) => {
      const exists = userConfig.favoritePlatforms.includes(platformId);
      const next = exists
        ? userConfig.favoritePlatforms.filter((id) => id !== platformId)
        : [...userConfig.favoritePlatforms, platformId];
      await updateFavorites(next);
      onNotify(
        exists
          ? `已将「${platformName ?? platformId}」移出「我的」`
          : `已将「${platformName ?? platformId}」加入「我的」`,
      );
    },
    [userConfig.favoritePlatforms, updateFavorites, onNotify],
  );

  const addPlatformToCurrentTab = useCallback(
    async (platformId: string, platformName?: string) => {
      if (category === "mine") {
        await toggleFavoritePlatform(platformId, platformName);
        return;
      }
      const curTab = userConfig.customTabs.find((t) => t.id === category);
      if (!curTab) return;
      if (curTab.platforms.includes(platformId)) return;
      await updateCustomTab(curTab.id, { platforms: [...curTab.platforms, platformId] });
      onNotify(`已将「${platformName ?? platformId}」加入「${curTab.name}」`);
    },
    [category, userConfig.customTabs, toggleFavoritePlatform, updateCustomTab, onNotify],
  );

  const handleConfigChanged = useCallback(
    (nextConfig: RebangUserConfig) => {
      const customTabs = nextConfig.customTabs ?? [];
      const normalizedOrder = normalizeTabOrder(nextConfig.tabOrder, customTabs);
      const nextViews = nextConfig.tabViewModes ?? userConfig.tabViewModes ?? {};
      saveLocalTabOrder(normalizedOrder, storageScope);
      saveLocalTabViews(nextViews, storageScope);
      setUserConfig({
        ...nextConfig,
        tabViewModes: nextViews,
        allPlatformOrder: nextConfig.allPlatformOrder ?? [],
        customTabs,
        subBoards: nextConfig.subBoards ?? [],
        tabOrder: normalizedOrder,
      });
      void fetchCatalog();
      void fetchBoards(category, false);
    },
    [category, fetchBoards, fetchCatalog, storageScope],
  );

  const openManager = (sec: "platforms" | "custom", tabId?: string, expandNga = false) => {
    if (!canManage) return;
    setManagerSection(canManageCustomSources ? sec : "platforms");
    setManagerTabId(tabId ?? category);
    setManagerExpandNga(expandNga);
    setManagerOpen(true);
  };

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  useEffect(() => {
    setSelectedPlatform("all");
    void fetchBoards(category, false);
  }, [category, fetchBoards]);

  const markRead = useCallback((uid: string) => {
    setReadSet((prev) => {
      if (prev.has(uid)) return prev;
      const next = new Set(prev);
      next.add(uid);
      saveReadSet(next, storageScope);
      return next;
    });
  }, [storageScope]);

  const toggleRead = useCallback((uid: string) => {
    setReadSet((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      saveReadSet(next, storageScope);
      return next;
    });
  }, [storageScope]);

  const queryText = search.trim().toLowerCase();

  const favoriteSet = useMemo(() => new Set(userConfig.favoritePlatforms), [userConfig.favoritePlatforms]);

  // 当前分类下可见的平台卡片列表
  const filteredBoards = useMemo(() => {
    const base =
      selectedPlatform === "all"
        ? boards
        : boards.filter((b) => b.id === selectedPlatform);

    const mapped = base.map((board) => {
      const readScope = board.parentId || board.id;
      let items: FlatHotItem[] = board.items.map((it, idx) => ({
        ...it,
        uid: `${readScope}:${it.id || it.title}`,
        rank: idx + 1,
        boardId: board.id,
        boardName: board.name,
        boardColor: board.color,
        boardCategory: board.category,
        boardUpdatedAt: board.updatedAt,
      }));

      if (queryText) {
        const tokens = queryText.split(/\s+/).filter(Boolean);
        const includes = tokens.filter((tok) => !tok.startsWith("-") || tok.length === 1);
        const excludes = tokens.filter((tok) => tok.startsWith("-") && tok.length > 1).map((tok) => tok.slice(1));
        items = items.filter((i) => {
          const hay = `${i.title}\n${i.desc ?? ""}\n${board.name}`.toLowerCase();
          if (includes.length > 0 && !includes.every((w) => hay.includes(w))) return false;
          if (excludes.some((w) => hay.includes(w))) return false;
          return true;
        });
      }
      if (unreadOnly) items = items.filter((i) => !readSet.has(i.uid));
      if (withHotOnly) items = items.filter((i) => Boolean(i.hot));
      if (sortBy === "hot") {
        items = [...items].sort((a, b) => (b.hotValue ?? 0) - (a.hotValue ?? 0) || a.rank - b.rank);
      }

      return { ...board, flatItems: items };
    });

    return mapped;
  }, [boards, selectedPlatform, queryText, unreadOnly, withHotOnly, sortBy, readSet]);

  const customTabMap = useMemo(
    () => new Map(userConfig.customTabs.map((t) => [t.id, t])),
    [userConfig.customTabs],
  );
  const currentCustomTab = customTabMap.get(category) ?? null;

  const getTabLabel = useCallback(
    (key: string) => DEFAULT_TAB_LABELS[key] ?? customTabMap.get(key)?.name ?? key,
    [customTabMap],
  );

  const handleBoardDrop = useCallback(
    async (targetBoardId: string) => {
      if (!canManage || !draggingBoardId || draggingBoardId === targetBoardId) {
        setDraggingBoardId(null);
        setDragOverBoardId(null);
        return;
      }
      const visibleIds = boards.map((b) => b.id);
      const fromIdx = visibleIds.indexOf(draggingBoardId);
      const toIdx = visibleIds.indexOf(targetBoardId);
      if (fromIdx < 0 || toIdx < 0) {
        setDraggingBoardId(null);
        setDragOverBoardId(null);
        return;
      }
      const nextBoards = [...boards];
      const [movedBoard] = nextBoards.splice(fromIdx, 1);
      nextBoards.splice(toIdx, 0, movedBoard!);
      setBoards(nextBoards);
      const nextIds = nextBoards.map((b) => b.id);
      setDraggingBoardId(null);
      setDragOverBoardId(null);

      if (category === "mine") {
        await updateFavorites(nextIds);
        onNotify("已保存「我的」平台排序");
      } else if (category === "all") {
        await updateAllOrder(nextIds);
      } else if (currentCustomTab) {
        await updateCustomTab(currentCustomTab.id, { platforms: nextIds });
        onNotify(`已保存「${currentCustomTab.name}」平台排序`);
      }
    },
    [canManage, draggingBoardId, boards, category, currentCustomTab, updateFavorites, updateAllOrder, updateCustomTab, onNotify],
  );

  // 紧凑列表流的平铺条目
  const flatItems = useMemo(() => {
    const list = filteredBoards.flatMap((b) => b.flatItems);
    if (sortBy === "hot") {
      return [...list].sort((a, b) => (b.hotValue ?? 0) - (a.hotValue ?? 0) || a.rank - b.rank);
    }
    if (sortBy === "rank") {
      return [...list].sort((a, b) => a.rank - b.rank || (b.hotValue ?? 0) - (a.hotValue ?? 0));
    }
    return list;
  }, [filteredBoards, sortBy]);

  const activeCategoryPlatforms = useMemo(() => {
    const map = new Map(catalog.map((p) => [p.id, p]));
    if (category === "mine") {
      return userConfig.favoritePlatforms
        .map((id) => map.get(id))
        .filter((p): p is RebangCatalogPlatform => Boolean(p && p.enabled !== false));
    }
    if (currentCustomTab) {
      return currentCustomTab.platforms
        .map((id) => map.get(id))
        .filter((p): p is RebangCatalogPlatform => Boolean(p && p.enabled !== false));
    }
    const enabled = catalog.filter((p) => p.enabled !== false);
    if (!userConfig.allPlatformOrder.length) return enabled;
    const idxMap = new Map(userConfig.allPlatformOrder.map((id, i) => [id, i]));
    return [...enabled].sort((a, b) => {
      const ia = idxMap.get(a.id);
      const ib = idxMap.get(b.id);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return 0;
    });
  }, [catalog, category, currentCustomTab, userConfig.favoritePlatforms, userConfig.allPlatformOrder]);

  const okBoardCount = useMemo(() => boards.filter((b) => b.items.length > 0).length, [boards]);
  const unreadCount = useMemo(() => flatItems.filter((i) => !readSet.has(i.uid)).length, [flatItems, readSet]);

  // 抽屉上下切换与 Esc 关闭
  const detailIndex = detail ? flatItems.findIndex((x) => x.uid === detail.uid) : -1;
  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select")) return;
      if (e.key === "Escape") {
        if (lightboxImg) {
          setLightboxImg(null);
        } else {
          setDetail(null);
        }
        return;
      }
      if (lightboxImg) return;
      if (e.key === "ArrowUp" && detailIndex > 0) {
        e.preventDefault();
        const prev = flatItems[detailIndex - 1]!;
        setDetail(prev);
        markRead(prev.uid);
      }
      if (e.key === "ArrowDown" && detailIndex >= 0 && detailIndex < flatItems.length - 1) {
        e.preventDefault();
        const next = flatItems[detailIndex + 1]!;
        setDetail(next);
        markRead(next.uid);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, detailIndex, flatItems, markRead, lightboxImg]);

  const replyPidSet = useMemo(
    () => new Set((previewState.replies ?? []).map((r) => r.pid).filter((x): x is string => Boolean(x))),
    [previewState.replies],
  );

  const hasAuthorReplies = useMemo(
    () => (previewState.replies ?? []).some((r) => r.isAuthor),
    [previewState.replies],
  );

  const visibleReplies = useMemo(() => {
    const list = previewState.replies ?? [];
    if (!onlyAuthorReplies || !hasAuthorReplies) return list;
    return list.filter((r) => r.isAuthor);
  }, [previewState.replies, onlyAuthorReplies, hasAuthorReplies]);

  const scrollToReplyPid = useCallback((pid: string) => {
    const el = document.getElementById(`rebang-reply-${pid}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("ring-2", "ring-accent");
      window.setTimeout(() => {
        el.classList.remove("ring-2", "ring-accent");
      }, 1500);
    }
  }, []);

  const renderTextWithLinks = (text: string) => {
    const urlRe = /(https?:\/\/[^\s)）\]】]+)/g;
    const parts = text.split(urlRe);
    return parts.map((part, idx) => {
      if (!/^https?:\/\//i.test(part)) return <span key={idx}>{part}</span>;
      const pidMatch = part.match(/[?&]pid=(\d+)/);
      const pid = pidMatch?.[1];
      if (pid && replyPidSet.has(pid)) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => scrollToReplyPid(pid)}
            className="inline font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            title="跳到该楼层"
          >
            定位楼层 ↘
          </button>
        );
      }
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noreferrer noopener"
          className="break-all text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          {part}
        </a>
      );
    });
  };

  const renderPreviewBlocks = (
    blocks: PreviewBlock[] | undefined,
    fallbackText?: string,
    fallbackImages?: string[],
    textSizeClass = "text-[13px]",
  ) => {
    if (blocks && blocks.length > 0) {
      return (
        <div className="space-y-2.5">
          {blocks.map((blk, i) =>
            blk.type === "image" ? (
              <div key={i} className="my-1.5">
                <img
                  src={blk.url}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onClick={() => setLightboxImg(blk.url)}
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  className="max-h-[480px] w-auto max-w-full cursor-zoom-in rounded-lg border border-ink-100 bg-ink-100/40 object-contain transition-opacity hover:opacity-95"
                />
              </div>
            ) : (
              <p
                key={i}
                className={`${textSizeClass} leading-relaxed break-words whitespace-pre-wrap text-ink-800`}
              >
                {renderTextWithLinks(blk.text)}
              </p>
            ),
          )}
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {fallbackText && (
          <p className={`${textSizeClass} leading-relaxed break-words whitespace-pre-wrap text-ink-800`}>
            {renderTextWithLinks(fallbackText)}
          </p>
        )}
        {fallbackImages && fallbackImages.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {fallbackImages.map((imgUrl, i) => (
              <img
                key={i}
                src={imgUrl}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onClick={() => setLightboxImg(imgUrl)}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                className="max-h-[360px] w-full cursor-zoom-in rounded-lg border border-ink-100 bg-ink-100/40 object-contain"
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  const markAllVisibleRead = () => {
    setReadSet((prev) => {
      const next = new Set(prev);
      flatItems.forEach((i) => next.add(i.uid));
      saveReadSet(next, storageScope);
      return next;
    });
    onNotify(`已将当前 ${flatItems.length} 条标为已读`);
  };

  const clearReadHistory = () => {
    const empty = new Set<string>();
    setReadSet(empty);
    saveReadSet(empty, storageScope);
    onNotify("已清空本机热榜已读记录");
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      onNotify("已复制原帖链接");
    } catch {
      onNotify("复制失败，请手动复制");
    }
  };

  return (
    <>
      {/* 分类频道 Tab 栏（仅保留「我的」「全部平台」默认 Tab + 支持自定义增删改与拖拽排序） */}
      <div className="relative flex items-stretch border-b border-ink-100 bg-surface">
        <div ref={channelRef} className="channel-nav no-scrollbar min-w-0 flex-1" role="group" aria-label="热榜标签页">
          {userConfig.tabOrder.map((key) => {
            const isMine = key === "mine";
            const customTab = customTabMap.get(key);
            const count = isMine
              ? userConfig.favoritePlatforms.length
              : customTab
                ? customTab.platforms.length
                : 0;
            const isDragging = draggingTab === key;
            const isDragOver = dragOverTab === key && draggingTab !== null && draggingTab !== key;
            return (
              <button
                key={key}
                type="button"
                draggable={canManage}
                aria-pressed={category === key}
                onClick={() => {
                  userPickedCategoryRef.current = true;
                  setCategory(key);
                }}
                onDragStart={(e) => {
                  if (!canManage) return;
                  setDraggingTab(key);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", key);
                }}
                onDragOver={(e) => {
                  if (!canManage) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverTab !== key) setDragOverTab(key);
                }}
                onDragLeave={() => {
                  if (dragOverTab === key) setDragOverTab(null);
                }}
                onDrop={(e) => {
                  if (!canManage) return;
                  e.preventDefault();
                  handleTabDrop(key);
                }}
                onDragEnd={() => {
                  setDraggingTab(null);
                  setDragOverTab(null);
                }}
                title={canManage ? "点击切换，按住可拖拽调整顺序" : undefined}
                className={
                  "group/tab inline-flex items-center gap-1 whitespace-nowrap transition-all " +
                  (isDragging ? "opacity-45 " : "") +
                  (isDragOver ? "ring-2 ring-accent/70 ring-inset " : "")
                }
              >
                {isMine && <Star size={12} className={category === "mine" ? "fill-current" : ""} />}
                <span>{getTabLabel(key)}</span>
                {count > 0 && (
                  <span className="rounded-full bg-brand-subtle px-1.5 py-0 font-mono text-[10px] font-semibold text-accent">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 手动调整 Tab 顺序与增删改弹出面板（仅管理员可见） */}
        {canManage && (
        <div ref={tabOrderRef} className="relative flex shrink-0 items-stretch">
          <button
            type="button"
            onClick={() => setTabOrderOpen((v) => !v)}
            aria-expanded={tabOrderOpen}
            className={
              "inline-flex items-center gap-1 border-l border-ink-100 px-2.5 text-[11px] font-medium transition-colors " +
              (tabOrderOpen
                ? "bg-brand-subtle text-accent"
                : "text-ink-500 hover:bg-surface-hover hover:text-ink-900")
            }
            title="新建、编辑或调整标签页顺序"
          >
            <ArrowUpDown size={13} />
            <span className="hidden sm:inline">Tab 管理</span>
          </button>

          {tabOrderOpen && (
            <div className="absolute top-full right-0 z-40 mt-1 w-80 rounded-xl border border-ink-200 bg-surface p-3 shadow-lg">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold text-ink-950">管理与排序标签页</span>
                <button
                  type="button"
                  onClick={() =>
                    void persistTabOrder(
                      [...DEFAULT_TAB_ORDER, ...userConfig.customTabs.map((t) => t.id)],
                      "已恢复默认 Tab 顺序",
                    )
                  }
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                  title="恢复默认顺序"
                >
                  <RotateCcw size={11} />
                  重置顺序
                </button>
              </div>
              <p className="mb-2.5 text-[11px] text-ink-400">
                「我的」与「全部平台」为受保护默认项（不可删除，可调顺序）；支持拖拽或按钮微调并自动保存
              </p>

              {/* 快速新建自定义 Tab */}
              <div className="mb-2.5 flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={24}
                  value={quickNewTabName}
                  onChange={(e) => setQuickNewTabName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && quickNewTabName.trim()) {
                      void createCustomTab(quickNewTabName.trim(), []).then((created) => {
                        if (created) {
                          setQuickNewTabName("");
                          userPickedCategoryRef.current = true;
                          setCategory(created.id);
                          setTabOrderOpen(false);
                          openManager("platforms", created.id);
                        }
                      });
                    }
                  }}
                  placeholder="新建自定义 Tab 名称…"
                  className="min-w-0 flex-1 rounded-md border border-ink-200 bg-canvas px-2.5 py-1 text-[12px] text-ink-950 outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={!quickNewTabName.trim()}
                  onClick={() => {
                    const name = quickNewTabName.trim();
                    if (!name) return;
                    void createCustomTab(name, []).then((created) => {
                      if (created) {
                        setQuickNewTabName("");
                        userPickedCategoryRef.current = true;
                        setCategory(created.id);
                        setTabOrderOpen(false);
                        openManager("platforms", created.id);
                      }
                    });
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[11px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-40"
                >
                  <Plus size={12} />
                  添加
                </button>
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto">
                {userConfig.tabOrder.map((key, idx) => {
                  const isDefault = key === "mine" || key === "all";
                  return (
                    <div
                      key={key}
                      draggable
                      onDragStart={() => setDraggingTab(key)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverTab(key);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleTabDrop(key);
                      }}
                      onDragEnd={() => {
                        setDraggingTab(null);
                        setDragOverTab(null);
                      }}
                      className={
                        "flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[12px] " +
                        (dragOverTab === key && draggingTab !== key
                          ? "border-accent bg-brand-subtle/40"
                          : "border-ink-100 bg-canvas/50")
                      }
                    >
                      <GripVertical size={13} className="shrink-0 cursor-grab text-ink-400" />
                      <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{getTabLabel(key)}</span>
                      {isDefault && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] text-ink-500"
                          title="默认标签页受保护不可删除"
                        >
                          <Lock size={9} />
                          默认
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const curMode = userConfig.tabViewModes?.[key] ?? "grid3";
                          const nextMode: RebangView = curMode === "compact" ? "grid3" : "compact";
                          void setTabViewMode(key, nextMode);
                        }}
                        className="shrink-0 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-600 hover:border-brand-border hover:text-accent"
                        title="点击切换该标签页的默认展示方式（方块卡片 / 平铺列表）"
                      >
                        {(userConfig.tabViewModes?.[key] ?? "grid3") === "compact" ? "平铺" : "方块"}
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveTab(key, -1)}
                        className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-950 disabled:opacity-30"
                        title="前移"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === userConfig.tabOrder.length - 1}
                        onClick={() => moveTab(key, 1)}
                        className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-950 disabled:opacity-30"
                        title="后移"
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTabOrderOpen(false);
                          openManager("platforms", key);
                        }}
                        className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-accent"
                        title={`编辑「${getTabLabel(key)}」的平台与设置`}
                      >
                        <Edit3 size={12} />
                      </button>
                      {!isDefault && (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`确定删除自定义标签页「${getTabLabel(key)}」吗？`)) {
                              void deleteCustomTab(key);
                            }
                          }}
                          className="rounded p-1 text-ink-400 hover:bg-alert-subtle hover:text-alert"
                          title="删除自定义标签页"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        )}

        <button
          type="button"
          className="channel-scroll-control"
          title="向右查看更多标签页"
          onClick={() => channelRef.current?.scrollBy({ left: 180, behavior: "smooth" })}
        >
          <ChevronRight size={16} />
        </button>
      </div>

      {/* 粘性工具栏（完全复用 .feed-toolbar & .feed-view-switch） */}
      <div className="feed-toolbar">
        <details className="feed-rule-note">
          <summary aria-label="查看热榜说明">
            <span className="hidden sm:inline">
              全网实时热榜聚合 · 已加载 {okBoardCount}/{boards.length} 个平台 · 5 分钟服务端缓存
            </span>
            <span className="truncate sm:hidden">
              全网热榜 · {okBoardCount} 平台在线
            </span>
            <ChevronDown size={12} aria-hidden="true" />
          </summary>
          <p>
            内置 DailyHotApi 风格全网热榜与财经科技快讯聚合（微博、知乎、百度、抖音、头条、B站、掘金、36氪、少数派、IT之家、财联社、华尔街见闻、澎湃、腾讯新闻、GitHub 等 {catalog.length || 27} 个数据源），无需单独部署后端。
          </p>
        </details>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span className="font-mono text-[12px] whitespace-nowrap tabular-nums text-ink-500" aria-live="polite">
            {loading ? "加载中…" : `共 ${flatItems.length} 条`}
          </span>

          <div
            className="feed-view-switch"
            role="group"
            aria-label={`「${getTabLabel(category)}」视图切换`}
            title={`「${getTabLabel(category)}」独立视图设置（各 Tab 互不影响，自动保存）`}
          >
            <button
              type="button"
              data-view="grid3"
              aria-pressed={viewMode === "grid3"}
              onClick={() => void setTabViewMode(category, "grid3")}
              title="方块紧凑模式（每个源一个小方块 · 3列）"
            >
              <LayoutGrid size={13} />
              <span>方块3列</span>
            </button>
            <button
              type="button"
              data-view="grid2"
              aria-pressed={viewMode === "grid2"}
              onClick={() => void setTabViewMode(category, "grid2")}
              title="方块紧凑模式（每个源一个小方块 · 2列）"
            >
              <LayoutGrid size={13} />
              <span className="md:hidden">方块</span>
              <span className="hidden md:inline">方块2列</span>
            </button>
            <button
              type="button"
              data-view="compact"
              aria-pressed={viewMode === "compact"}
              onClick={() => void setTabViewMode(category, "compact")}
              title="平铺列表模式（全部内容平铺展示）"
            >
              <AlignJustify size={13} />
              <span>平铺列表</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchBoards(category, true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-surface-hover hover:text-ink-950 disabled:opacity-50"
            title="强制刷新当前分类全部热榜"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>

          <details className="feed-more">
            <summary aria-label="更多操作" title="更多操作">
              <MoreHorizontal size={16} aria-hidden="true" />
            </summary>
            <div className="feed-more-menu">
              <button type="button" disabled={unreadCount === 0} onClick={markAllVisibleRead}>
                当前全部标已读
              </button>
              <button type="button" disabled={readSet.size === 0} onClick={clearReadHistory}>
                清空已读记录
              </button>
            </div>
          </details>
        </div>
      </div>

      {/* 平台快选与筛选控制栏 */}
      <div className="feed-controls border-b border-ink-200 bg-surface px-3.5 py-2 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedPlatform}
            onChange={(e) => void selectPlatform(e.target.value)}
            aria-label="选择平台"
            className="rounded-md border border-ink-200 bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink-700 outline-none hover:border-ink-300 focus:border-accent"
          >
            <option value="all">全部平台（{activeCategoryPlatforms.length || boards.length}）</option>
            {activeCategoryPlatforms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.subtitle}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortMode)}
            aria-label="排序方式"
            className="rounded-md border border-ink-200 bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink-700 outline-none hover:border-ink-300 focus:border-accent"
          >
            <option value="rank">按榜位排序</option>
            <option value="hot">按热度从高到低</option>
            <option value="platform">按平台顺序</option>
          </select>

          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={
              "rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors " +
              (unreadOnly
                ? "border-brand-border bg-brand-subtle text-accent"
                : "border-ink-200 bg-canvas text-ink-700 hover:bg-canvas-subtle")
            }
          >
            未读
          </button>

          <button
            type="button"
            onClick={() => setWithHotOnly((v) => !v)}
            className={
              "rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors " +
              (withHotOnly
                ? "border-brand-border bg-brand-subtle text-accent"
                : "border-ink-200 bg-canvas text-ink-700 hover:bg-canvas-subtle")
            }
          >
            含热度值
          </button>

          {selectedPlatform !== "all" && (
            <button
              type="button"
              onClick={() => void refreshSinglePlatform(selectedPlatform)}
              disabled={refreshingIds[selectedPlatform]}
              className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-surface-hover disabled:opacity-50"
            >
              <RefreshCw size={12} className={refreshingIds[selectedPlatform] ? "animate-spin" : ""} />
              刷新单平台
            </button>
          )}

          {canManage && (selectedPlatform === "nga" || selectedPlatform.startsWith("nga:")) && (
            <button
              type="button"
              onClick={() => openManager("platforms", category, true)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[12px] font-medium text-amber-800 transition-colors hover:bg-amber-500/15"
            >
              <Plus size={12} />
              NGA 分区设置{(userConfig.subBoards ?? []).length > 0 ? ` (${(userConfig.subBoards ?? []).length})` : ""}
            </button>
          )}

          <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto">
            {onSearchChange && (
              <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none md:w-52">
                <Search
                  size={12}
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-400"
                />
                <input
                  type="text"
                  maxLength={200}
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      if (search) onSearchChange("");
                      else e.currentTarget.blur();
                    }
                  }}
                  aria-label="筛选当前热榜"
                  title="仅筛选当前热榜内容（支持空格多词，-词排除）"
                  placeholder={`搜「${getTabLabel(category)}」…`}
                  className="h-8 w-full rounded-md border border-ink-200 bg-canvas pr-6 pl-7 text-[12px] text-ink-950 transition-colors outline-none placeholder:text-ink-400 focus:border-accent focus:bg-surface"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => onSearchChange("")}
                    className="feed-search-clear absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                    title="清空当前热榜搜索"
                    aria-label="清空当前热榜搜索"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            )}
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => openManager("platforms", category)}
                  className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:border-brand-border hover:bg-brand-subtle hover:text-accent"
                >
                  <SlidersHorizontal size={12} />
                  {currentCustomTab ? `编辑「${currentCustomTab.name}」` : "管理标签与平台"}
                </button>
                {canManageCustomSources && (
                  <button
                    type="button"
                    onClick={() => openManager("custom", category)}
                    className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[12px] font-medium text-on-solid transition-colors hover:bg-solid-hover"
                  >
                    <Plus size={12} />
                    添加 API 源
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* 平台胶囊快捷切换行 */}
        {activeCategoryPlatforms.length > 0 && (
          <div className="no-scrollbar mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedPlatform("all")}
              className={
                "shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                (selectedPlatform === "all"
                  ? "border-brand-border bg-brand-subtle text-accent"
                  : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
              }
            >
              全部
            </button>
            {activeCategoryPlatforms.map((p) => {
              const active = selectedPlatform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => void selectPlatform(p.id)}
                  className={
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                    (active
                      ? "border-brand-border bg-brand-subtle text-accent"
                      : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
                  {p.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 错误提示 */}
      {error && (
        <div className="mx-3.5 mt-3 rounded-lg border border-alert-border bg-alert-subtle px-4 py-3 text-[12px] text-alert sm:mx-6">
          加载热榜失败：{error}
          <button type="button" onClick={() => void fetchBoards(category, true)} className="ml-2 font-medium underline">
            重试
          </button>
        </div>
      )}

      {/* 初次加载占位 & 「我的」或自定义 Tab 空状态 */}
      {((category === "mine" && userConfig.favoritePlatforms.length === 0) ||
        (currentCustomTab && currentCustomTab.platforms.length === 0)) &&
      !loading ? (
        <div className="mx-3.5 my-6 rounded-xl border border-dashed border-ink-200 bg-surface px-6 py-10 text-center sm:mx-6">
          <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-brand-subtle text-accent">
            <Star size={18} />
          </div>
          {canManage ? (
            <>
              <h3 className="text-[15px] font-semibold text-ink-950">
                {currentCustomTab ? `为「${currentCustomTab.name}」添加平台` : "打造你的专属热榜页"}
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-ink-500">
                {canManageCustomSources
                  ? `在「${getTabLabel(category)}」里添加你常看的平台，或填写任意 JSON / RSS 接口地址接入自定义数据源，卡片可直接拖拽调整展示顺序。`
                  : `在「${getTabLabel(category)}」里添加你常看的平台与 NGA 细分版块，配置仅保存在你当前账号下，卡片可直接拖拽调整展示顺序。`}
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openManager("platforms", category)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-4 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
                >
                  <SlidersHorizontal size={13} />
                  挑选平台加入本页
                </button>
                {canManageCustomSources && (
                  <button
                    type="button"
                    onClick={() => openManager("custom", category)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-4 py-2 text-[12px] font-medium text-ink-800 hover:bg-surface-hover"
                  >
                    <Plus size={13} />
                    添加自定义 API 数据源
                  </button>
                )}
              </div>

              {catalog.length > 0 && (
                <div className="mx-auto mt-6 max-w-xl border-t border-ink-100 pt-5">
                  <div className="mb-2.5 text-[11px] font-medium text-ink-400">热门平台一键添加</div>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {QUICK_PICK_IDS.map((pid) => {
                      const p = catalog.find((c) => c.id === pid);
                      if (!p) return null;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void addPlatformToCurrentTab(p.id, p.name)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-canvas px-3 py-1 text-[12px] font-medium text-ink-700 transition-colors hover:border-brand-border hover:bg-brand-subtle hover:text-accent"
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
                          <span>{p.name}</span>
                          <Plus size={11} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <h3 className="text-[15px] font-semibold text-ink-950">
                「{getTabLabel(category)}」暂未配置平台
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-ink-500">
                {onRequestLogin
                  ? "登录后即可独立保存专属热榜标签页与平台排序；或先切换到「全部平台」查看实时热榜。"
                  : "可以切换到「全部平台」查看全网实时热榜聚合内容。"}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {onRequestLogin && (
                  <button
                    type="button"
                    onClick={onRequestLogin}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-4 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
                  >
                    登录后自定义我的热榜
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    userPickedCategoryRef.current = true;
                    setCategory("all");
                  }}
                  className={
                    onRequestLogin
                      ? "inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-4 py-2 text-[12px] font-medium text-ink-800 hover:bg-surface-hover"
                      : "inline-flex items-center gap-1.5 rounded-lg bg-solid px-4 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
                  }
                >
                  查看全部平台
                </button>
              </div>
            </>
          )}
        </div>
      ) : loading && boards.length === 0 ? (
        <div className="flex items-center justify-center gap-2 px-6 py-20 text-[13px] text-ink-500">
          <Loader2 size={15} className="animate-spin text-accent" />
          正在并发聚合全网热榜数据…
        </div>
      ) : viewMode === "compact" ? (
        /* 模式 A：高密度列表流（与资源流 CompactRow 完全同风格） */
        <div className="list-enter">
          {flatItems.length === 0 ? (
            <div className="px-6 py-20 text-center text-[13px] text-ink-500">
              当前筛选条件下暂无热榜条目
            </div>
          ) : (
            flatItems.map((item) => {
              const read = readSet.has(item.uid);
              const hotLabel = formatHotDisplay(item.hot);
              return (
                <div
                  key={item.uid}
                  data-read={read}
                  onClick={() => {
                    setDetail(item);
                    markRead(item.uid);
                  }}
                  className={
                    "resource-row group grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 border-b border-ink-100 py-3 pr-3 pl-3 transition-colors last:border-b-0 sm:flex sm:items-center sm:gap-x-3 sm:gap-y-0 sm:py-3 sm:pr-5 sm:pl-5 " +
                    (detail?.uid === item.uid ? "bg-surface-hover " : "hover:bg-surface-hover ") +
                    (!read && item.rank <= 3 ? "shadow-[inset_2px_0_0_0_var(--color-deal)] " : "")
                  }
                >
                  <div className="flex shrink-0 items-center gap-2 pt-0.5 sm:pt-0">
                    <span
                      className={
                        "h-[7px] w-[7px] rounded-full " +
                        (read ? "border border-ink-300 bg-transparent" : "bg-accent-solid")
                      }
                      title={read ? "已读" : "未读"}
                    />
                    <span
                      className={
                        "w-6 text-right font-mono text-[12px] font-semibold tabular-nums " +
                        (item.rank <= 3 ? "text-deal" : item.rank <= 10 ? "text-ink-700" : "text-ink-400")
                      }
                    >
                      {item.rank}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetail(item);
                          markRead(item.uid);
                        }}
                        className="row-title text-left [overflow-wrap:anywhere] text-[14px] leading-snug font-medium text-ink-950 transition-colors group-hover:text-accent"
                      >
                        {item.title}
                      </button>
                      {hotLabel && (
                        <span className={"shrink-0 text-[12px] font-semibold " + (item.rank <= 3 ? "text-deal" : "text-code")}>
                          {hotLabel}
                        </span>
                      )}
                      <span className="shrink-0 rounded bg-brand-subtle px-1.5 py-0.5 text-[11px] font-medium text-accent">
                        {item.boardName}
                      </span>
                    </div>

                    <div className="row-meta mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-ink-500">
                      <span className="inline-flex items-center gap-1.5 font-medium text-ink-700">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.boardColor }} />
                        {item.boardName}
                      </span>
                      <span aria-hidden="true" className="text-ink-300">·</span>
                      <span>榜位 #{item.rank}</span>
                      {item.author && (
                        <>
                          <span aria-hidden="true" className="text-ink-300">·</span>
                          <span className="truncate">{item.author}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-ink-300 sm:hidden">·</span>
                      <span className="shrink-0 tabular-nums text-ink-400 sm:hidden">
                        {timeAgo(item.timestamp ?? item.boardUpdatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1 sm:w-auto sm:shrink-0" onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions ml-auto flex shrink-0 items-center gap-0.5 sm:ml-1">
                      <span className="flex items-center gap-0.5 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => toggleRead(item.uid)}
                          className="rounded-md p-2 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900 sm:p-1.5"
                          title={read ? "标为未读" : "标为已读"}
                        >
                          <Eye size={14} />
                        </button>
                      </span>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        onClick={() => markRead(item.uid)}
                        className="rounded-md p-2 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-950 sm:p-1.5"
                        title="新标签打开原帖"
                      >
                        <ArrowUpRight size={15} />
                      </a>
                    </div>
                    <span className="hidden w-[72px] shrink-0 whitespace-nowrap text-right font-mono text-[12px] tabular-nums text-ink-400 sm:inline-block">
                      {timeAgo(item.timestamp ?? item.boardUpdatedAt)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* 模式 B：2列 / 3列 平台聚合方块卡片看板（Radar .panel 风格） */
        <div
          className={
            "list-enter grid grid-cols-1 gap-3.5 px-3.5 py-3.5 sm:px-6 sm:py-4 " +
            (viewMode === "grid3" ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2")
          }
        >
          {filteredBoards.map((board) => {
            const canDragBoard = canManage && selectedPlatform === "all" && filteredBoards.length > 1;
            const isBoardDragging = draggingBoardId === board.id;
            const isBoardDragOver = dragOverBoardId === board.id && draggingBoardId !== null && draggingBoardId !== board.id;
            return (
              <article
                key={board.id}
                draggable={canDragBoard}
                onDragStart={(e) => {
                  if (!canDragBoard) return;
                  setDraggingBoardId(board.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", `board:${board.id}`);
                }}
                onDragOver={(e) => {
                  if (!draggingBoardId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverBoardId !== board.id) setDragOverBoardId(board.id);
                }}
                onDragLeave={() => {
                  if (dragOverBoardId === board.id) setDragOverBoardId(null);
                }}
                onDrop={(e) => {
                  if (!draggingBoardId) return;
                  e.preventDefault();
                  void handleBoardDrop(board.id);
                }}
                onDragEnd={() => {
                  setDraggingBoardId(null);
                  setDragOverBoardId(null);
                }}
                className={
                  "panel flex flex-col overflow-hidden transition-all hover:border-ink-300 hover:shadow-sm " +
                  (isBoardDragging ? "opacity-50 " : "") +
                  (isBoardDragOver ? "ring-2 ring-accent " : "")
                }
              >
                <div className="flex items-center justify-between gap-2 border-b border-ink-100 bg-canvas/60 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {canDragBoard && (
                      <span
                        className="shrink-0 cursor-grab text-ink-300 hover:text-ink-600"
                        title="按住拖动可调整平台显示顺序"
                      >
                        <GripVertical size={13} />
                      </span>
                    )}
                    <a
                      href={board.link}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="flex min-w-0 items-center gap-2 hover:text-accent"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: board.color }} />
                      <span className="truncate text-[14px] font-semibold text-ink-950">{board.name}</span>
                      <span className="hidden truncate text-[11px] text-ink-400 sm:inline">{board.subtitle}</span>
                    </a>
                  </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-accent">
                    {board.flatItems.length}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-ink-400">
                    {timeAgo(board.updatedAt)}
                  </span>
                  {canManage && (board.id === "nga" || board.parentId === "nga") && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openManager("platforms", category, true);
                      }}
                      className="inline-flex h-6 items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/20"
                      title="设置 NGA 细分分区"
                    >
                      <Plus size={10} />
                      <span>分区</span>
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void toggleFavoritePlatform(board.id, board.name)}
                      className={
                        "inline-flex h-6 w-6 items-center justify-center rounded border transition-colors " +
                        (favoriteSet.has(board.id)
                          ? "border-brand-border bg-brand-subtle text-accent"
                          : "border-ink-200 bg-surface text-ink-400 hover:bg-surface-hover hover:text-ink-900")
                      }
                      title={favoriteSet.has(board.id) ? "已在「我的」中（点击移出）" : "加入「我的」"}
                    >
                      <Star size={11} className={favoriteSet.has(board.id) ? "fill-current" : ""} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={refreshingIds[board.id]}
                    onClick={() => void refreshSinglePlatform(board.id)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-ink-200 bg-surface text-ink-500 transition-colors hover:bg-surface-hover hover:text-ink-950 disabled:opacity-50"
                    title={`刷新${board.name}`}
                  >
                    <RefreshCw size={11} className={refreshingIds[board.id] ? "animate-spin text-accent" : ""} />
                  </button>
                </div>
              </div>

              <div className="max-h-[430px] flex-1 divide-y divide-ink-100 overflow-y-auto px-2 py-1">
                {board.error && board.flatItems.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-3 py-10 text-center text-[12px] text-ink-500">
                    <span>暂不可达（{board.error}）</span>
                    <button
                      type="button"
                      onClick={() => void refreshSinglePlatform(board.id)}
                      className="rounded border border-ink-200 px-2.5 py-1 text-[11px] text-ink-700 hover:bg-surface-hover"
                    >
                      重试
                    </button>
                  </div>
                ) : board.flatItems.length === 0 ? (
                  <div className="py-10 text-center text-[12px] text-ink-400">暂无匹配数据</div>
                ) : (
                  board.flatItems.map((item) => {
                    const read = readSet.has(item.uid);
                    const hotLabel = formatHotDisplay(item.hot);
                    return (
                      <div
                        key={item.uid}
                        onClick={() => {
                          setDetail(item);
                          markRead(item.uid);
                        }}
                        className={
                          "group flex cursor-pointer items-start gap-2 rounded-md px-2 py-2 transition-colors " +
                          (detail?.uid === item.uid ? "bg-surface-hover" : "hover:bg-surface-hover")
                        }
                      >
                        <span
                          className={
                            "mt-0.5 w-5 shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums " +
                            (item.rank <= 3 ? "text-deal" : item.rank <= 10 ? "text-ink-700" : "text-ink-400")
                          }
                        >
                          {item.rank}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetail(item);
                            markRead(item.uid);
                          }}
                          className={
                            "min-w-0 flex-1 text-left text-[13px] leading-snug transition-colors group-hover:text-accent " +
                            (read ? "text-ink-500" : "font-medium text-ink-900")
                          }
                        >
                          {item.title}
                        </button>
                        {hotLabel && (
                          <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-ink-400">
                            {hotLabel}
                          </span>
                        )}
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          onClick={(e) => {
                            e.stopPropagation();
                            markRead(item.uid);
                          }}
                          className="mt-0.5 shrink-0 rounded p-0.5 text-ink-400 opacity-0 transition-opacity hover:bg-ink-100 hover:text-ink-950 group-hover:opacity-100 focus:opacity-100"
                          title="新标签打开原帖"
                        >
                          <ArrowUpRight size={13} />
                        </a>
                      </div>
                    );
                  })
                )}
              </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 右侧滑出详情抽屉（与 freebie-radar ItemDetailDrawer 一致） */}
      {detail && (
        <div
          className="backdrop-enter fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-[1px]"
          onClick={() => setDetail(null)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="热榜详情"
            className="drawer-enter drawer-shadow flex h-full w-full flex-col border-ink-200 bg-surface sm:max-w-[660px] sm:border-l"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3 sm:px-5 sm:py-3.5">
              <div className="flex items-center gap-2">
                <div className="flex items-center rounded-lg border border-ink-200 bg-surface">
                  <button
                    type="button"
                    disabled={detailIndex <= 0}
                    onClick={() => {
                      const prev = flatItems[detailIndex - 1];
                      if (prev) {
                        setDetail(prev);
                        markRead(prev.uid);
                      }
                    }}
                    className="-mr-px rounded-l-lg p-1.5 text-ink-600 hover:bg-ink-100 disabled:text-ink-300"
                    title="上一条 (↑)"
                  >
                    <ChevronUp size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={detailIndex < 0 || detailIndex >= flatItems.length - 1}
                    onClick={() => {
                      const next = flatItems[detailIndex + 1];
                      if (next) {
                        setDetail(next);
                        markRead(next.uid);
                      }
                    }}
                    className="rounded-r-lg border-l border-ink-200 p-1.5 text-ink-600 hover:bg-ink-100 disabled:text-ink-300"
                    title="下一条 (↓)"
                  >
                    <ChevronDown size={16} />
                  </button>
                </div>
                <span className="text-[12px] text-ink-500">{detail.boardName}</span>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                title="关闭 (Esc)"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
              {(() => {
                const topCover = detail.cover || previewState.image;
                const alreadyInBlocks = Boolean(
                  topCover &&
                    previewState.contentBlocks?.some((b) => b.type === "image" && b.url === topCover),
                );
                if (!topCover || coverBroken || alreadyInBlocks) return null;
                return (
                  <div className="w-full overflow-hidden rounded-lg border border-ink-100 bg-ink-100/50">
                    <img
                      src={topCover}
                      alt=""
                      referrerPolicy="no-referrer"
                      onClick={() => setLightboxImg(topCover)}
                      onError={() => setCoverBroken(true)}
                      className="max-h-[340px] w-full cursor-zoom-in object-cover"
                    />
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="rounded bg-brand-subtle px-2 py-0.5 font-medium text-accent">
                  {detail.boardName}
                </span>
                <span
                  className={
                    "rounded px-2 py-0.5 font-mono font-medium " +
                    (detail.rank <= 3 ? "bg-deal-subtle text-deal" : "bg-ink-100 text-ink-700")
                  }
                >
                  排名 #{detail.rank}
                </span>
                {formatHotDisplay(detail.hot) && (
                  <span className="rounded bg-code-subtle px-2 py-0.5 font-mono font-medium text-code">
                    热度 {formatHotDisplay(detail.hot)}
                  </span>
                )}
              </div>

              <h2 className="text-[17px] leading-snug font-semibold text-ink-950">{detail.title}</h2>

              {previewState.stats && previewState.stats.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {previewState.stats.map((st, idx) => (
                    <span
                      key={idx}
                      className="rounded border border-ink-200 bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-600"
                    >
                      {st}
                    </span>
                  ))}
                </div>
              )}

              {(detail.desc || previewState.summary) && (
                <div>
                  <div className="mb-1 text-[12px] font-medium text-ink-500">摘要</div>
                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-700">
                    {detail.desc || previewState.summary}
                  </p>
                </div>
              )}

              {previewState.loading ? (
                <div className="flex items-center gap-2 rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-3 text-[12px] text-ink-500">
                  <Loader2 size={13} className="animate-spin text-accent" />
                  正在加载原文内容与相关报道…
                </div>
              ) : (
                <>
                  {((previewState.contentBlocks && previewState.contentBlocks.length > 0) ||
                    (previewState.content && previewState.content !== (detail.desc || previewState.summary))) && (
                    <div className="rounded-lg border border-ink-200 bg-surface-hover p-3.5">
                      <div className="mb-2 text-[12px] font-medium text-ink-500">正文内容</div>
                      {renderPreviewBlocks(
                        previewState.contentBlocks,
                        previewState.content,
                        previewState.contentBlocks?.length
                          ? undefined
                          : previewState.images && previewState.images.length > 1
                            ? previewState.images.slice(1)
                            : undefined,
                        "text-[13px]",
                      )}
                    </div>
                  )}

                  {!(previewState.contentBlocks && previewState.contentBlocks.length > 0) &&
                    !(previewState.content && previewState.content !== (detail.desc || previewState.summary)) &&
                    previewState.images &&
                    previewState.images.length > 1 && (
                      <div className="grid grid-cols-2 gap-2">
                        {previewState.images.slice(1).map((imgUrl, idx) => (
                          <img
                            key={idx}
                            src={imgUrl}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onClick={() => setLightboxImg(imgUrl)}
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                            className="aspect-[4/3] w-full cursor-zoom-in rounded-lg border border-ink-100 bg-ink-100 object-cover"
                          />
                        ))}
                      </div>
                    )}

                  {previewState.replies && previewState.replies.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-medium text-ink-500">
                          {previewState.repliesTitle || "热门回复"}（已加载 {visibleReplies.length}
                          {previewState.totalReplies && !onlyAuthorReplies
                            ? ` / 共 ${previewState.totalReplies}`
                            : ""}{" "}
                          条）
                        </div>
                        {hasAuthorReplies && (
                          <button
                            type="button"
                            onClick={() => setOnlyAuthorReplies((v) => !v)}
                            className={
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                              (onlyAuthorReplies
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover")
                            }
                          >
                            {onlyAuthorReplies ? "已筛选：仅看楼主" : "仅看楼主"}
                          </button>
                        )}
                      </div>
                      <div className="space-y-3">
                        {visibleReplies.map((rep, idx) => (
                          <div
                            key={rep.pid || `${rep.lou ?? idx}-${idx}`}
                            id={rep.pid ? `rebang-reply-${rep.pid}` : undefined}
                            className="rounded-lg border border-ink-200/80 bg-canvas/60 px-3.5 py-3 text-[12px] transition-shadow"
                          >
                            <div className="mb-2 flex items-center justify-between gap-2 border-b border-ink-100 pb-1.5 text-[11px] text-ink-400">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-ink-800">
                                  {rep.lou !== undefined ? `#${rep.lou} ` : ""}
                                  {rep.author}
                                </span>
                                {rep.isAuthor && (
                                  <span className="rounded bg-brand-subtle px-1.5 py-0.2 text-[10px] font-medium text-accent">
                                    楼主
                                  </span>
                                )}
                              </div>
                              {rep.date && <span className="font-mono">{rep.date}</span>}
                            </div>
                            {renderPreviewBlocks(rep.blocks, rep.content, rep.images, "text-[12.5px]")}
                          </div>
                        ))}
                      </div>
                      {(previewState.page ?? 1) < (previewState.totalPage ?? 1) && (
                        <button
                          type="button"
                          disabled={loadingMoreReplies}
                          onClick={() => void loadNextPreviewPage()}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-700 hover:bg-surface-hover disabled:opacity-50"
                        >
                          {loadingMoreReplies ? (
                            <>
                              <Loader2 size={13} className="animate-spin text-accent" />
                              正在加载第 {(previewState.page ?? 1) + 1} 页…
                            </>
                          ) : (
                            <>
                              加载下一页回复（第 {previewState.page ?? 1} / {previewState.totalPage} 页）
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {previewState.relatedNews && previewState.relatedNews.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[12px] font-medium text-ink-500">
                        热点相关报道（{previewState.relatedNews.length} 条）
                      </div>
                      <div className="space-y-2">
                        {previewState.relatedNews.map((news, idx) => (
                          <a
                            key={idx}
                            href={news.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="block rounded-lg border border-ink-200 bg-canvas/50 p-3 transition-colors hover:border-brand-border hover:bg-surface-hover"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-[13px] leading-snug font-medium text-ink-950">
                                {news.title}
                              </div>
                              <ArrowUpRight size={13} className="mt-0.5 shrink-0 text-ink-400" />
                            </div>
                            {news.abstract && (
                              <p className="mt-1.5 line-clamp-3 text-[12px] leading-relaxed text-ink-600">
                                {news.abstract}
                              </p>
                            )}
                            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-400">
                              {news.source && <span className="font-medium text-ink-600">{news.source}</span>}
                              {news.time && <span className="font-mono">{news.time}</span>}
                            </div>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {!detail.desc &&
                    !previewState.summary &&
                    !previewState.content &&
                    !(previewState.replies?.length) &&
                    !(previewState.relatedNews?.length) && (
                      <div className="rounded-lg border border-ink-200 bg-surface-hover px-3.5 py-2.5 text-[12px] text-ink-500">
                        该来源暂未获取到更多正文，可点击下方「打开原帖」直接查看。
                      </div>
                    )}
                </>
              )}

              <div className="grid grid-cols-2 gap-3 rounded-lg border border-ink-200 bg-surface-hover p-3.5 text-[12px]">
                <div>
                  <div className="text-ink-400">数据源</div>
                  <div className="mt-0.5 font-medium text-ink-900">{detail.boardName}</div>
                </div>
                <div>
                  <div className="text-ink-400">当前榜位</div>
                  <div className="mt-0.5 font-mono font-medium text-ink-900">#{detail.rank}</div>
                </div>
                <div>
                  <div className="text-ink-400">作者 / 标签</div>
                  <div className="mt-0.5 truncate text-ink-900">{detail.author || "—"}</div>
                </div>
                <div>
                  <div className="text-ink-400">同步时间</div>
                  <div className="mt-0.5 font-mono text-ink-900">
                    {timeAgo(detail.timestamp ?? detail.boardUpdatedAt)}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-ink-200 bg-surface px-4 py-3 sm:px-5">
              <a
                href={detail.url}
                target="_blank"
                rel="noreferrer noopener"
                onClick={() => markRead(detail.uid)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-solid px-3.5 py-2 text-[13px] font-medium text-on-solid hover:bg-solid-hover"
              >
                打开原帖
                <ArrowUpRight size={14} />
              </a>
              <button
                type="button"
                onClick={() => toggleRead(detail.uid)}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-700 hover:bg-surface-hover"
              >
                {readSet.has(detail.uid) ? "标未读" : "标已读"}
              </button>
              <button
                type="button"
                onClick={() => void copyLink(detail.url)}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-700 hover:bg-surface-hover"
              >
                <Copy size={13} />
                复制
              </button>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-600 hover:bg-surface-hover"
              >
                关闭
              </button>
            </div>
          </aside>
        </div>
      )}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/80 p-4 backdrop-blur-[2px]"
          onClick={() => setLightboxImg(null)}
        >
          <div className="mb-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <a
              href={lightboxImg}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[12px] font-medium text-white hover:bg-white/25"
            >
              打开原图
              <ArrowUpRight size={13} />
            </a>
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[12px] font-medium text-white hover:bg-white/25"
            >
              <X size={13} />
              关闭 (Esc)
            </button>
          </div>
          <img
            src={lightboxImg}
            alt=""
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}
      {canManage && (
        <RebangMineManager
          key={`${managerOpen ? "open" : "closed"}-${managerSection}-${managerTabId}-${managerExpandNga ? "nga" : "std"}`}
          open={managerOpen}
          initialSection={canManageCustomSources ? managerSection : "platforms"}
          initialTabId={managerTabId}
          ngaOnly={managerExpandNga}
          canManageCustomSources={canManageCustomSources}
          catalog={catalog}
          providers={providers}
          config={userConfig}
          onClose={() => setManagerOpen(false)}
          onUpdateFavorites={updateFavorites}
          onUpdateAllOrder={updateAllOrder}
          onUpdateCustomTab={updateCustomTab}
          onCreateCustomTab={createCustomTab}
          onDeleteCustomTab={deleteCustomTab}
          onConfigChanged={handleConfigChanged}
          onNotify={onNotify}
        />
      )}
    </>
  );
}
