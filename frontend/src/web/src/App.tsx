import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlignJustify,
  ArrowUpDown,
  Bell,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  Filter,
  Link2,
  LayoutGrid,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  ShieldBan,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  FolderOpen,
  Wrench,
  X,
  Zap,
  Code,
  CheckCheck,
  Flame,
  Globe,
  Newspaper,
  TrendingUp,
  MapPin,
  User,
  Globe2,
  Github,
  BookOpen,
  MoreHorizontal,
  LogOut,
  Flag,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { CompactRow, ItemCard, ItemDetailDrawer, QuickBlockModal } from "./components/ItemView.tsx";
import { AdminGate } from "./components/AdminGate.tsx";
import { LangSwitch } from "./components/LangSwitch.tsx";
import { ThemeSwitch } from "./components/ThemeSwitch.tsx";
import { WorkspaceScopeBar } from "./components/WorkspaceScope.tsx";
import { FeedViewSwitch } from "./components/FeedViewSwitch.tsx";
import { SearchPage } from "./components/SearchPage.tsx";
import { FeedToolbar } from "./components/FeedToolbar.tsx";
import { ActiveFilters, type FilterKey } from "./components/ActiveFilters.tsx";
import { SourcePanel } from "./components/SourcePanel.tsx";
import { ADMIN_AUTH_EVENT, clearToken, getToken } from "./lib/auth.ts";
import { t } from "./lib/i18n.ts";
import { DEFAULT_FEED_STATE, buildFeedQuery, buildStatsQuery, countAdditionalFilters, feedPolicyLabels, readFeedState, writeFeedSearch, type FeedState } from "./lib/feedQuery.ts";
import { configurationBase, configurationScope, readSearchState, readTab, readWorkspaceScope, searchUrl, tabUrl, type Tab, type WorkspaceScope } from "./lib/navigation.ts";
import {
  guestAddBlock,
  guestBatch,
  guestBlocks,
  guestPatch,
  importGuestToAccount,
  selectGuestItems,
  readGuest,
  useBootstrap,
  type GuestState,
} from "./lib/session.ts";
import { AuthModal } from "./components/AuthModal.tsx";
import { AccountMenu } from "./components/AccountMenu.tsx";
import { AiModelPicker } from "./components/AiModelPicker.tsx";
import { Dialog } from "./components/Dialog.tsx";
import { WelcomeModal } from "./components/WelcomeModal.tsx";
import { RssModal } from "./components/RssModal.tsx";
import { GlobalSearchModal } from "./components/GlobalSearchModal.tsx";
import { KIND_LABEL, KIND_ORDER, OBTAIN_HINT, OBTAIN_LABEL, SOURCE_GROUPS, categoriesForPreset, categoryLabelForPreset, channelExcluded, formatInterval, groupOfSource } from "./lib/sources.ts";
import { DEAL_CHANNELS, DEAL_PLATFORMS, type DealChannel, type DealPlatform } from "../../shared/deal-facets.ts";

// 管理区 / 次要 Tab 的大面板按需加载：首屏只发资源流真正要用的代码
const DigestPanel = lazy(async () => ({ default: (await import("./components/DigestPanel.tsx")).DigestPanel }));
const HotPanel = lazy(async () => ({ default: (await import("./components/HotPanel.tsx")).HotPanel }));
const RebangPanel = lazy(async () => ({ default: (await import("./components/RebangPanel.tsx")).RebangPanel }));
const RulesPanel = lazy(async () => ({ default: (await import("./components/RulesPanel.tsx")).RulesPanel }));
const PushPanel = lazy(async () => ({ default: (await import("./components/PushPanel.tsx")).PushPanel }));
const AiPanel = lazy(async () => ({ default: (await import("./components/AiPanel.tsx")).AiPanel }));
const AffiliatePanel = lazy(async () => ({ default: (await import("./components/AffiliatePanel.tsx")).AffiliatePanel }));
const OpsPanel = lazy(async () => ({ default: (await import("./components/OpsPanel.tsx")).OpsPanel }));
const SiteAdminPanel = lazy(async () => ({ default: (await import("./components/SiteAdminPanel.tsx")).SiteAdminPanel }));
const UserPushPanel = lazy(async () => ({ default: (await import("./components/UserPushPanel.tsx")).UserPushPanel }));
import type {
  AiFailoverNotice,
  BlockPreset,
  BlockRule,
  HotReport,
  HotScope,
  Item,
  PushLogItem,
  AiPayload,
  PushPayload,
  PushPreview,
  PushSettings,
  Run,
  Source,
  Stats,
  Subscription,
} from "./types.ts";

const SOURCE_LABEL: Record<string, string> = {
  "linuxdo-welfare": t("LINUX DO · 福利羊毛"),
  "linuxdo-resource": t("LINUX DO · 资源荟萃"),
  "v2ex-free": t("V2EX · 免费赠送"),
  "github-free-for-dev": "GitHub · free-for-dev",
  "rss-fuliba": t("福利吧"),
  "rss-52pojie": t("吾爱破解"),
  "rss-smzdm": t("什么值得买"),
  "zhihu-search": t("知乎 · 福利搜索"),
  "xhs-search": t("小红书 · 福利搜索"),
  "xiaoheihe-search": t("小黑盒 · 福利搜索"),
  "tg-channels": t("Telegram 频道"),
  gamerpower: t("GamerPower · 免费游戏"),
  "epic-free": t("Epic Games · 喜加一"),
  "rss-reddit-freegames": "Reddit · FreeGameFindings",
  "rss-reddit-efreebies": "Reddit · eFreebies",
  "rss-reddit-gamedeals": "Reddit · GameDeals",
  "rss-slickdeals": "Slickdeals",
  "rss-heyitsfree": "HeyItsFree",
  "rss-keylol": t("其乐 Keylol"),
  "openrouter-free": t("OpenRouter · 新免费大模型"),
  "gamerpower-loot": t("GamerPower · 免费礼包与 Key"),
  "rss-itch-free": t("itch.io · 100% 限免游戏"),
  "rss-freesteamkeys": t("FreeSteamKeys · Steam 限免"),
  "rss-ghxi": t("果核剥壳 · 免费软件"),
  "xianbao-fun": t("线报酷 · 实物福利"),
  "zhetaoke-qun": t("折淘客群 · QQ/微信线报"),
};

let SOURCE_NAMES: Record<string, string> = { ...SOURCE_LABEL };
const sourceName = (id: string) => SOURCE_NAMES[id] ?? SOURCE_LABEL[id] ?? id;


const API_SWR_CACHE = new Map<string, unknown>();
const API_SWR_CACHE_MAX = 48;

function setApiSwrCache(key: string, value: unknown) {
  if (!key) return;
  if (API_SWR_CACHE.has(key)) API_SWR_CACHE.delete(key);
  API_SWR_CACHE.set(key, value);
  while (API_SWR_CACHE.size > API_SWR_CACHE_MAX) {
    const oldest = API_SWR_CACHE.keys().next().value;
    if (oldest !== undefined) API_SWR_CACHE.delete(oldest);
    else break;
  }
}

function clearApiSwrCache() {
  API_SWR_CACHE.clear();
}

function useApi<T>(url: string | null, scope = ""): {
  data: T | null;
  loading: boolean;
  isStale: boolean;
  error: string | null;
  reload: () => void;
  update: (updater: (current: T | null) => T | null) => void;
} {
  const key = url ? `${scope}::${url}` : "";
  const cached = key && API_SWR_CACHE.has(key) ? (API_SWR_CACHE.get(key) as T) : undefined;
  const [data, setData] = useState<T | null>(() => (cached !== undefined ? cached : null));
  const [fetching, setFetching] = useState(Boolean(url));
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [loadedKey, setLoadedKey] = useState(() => (cached !== undefined ? key : ""));
  const [loadedScope, setLoadedScope] = useState(() => (cached !== undefined ? scope : ""));

  const update = useCallback(
    (updater: (current: T | null) => T | null) => {
      setData((prev) => {
        const next = updater(prev);
        if (key && next !== null) setApiSwrCache(key, next);
        return next;
      });
      setLoadedKey(key);
      setLoadedScope(scope);
    },
    [key, scope],
  );

  const reload = useCallback(() => {
    if (key) API_SWR_CACHE.delete(key);
    setNonce((n) => n + 1);
  }, [key]);

  useEffect(() => {
    if (!url) {
      setError(null);
      setFetching(false);
      return;
    }
    const ac = new AbortController();
    setFetching(true);
    fetch(url, { signal: ac.signal, cache: nonce > 0 ? "no-cache" : "default" })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `${r.status} ${r.statusText}`);
        }
        return (await r.json()) as T;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setApiSwrCache(key, d);
        setData(d);
        setLoadedKey(key);
        setLoadedScope(scope);
        setError(null);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setLoadedKey(key);
        setLoadedScope(scope);
        setError(String(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) setFetching(false);
      });
    return () => ac.abort();
  }, [url, nonce, key, scope]);

  // 同一身份 scope 下切换 Tab 保留上一屏数据或直接命中 SWR 缓存，避免清零触发骨架屏闪烁与布局抖动；
  // 一旦身份 scope 变化（登录/登出/切换管理员），立刻隔离清空，绝不跨身份泄露旧数据。
  const effectiveData: T | null = !url
    ? null
    : loadedKey === key
      ? data
      : cached !== undefined
        ? cached
        : loadedScope === scope
          ? data
          : null;
  const isStale = Boolean(url) && loadedKey !== key && cached === undefined && effectiveData !== null;
  const isLoading = Boolean(url) && (fetching || (loadedKey !== key && cached === undefined));
  const effectiveError = url && loadedKey === key ? error : null;

  return { data: effectiveData, loading: isLoading, isStale, error: effectiveError, reload, update };
}

function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="status" aria-live="polite" className="toast-enter fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-ink-700 bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid shadow-lg">
      <Bell size={14} className="text-ink-300" />
      {message}
    </div>
  );
}

type Preset = { key: string; label: string; icon: typeof Sparkles };

const PRIMARY_CHANNELS: Preset[] = [
  { key: "verified", label: t("真福利"), icon: Sparkles },
  { key: "offline", label: t("实物福利"), icon: MapPin },
  { key: "news", label: t("重要新闻"), icon: Newspaper },
  { key: "opensource", label: t("开源项目"), icon: Code },
  { key: "deal", label: t("黑五/好价"), icon: Flame },
  { key: "info", label: t("行业资讯"), icon: TrendingUp },
  { key: "pan", label: t("网盘/网课"), icon: FolderOpen },
];


const SECONDARY_VIEWS: Preset[] = [
  { key: "codes", label: t("含兑换码"), icon: Zap },
  { key: "urgent", label: t("今日截止"), icon: Bell },
  { key: "starred", label: t("我的收藏"), icon: Check },
  { key: "all", label: t("全部收录"), icon: AlignJustify },
  { key: "hidden", label: t("已关闭"), icon: EyeOff },
  // 待复核：AI 判成福利但证据里没有可领取对象，公开站看不到，只有管理员能处理
  { key: "review", label: t("待复核"), icon: Flag },
];

const OFFLINE_TIER_PREF_KEY = "radar_offline_tier_pref_v1";

function readOfflineTierPref(scope: string): "kept" | "high" | "urgent" {
  try {
    const v = localStorage.getItem(`${OFFLINE_TIER_PREF_KEY}:${scope}`);
    if (v === "all") return "kept";
    if (v === "urgent") return "urgent";
    return "high";
  } catch {
    return "high";
  }
}

function writeOfflineTierPref(scope: string, mode: "kept" | "high" | "urgent"): void {
  try {
    localStorage.setItem(`${OFFLINE_TIER_PREF_KEY}:${scope}`, mode === "kept" ? "all" : mode);
  } catch {
    /* ignore */
  }
}

const PRESETS: Preset[] = [...PRIMARY_CHANNELS, ...SECONDARY_VIEWS];


// 主仓库地址：顶栏 GitHub 图标跳这里
const REPO_URL = "https://github.com/ZiChuanLan/freebie-radar";
// 移动端顶栏图标按钮统一尺寸，5 个并排也不挤
const ICON_BTN =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950";
const ADMIN_TABS = new Set<Tab>(["rules", "push", "ai", "affiliate", "ops", "site"]);
const ADMIN_ENTRIES = [
  { key: "rules" as const, label: t("订阅与屏蔽"), desc: t("关键词订阅、屏蔽词防火墙"), icon: ShieldBan },
  { key: "push" as const, label: t("推送规则"), desc: t("推送时机、阈值、格式与免打扰"), icon: Zap },
  { key: "ai" as const, label: t("AI 引擎"), desc: t("规则初筛、审核模型、提示词与补审"), icon: Bot },
  { key: "affiliate" as const, label: t("返利转链"), desc: t("折淘客多平台自动识别与转链发单"), icon: Link2 },
  { key: "ops" as const, label: t("数据源运维"), desc: t("采集开关、间隔、数据清理"), icon: Wrench },
  { key: "site" as const, label: t("站点设置"), desc: t("访问权限、用户、公告与版本"), icon: Globe2 },
];

export function App() {
  const [tab, setTab] = useState<Tab>(() => readTab(typeof location === "undefined" ? "" : location.hash));
  const [initialFeed] = useState(() => readFeedState(typeof location === "undefined" ? "" : location.search));
  const [workspaceScope, setWorkspaceScope] = useState<WorkspaceScope>(() => getToken() ? "site" : readWorkspaceScope(typeof location === "undefined" ? "" : location.search));
  const [detail, setDetail] = useState<Item | null>(null);
  const [quickBlock, setQuickBlock] = useState<Item | null>(null);
  // 合并组展开：记录展开的条目 id 与其同福利的其他来源
  const [relatedOpen, setRelatedOpen] = useState<number | null>(null);
  const [relatedMap, setRelatedMap] = useState<Record<number, (Item & { sourceName?: string })[]>>({});
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const mobileNavRef = useRef<HTMLElement | null>(null);
  const channelRef = useRef<HTMLDivElement | null>(null);
  const [channelScroll, setChannelScroll] = useState({ left: false, right: false });
  const syncChannelScroll = useCallback(() => {
    const element = channelRef.current;
    if (!element) return;
    const left = element.scrollLeft > 2, right = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    setChannelScroll((current) => current.left === left && current.right === right ? current : { left, right });
  }, []);
  // 展开合并组时按需拉取其他来源报道（同一 title_key 的兄弟条目）
  useEffect(() => {
    const id = relatedOpen;
    if (!id || relatedMap[id]) return;
    let alive = true;
    fetch(`/api/items/${id}/related`, { headers: { accept: "application/json" } })
      .then((r) => { if (!r.ok) throw new Error(t("关联来源加载失败")); return r.json(); })
      .then((d: { items?: (Item & { sourceName?: string })[] }) => {
        if (alive && Array.isArray(d.items)) setRelatedMap((m) => ({ ...m, [id]: d.items! }));
      })
      .catch(() => {
        if (alive) { setRelatedOpen(null); setToast(t("关联来源加载失败，请稍后重试")); }
      });
    return () => { alive = false; };
  }, [relatedOpen, relatedMap]);
  // 服务端鉴权状态（始终与 /api/auth/check 及 /api/site/bootstrap 保持同步，严禁普通账号登录态残留管理权限）
  const [authChecked, setAuthChecked] = useState(false);
  const [protectedMode, setProtectedMode] = useState(false);
  const [adminEntryAllowed, setAdminEntryAllowed] = useState(true);
  const [adminAuthed, setAdminAuthed] = useState(false);
  const reloadAdminCheck = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/check");
      if (!r.ok) return;
      const j = (await r.json()) as {
        protected?: boolean;
        isAdmin?: boolean;
        adminHostAllowed?: boolean;
        hasUserSession?: boolean;
      };
      setProtectedMode(Boolean(j.protected));
      setAdminEntryAllowed(j.adminHostAllowed !== false);
      if (j.hasUserSession) {
        if (getToken()) clearToken();
        setAdminAuthed(false);
      } else {
        setAdminAuthed(Boolean(j.isAdmin));
      }
    } catch {
      /* ignore */
    } finally {
      setAuthChecked(true);
    }
  }, []);
  useEffect(() => {
    void reloadAdminCheck();
  }, [reloadAdminCheck]);

  const boot = useBootstrap();
  const bootData = boot.data;
  const me = bootData?.user ?? null;

  // bootstrap 每次刷新时强制对齐管理权限与本地 Token（覆盖 OAuth 回跳、跨标签页登录等场景）
  useEffect(() => {
    if (!bootData) return;
    setProtectedMode(Boolean(bootData.adminConfigured || bootData.adminLocked));
    if (bootData.user) {
      if (getToken()) clearToken();
      setAdminAuthed(false);
    } else {
      setAdminAuthed(Boolean(bootData.isAdmin));
    }
    setAuthChecked(true);
  }, [bootData]);

  // 切回标签页时轻量重新同步会话身份，避免在另一标签页切换账号后本页残留旧权限
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        boot.reload();
        void reloadAdminCheck();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [boot.reload, reloadAdminCheck]);

  useEffect(() => {
    const expire = () => setAdminAuthed(false);
    window.addEventListener(ADMIN_AUTH_EVENT, expire);
    return () => window.removeEventListener(ADMIN_AUTH_EVENT, expire);
  }, []);
  // 普通用户登录态下绝对不允许 adminReady 为 true
  const adminReady = authChecked && adminAuthed && !me;
  useEffect(() => {
    const nav = mobileNavRef.current;
    if (!nav || window.matchMedia("(min-width: 1024px)").matches) return;
    const selected = nav.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
    if (!selected) return;
    const bounds = nav.getBoundingClientRect(), item = selected.getBoundingClientRect();
    if (item.left < bounds.left) nav.scrollLeft -= bounds.left - item.left;
    else if (item.right > bounds.right) nav.scrollLeft += item.right - bounds.right;
  }, [tab, me?.id, adminReady]);
  const isPublicSite = bootData?.siteMode === "public";
  const [authOpen, setAuthOpen] = useState(false);
  const [authHash, setAuthHash] = useState<string | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [firstVisitNotice, setFirstVisitNotice] = useState(false);
  const [rssOpen, setRssOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem("radar_sidebar_hidden_v1") === "1";
    } catch {
      return false;
    }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarHidden((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("radar_sidebar_hidden_v1", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);
  const [guest, setGuest] = useState<GuestState>(() => readGuest());

  // 公开站未登录时，个人状态全部落 localStorage；登录后用 /api/me/* 云同步
  const guestMode = isPublicSite && !me;
  const syncGuest = useCallback(() => setGuest(readGuest()), []);

  // 入站公告按版本提示，不阻断首次浏览；完整说明由用户主动打开。
  useEffect(() => {
    if (!bootData?.onboarding?.enabled) return;
    const key = "radar_onboarding_seen_v" + bootData.onboarding.version;
    try {
      if (!localStorage.getItem(key)) setFirstVisitNotice(true);
    } catch {
      setFirstVisitNotice(true);
    }
  }, [bootData?.onboarding?.enabled, bootData?.onboarding?.version]);

  // OAuth 回跳带 #invite-required / #login-* 时自动开登录弹窗并显示对应错误
  useEffect(() => {
    const h = location.hash.replace("#", "");
    if (!h) return;
    if (h === "invite-required" || h.startsWith("login-") || h.startsWith("register-") || h === "invite-invalid" || h === "quota-full") {
      setAuthHash(h);
      setAuthOpen(true);
    }
  }, []);

  const closeWelcome = useCallback(() => {
    setWelcomeOpen(false);
    setFirstVisitNotice(false);
    if (bootData?.onboarding) {
      try {
        localStorage.setItem("radar_onboarding_seen_v" + bootData.onboarding.version, "1");
      } catch {
        /* ignore */
      }
    }
  }, [bootData?.onboarding]);

  const logout = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) { setToast(t("退出失败，请重试")); return; }
      clearToken();
      clearApiSwrCache();
      setLogoutConfirmOpen(false);
      setWorkspaceScope("personal");
      const p = new URLSearchParams(location.search);
      if (p.has("workspace")) {
        p.delete("workspace");
        const nextUrl = tabUrl(location.pathname, p.toString() ? "?" + p.toString() : "", "feed");
        history.replaceState(history.state, "", nextUrl);
      }
      setTab("feed");
      setDetail(null);
      boot.reload();
      void reloadAdminCheck();
    } catch { setToast(t("网络异常，退出未完成，请重试")); }
    finally { setLoggingOut(false); }
  }, [boot, loggingOut, reloadAdminCheck]);

  const [search, setSearch] = useState(initialFeed.search);
  const [debounced, setDebounced] = useState(initialFeed.search.trim());
  const [source, setSource] = useState(initialFeed.source);
  const [categories, setCategories] = useState<string[]>(initialFeed.categories);
  const [catOpen, setCatOpen] = useState(false);
  const catRef = useRef<HTMLDivElement | null>(null);
  const [lang, setLang] = useState<"all" | "zh" | "en">(initialFeed.lang);
  const [sort, setSort] = useState(initialFeed.sort);
  const [range, setRange] = useState(initialFeed.range);
  const [priceCap, setPriceCap] = useState(initialFeed.priceCap);
  const [minScore, setMinScore] = useState(initialFeed.minScore);
  const [obtain, setObtain] = useState(initialFeed.obtain);
  const [kindFilter, setKindFilter] = useState(initialFeed.kindFilter);
  const [preset, setPreset] = useState(initialFeed.preset);
  const [offlineAiMode, setOfflineAiMode] = useState<"kept" | "high" | "urgent" | "all" | "rejected">(() => readOfflineTierPref("guest"));
  const hydratedOfflinePrefKeyRef = useRef<string>("");
  const [rejectSource, setRejectSource] = useState<"all" | "human" | "ai">("all");
  const [offlinePlatforms, setOfflinePlatforms] = useState<DealPlatform[]>([]);
  const [offlineChannels, setOfflineChannels] = useState<DealChannel[]>([]);
  const [facetOpen, setFacetOpen] = useState(false);
  const [draftPlatforms, setDraftPlatforms] = useState<DealPlatform[]>([]);
  const [draftChannels, setDraftChannels] = useState<DealChannel[]>([]);
  const facetRef = useRef<HTMLDivElement | null>(null);
  const [lowPriceOnly, setLowPriceOnly] = useState(false);
  const [offlineLive, setOfflineLive] = useState(true);
  const [offlineCountdown, setOfflineCountdown] = useState(5);
  const [offlineChecking, setOfflineChecking] = useState(false);
  const offlineSigRef = useRef<string>("");
  const [offlineReviewing, setOfflineReviewing] = useState(false);
  const [offlineSwitchingModel, setOfflineSwitchingModel] = useState(false);
  const [offlineModelError, setOfflineModelError] = useState<string | null>(null);
  const [offlineFailover, setOfflineFailover] = useState<AiFailoverNotice | null>(null);
  const [dismissedOfflineFailoverAt, setDismissedOfflineFailoverAt] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"compact" | "grid2" | "grid3">(() => {
    if (typeof localStorage === "undefined") return "compact";
    const saved = localStorage.getItem("radar_view_mode");
    return saved === "grid2" || saved === "grid3" || saved === "compact" ? saved : "compact";
  });
  const [showRowSummary, setShowRowSummary] = useState(() => {
    try { return localStorage.getItem("radar_row_summary") === "true"; } catch { return false; }
  });
  const toggleRowSummary = () => {
    setShowRowSummary((current) => {
      const next = !current;
      try { localStorage.setItem("radar_row_summary", String(next)); } catch { /* optional preference */ }
      return next;
    });
  };
  const updateViewMode = useCallback((m: "compact" | "grid2" | "grid3") => {
    setViewMode(m);
    try {
      localStorage.setItem("radar_view_mode", m);
    } catch {
      /* ignore */
    }
  }, []);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [showAllSources, setShowAllSources] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(initialFeed.unreadOnly);
  /** 移动端：顶部筛选面板（含快捷视图、数据源与筛选条）展开态 */
  const [mobileFilterBar, setMobileFilterBar] = useState(false);
  /** 高级筛选独立弹出面板状态与草稿值（点「应用」后统一生效，避免行内展开挤压工具栏） */
  const [advOpen, setAdvOpen] = useState(false);
  const advRef = useRef<HTMLDivElement | null>(null);
  const [draftKind, setDraftKind] = useState(initialFeed.kindFilter);
  const [draftLang, setDraftLang] = useState<"all" | "zh" | "en">(initialFeed.lang);
  const [draftPriceCap, setDraftPriceCap] = useState(initialFeed.priceCap);
  const [draftObtain, setDraftObtain] = useState(initialFeed.obtain);
  const [draftMinScore, setDraftMinScore] = useState(initialFeed.minScore);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [rebangSearch, setRebangSearch] = useState("");
  /** 外部检索页的入口状态：从全站搜索跳过去时带上了当前关键词 */
  const [searchSeed, setSearchSeed] = useState<{ q: string; sources: string[] }>(() =>
    readSearchState(typeof location === "undefined" ? "" : location.hash),
  );

  const clearSearch = useCallback(() => {
    setSearch("");
    setDebounced("");
  }, []);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean((e.target as HTMLElement | null)?.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setGlobalSearchOpen((open) => !open);
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !inEditable) {
        e.preventDefault();
        setGlobalSearchOpen(true);
        return;
      }
      // 隐藏管理入口快捷键（Ctrl+Shift+A / Cmd+Shift+A），避免向普通用户暴露「管理区」入口
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "a" && !inEditable) {
        e.preventDefault();
        const url = tabUrl(location.pathname, location.search, "admin");
        if (url !== location.pathname + location.search + location.hash) history.pushState(history.state, "", url);
        setWorkspaceScope("site");
        setTab("admin");
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1900);
  }, []);

  const copyCode = useCallback(
    async (code: string) => {
      try {
        if (!navigator.clipboard) throw new Error("clipboard unavailable");
        await navigator.clipboard.writeText(code);
        notify(t("已复制兑换码 {code}", { code }));
      } catch { notify(t("复制失败，请手动选择兑换码复制")); }
    },
    [notify],
  );


  useEffect(() => {
    if (typeof location === "undefined") return;
    const sp = new URLSearchParams(location.search);
    const site = sp.get("login_ok");
    if (!site) return;
    sp.delete("login_ok");
    const nextSearch = sp.toString();
    history.replaceState(null, "", location.pathname + (nextSearch ? "?" + nextSearch : "") + "#ops");
    setTab("ops");
    notify(t("已完成 {site} 登录并回传公开福利（Cookie 仅留本机）", { site }));
  }, [notify]);

  const [, bumpNames] = useState(0);
  useEffect(() => {
    fetch("/api/sources")
      .then((r) => r.json())
      .then((d: { sources: { id: string; name: string }[] }) => {
        const m: Record<string, string> = { ...SOURCE_LABEL };
        for (const s of d.sources) if (s.name) m[s.id] = s.name;
        SOURCE_NAMES = m;
        bumpNames((n) => n + 1);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!catOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (catRef.current && !catRef.current.contains(e.target as Node)) setCatOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setCatOpen(false); catRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onEscape); };
  }, [catOpen]);

  useEffect(() => {
    if (!facetOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (facetRef.current && !facetRef.current.contains(e.target as Node)) setFacetOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setFacetOpen(false); facetRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onEscape); };
  }, [facetOpen]);

  useEffect(() => {
    if (!advOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (advRef.current && !advRef.current.contains(e.target as Node)) setAdvOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAdvOpen(false); advRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    document.addEventListener("mousedown", onDoc); document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onEscape); };
  }, [advOpen]);

  const feedState = useMemo<FeedState>(() => ({
    preset, search: debounced, source, categories, lang, sort, range, priceCap, minScore, obtain, kindFilter, unreadOnly,
  }), [preset, debounced, source, categories, lang, sort, range, priceCap, minScore, obtain, kindFilter, unreadOnly]);
  const query = useMemo(() => buildFeedQuery(feedState), [feedState]);
  const statsQuery = useMemo(() => buildStatsQuery(query), [query]);
  const policyLabels = useMemo(() => feedPolicyLabels(query), [query]);
  useEffect(() => {
    const frame = requestAnimationFrame(syncChannelScroll);
    window.addEventListener("resize", syncChannelScroll);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", syncChannelScroll); };
  }, [tab, preset, syncChannelScroll]);

  const switchPreset = useCallback((nextKey: string) => {
    setPreset(nextKey);
    setKindFilter("auto");
    setObtain("auto");
    setPriceCap("auto");
    if (nextKey === "offline") setLang("all");
    setCategories((cur) => {
      const allowed = new Set(categoriesForPreset(nextKey));
      return cur.filter((c) => allowed.has(c));
    });
  }, []);

  const activeFilterCount =
    countAdditionalFilters(feedState) +
    (preset === "offline" ? offlinePlatforms.length + offlineChannels.length : 0) +
    (lowPriceOnly ? 1 : 0);

  const resetFilters = useCallback(() => {
    setSource("");
    setCategories([]);
    setOfflinePlatforms([]);
    setOfflineChannels([]);
    setDraftPlatforms([]);
    setDraftChannels([]);
    setLowPriceOnly(false);
    setLang("all");
    setSearch("");
    setDebounced("");
    setMinScore("all");
    setUnreadOnly(false);
    setKindFilter("auto");
    setPriceCap("auto");
    setObtain("auto");
    setRange("auto");
    setSort("newest");
  }, []);
  const removeFilter = useCallback((key: FilterKey, value?: string) => {
    if (key === "search") { setSearch(""); setDebounced(""); }
    else if (key === "category") { if (value) setCategories((cur) => cur.filter((c) => c !== value)); }
    else if (key === "platform") { if (value) setOfflinePlatforms((cur) => cur.filter((p) => p !== value)); }
    else if (key === "channel") { if (value) setOfflineChannels((cur) => cur.filter((c) => c !== value)); }
    else if (key === "lowPrice") setLowPriceOnly(false);
    else if (key === "source") setSource("");
    else if (key === "lang") setLang("all");
    else if (key === "price") setPriceCap("auto");
    else if (key === "obtain") setObtain("auto");
    else if (key === "range") setRange("auto");
    else if (key === "score") setMinScore("all");
    else if (key === "kind") setKindFilter("auto");
    else if (key === "unread") setUnreadOnly(false);
  }, []);
  // 非管理员无权访问「已拦截 / 待复核 / 含待审 / 纯管理页 / 全站工作区」，鉴权状态变化时立即收敛回安全视图
  useEffect(() => {
    if (!authChecked) return;
    if (!adminReady) {
      if (preset === "rejected" || preset === "review") setPreset("verified");
      if (offlineAiMode === "rejected" || offlineAiMode === "all") setOfflineAiMode("high");
      if (me && workspaceScope === "site") {
        setWorkspaceScope("personal");
        const p = new URLSearchParams(location.search);
        if (p.has("workspace")) {
          p.delete("workspace");
          const qs = p.toString() ? "?" + p.toString() : "";
          history.replaceState(history.state, "", tabUrl(location.pathname, qs, tab));
        }
      }
      if (me && (tab === "ai" || tab === "ops" || tab === "site" || tab === "affiliate")) {
        const p = new URLSearchParams(location.search);
        p.delete("workspace");
        const qs = p.toString() ? "?" + p.toString() : "";
        history.replaceState(history.state, "", tabUrl(location.pathname, qs, "feed"));
        setTab("feed");
      }
    }
  }, [authChecked, adminReady, preset, offlineAiMode, me, workspaceScope, tab]);

  const identityScope = `${me?.id ?? "guest"}:${adminReady}`;
  const isRejectedView = preset === "rejected" || (preset === "offline" && offlineAiMode === "rejected");
  const stats = useApi<Stats>(
    isRejectedView && !adminReady ? null : statsQuery ? `/api/stats?${statsQuery}` : "/api/stats",
    identityScope,
  );
  const offlinePrefScope = me ? `u_${me.id}` : adminReady ? "admin" : "guest";
  // 按账号身份加载持久化的「全部羊毛 / 精选羊毛 / 紧急神车」勾选状态（登录用户走云端偏好，访客走本机）
  useEffect(() => {
    if (!bootData || !authChecked) return;
    const prefVal = bootData.preferences?.offlineTierFilter ?? null;
    const hydrateKey = `${offlinePrefScope}:${prefVal ?? "local"}`;
    if (hydratedOfflinePrefKeyRef.current === hydrateKey) return;
    hydratedOfflinePrefKeyRef.current = hydrateKey;
    const nextMode: "kept" | "high" | "urgent" = prefVal
      ? (prefVal === "all" ? "kept" : prefVal === "urgent" ? "urgent" : "high")
      : readOfflineTierPref(offlinePrefScope);
    writeOfflineTierPref(offlinePrefScope, nextMode);
    setOfflineAiMode((prev) => (adminReady && (prev === "all" || prev === "rejected") ? prev : nextMode));
  }, [bootData, authChecked, offlinePrefScope, adminReady]);

  const selectOfflineTier = useCallback(
    (next: "kept" | "high" | "urgent") => {
      setOfflineAiMode(next);
      writeOfflineTierPref(offlinePrefScope, next);
      const prefValue = next === "kept" ? "all" : next;
      hydratedOfflinePrefKeyRef.current = `${offlinePrefScope}:${me || adminReady ? prefValue : "local"}`;
      if (me) {
        void fetch("/api/me/preferences", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ offlineTierFilter: prefValue }),
        }).catch(() => undefined);
      } else if (adminReady) {
        void fetch("/api/preferences", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ offlineTierFilter: prefValue }),
        }).catch(() => undefined);
      }
    },
    [offlinePrefScope, me, adminReady],
  );

  const effectiveOfflineMode =
    !adminReady && (offlineAiMode === "rejected" || offlineAiMode === "all")
      ? "high"
      : offlineAiMode;
  const offlineStatsParams = new URLSearchParams({
    mode: effectiveOfflineMode,
  });
  if (offlinePlatforms.length) offlineStatsParams.set("dealPlatform", offlinePlatforms.join(","));
  if (offlineChannels.length) offlineStatsParams.set("dealChannel", offlineChannels.join(","));
  if (lowPriceOnly) offlineStatsParams.set("lowPriceOnly", "1");
  const offlineStatsUrl = `/api/ai/offline/stats?${offlineStatsParams.toString()}`;
  const offlineAi = useApi<{
    total: number;
    kept: number;
    urgentCount?: number;
    urgentRecentCount?: number;
    highCount?: number;
    dailyCount?: number;
    lowPriceCount?: number;
    highValue: number;
    freeCount: number;
    rejected: number;
    pending: number;
    latestId?: number;
    pollIntervalSec?: number;
    aiReady: boolean;
    model?: string;
    activeProfileId?: string;
    autoFallbackOnError?: boolean;
    lastFailover?: AiFailoverNotice | null;
    profiles?: { id: string; name: string; provider: string; model: string; hasKey: boolean; keyHint: string; autoFallbackOnError?: boolean; health?: { label: string; error: string; switchedAway?: boolean; at: string } | null }[];
    byPlatform?: Record<DealPlatform, number>;
    byChannel?: Record<DealChannel, number>;
  }>(tab === "feed" && preset === "offline" ? offlineStatsUrl : null, identityScope);
  const offlineFacetSuffix =
    preset === "offline"
      ? `${offlinePlatforms.length ? `&dealPlatform=${offlinePlatforms.join(",")}` : ""}${offlineChannels.length ? `&dealChannel=${offlineChannels.join(",")}` : ""}`
      : "";
  const offlineAiSuffix =
    preset === "offline"
      ? (effectiveOfflineMode === "urgent"
          ? "&aiOnly=1&tier=urgent"
          : effectiveOfflineMode === "high"
            ? "&aiOnly=1&tier=urgent,high"
            : effectiveOfflineMode === "rejected"
              ? `&rejectedOnly=1&status=all&hideRejected=0${rejectSource !== "all" ? `&rejectSource=${rejectSource}` : ""}`
              : effectiveOfflineMode === "kept"
                ? "&aiOnly=1"
                : "") + offlineFacetSuffix
      : preset === "rejected" && rejectSource !== "all"
        ? `&rejectSource=${rejectSource}`
        : "";
  const lowPriceSuffix = lowPriceOnly ? "&priceSignal=record_low,great_deal" : "";
  const guestIds = guestMode && (preset === "starred" || preset === "hidden")
    ? `&ids=${(preset === "starred" ? guest.starred : guest.hidden).slice(0, 100).join(",") || "0"}` : "";
  const items = useApi<{ total: number; items: Item[] }>(
    isRejectedView && !adminReady ? null : `/api/items?${query}${offlineAiSuffix}${lowPriceSuffix}${guestIds}`,
    identityScope,
  );

  // 「实物福利」前端 5 秒倒计时自动刷新（后端保持 2 秒极速入库；前端每 5 秒同步一次，有新线报立刻无感刷新列表）
  useEffect(() => {
    if (tab !== "feed" || preset !== "offline" || !offlineLive) {
      setOfflineCountdown(5);
      setOfflineChecking(false);
      return;
    }
    let alive = true;
    let remaining = 5;
    offlineSigRef.current = "";
    setOfflineCountdown(5);

    const checkNow = async () => {
      if (!alive || document.hidden || detail) return;
      setOfflineChecking(true);
      try {
        const res = await fetch(offlineStatsUrl, { cache: "no-cache" });
        if (!res.ok || !alive) return;
        const j = (await res.json()) as NonNullable<typeof offlineAi.data>;
        const sig = `${j.latestId ?? 0}:${j.total ?? 0}:${j.kept ?? 0}:${j.urgentCount ?? 0}:${j.urgentRecentCount ?? 0}:${j.highCount ?? 0}:${j.rejected ?? 0}:${j.pending ?? 0}:${j.activeProfileId ?? ""}:${j.lastFailover?.at ?? ""}`;
        if (!offlineSigRef.current) {
          offlineSigRef.current = sig;
        } else if (sig !== offlineSigRef.current) {
          offlineSigRef.current = sig;
          offlineAi.update(() => j);
          items.reload();
        }
      } catch {
        /* 瞬时失败静默跳过，下个周期重试 */
      } finally {
        if (alive) setOfflineChecking(false);
      }
    };

    const timer = window.setInterval(() => {
      if (!alive || document.hidden || detail) return;
      remaining -= 1;
      if (remaining <= 0) {
        remaining = 5;
        setOfflineCountdown(5);
        void checkNow();
      } else {
        setOfflineCountdown(remaining);
      }
    }, 1000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [tab, preset, offlineLive, Boolean(detail), offlineStatsUrl, identityScope, items.reload, offlineAi.update]);

  const switchOfflineAiModel = useCallback(
    async (profileId: string) => {
      if (!profileId || offlineSwitchingModel) return;
      setOfflineModelError(null);
      setOfflineSwitchingModel(true);
      try {
        const res = await fetch("/api/ai/models/switch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profileId }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          code?: string;
          error?: string;
          activeProfile?: { name?: string; model?: string };
        };
        if (!res.ok || !data.ok) {
          const msg = data.error ?? t("切换模型失败");
          setOfflineModelError(msg);
          notify(msg);
        } else {
          setOfflineModelError(null);
          setOfflineFailover(null);
          notify(t("已切换 AI 模型为：{name}", { name: data.activeProfile?.name || data.activeProfile?.model || profileId }));
          offlineAi.reload();
        }
      } catch {
        setOfflineModelError(t("切换 AI 模型请求失败，请检查网络"));
      } finally {
        setOfflineSwitchingModel(false);
      }
    },
    [offlineSwitchingModel, notify, offlineAi],
  );

  const runOfflineAiFilter = useCallback(
    async (mode: "pending" | "recent" = "pending") => {
      if (offlineReviewing) return;
      setOfflineReviewing(true);
      setOfflineModelError(null);
      try {
        const res = await fetch("/api/ai/offline/review", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ limit: 60, mode }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          scanned?: number;
          kept?: number;
          highValue?: number;
          rejected?: number;
          error?: string;
          failover?: AiFailoverNotice | null;
        };
        if (data.failover) {
          setOfflineFailover(data.failover);
          setDismissedOfflineFailoverAt(null);
        }
        if (!res.ok || data.ok === false) {
          const msg = data.error ?? t("AI 筛选失败");
          setOfflineModelError(msg);
          notify(msg);
          offlineAi.reload();
        } else if (!data.scanned) {
          notify(t("当前没有待筛选的实物福利条目"));
        } else {
          notify(
            data.failover?.switched
              ? `${data.failover.message} 已筛选 ${data.scanned ?? 0} 条（保留 ${data.kept ?? 0} / 拦截 ${data.rejected ?? 0}）`
              : t("AI 已筛选 {scanned} 条：保留 {kept} 条（高分精选 {high}），拦截低质 {rejected} 条", {
                  scanned: data.scanned ?? 0,
                  kept: data.kept ?? 0,
                  high: data.highValue ?? 0,
                  rejected: data.rejected ?? 0,
                }),
          );
          items.reload();
          stats.reload();
          offlineAi.reload();
        }
      } catch {
        const msg = t("AI 筛选请求失败，请稍后重试");
        setOfflineModelError(msg);
        notify(msg);
      } finally {
        setOfflineReviewing(false);
      }
    },
    [offlineReviewing, notify, items, stats, offlineAi],
  );
  // A workspace is explicit; administrator authentication never replaces personal settings.
  const effectiveScope = configurationScope(workspaceScope, isPublicSite, Boolean(me));
  const rulesBase = bootData ? configurationBase(workspaceScope, isPublicSite, Boolean(me), adminReady) : null;
  const pushBase = rulesBase ? rulesBase + "/push" : null;
  const canConfigure = Boolean(rulesBase);
  const configScopeKey = identityScope + ":" + effectiveScope;
  const subs = useApi<{ subscriptions: Subscription[] }>(rulesBase ? rulesBase + "/subscriptions" : null, configScopeKey);
  const sources = useApi<{ sources: Source[] }>("/api/sources", identityScope);
  const runs = useApi<{ runs: Run[] }>(adminReady ? "/api/runs?limit=40" : null);
  const blockRules = useApi<{ rules: BlockRule[]; totalBlocked: number; presets: BlockPreset[] }>(
    rulesBase ? rulesBase + "/block-rules" : null,
    configScopeKey,
  );
  const digests = useApi<{ digests: { date: string; created_at: string; pushed_at: string | null; kind: string; count: number }[] }>(
    "/api/digests",
  );
  const [hotHours, setHotHours] = useState(24);
  const [hotScope, setHotScope] = useState<HotScope>("all");
  const hot = useApi<HotReport>(tab === "hot" ? `/api/hot?hours=${hotHours}&scope=${hotScope}` : null);
  // 管理接口只在就绪后请求，避免公开区刷出一堆 401，也避免无密码模式卡住加载
  const push = useApi<PushPayload>(pushBase, configScopeKey);
  const ai = useApi<AiPayload>(adminReady && tab === "ai" ? "/api/ai" : null);
  const pushLogs = useApi<{ logs: PushLogItem[] }>(pushBase && tab === "push" ? pushBase + "/log?limit=40" : null, configScopeKey);
  const configurationError = tab === "rules" ? subs.error ?? blockRules.error : tab === "push" ? push.error : null;
  const configurationLoading = tab === "rules" ? subs.loading || blockRules.loading : tab === "push" ? push.loading : false;
  const [pushPreview, setPushPreview] = useState<PushPreview | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const activeDate = pickedDate ?? digests.data?.digests?.[0]?.date ?? null;
  const digestDetail = useApi<{
    date: string;
    text: string;
    count: number;
    created_at: string;
    pushed_at: string | null;
    items: Item[];
  }>(activeDate && tab === "digest" ? "/api/digests/" + activeDate : null);

  const [blockedPreview, setBlockedPreview] = useState<Item[] | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);
  const applyFeedState = useCallback((next: FeedState) => {
    setPreset(next.preset);
    setSearch(next.search); setDebounced(next.search.trim()); setSource(next.source);
    setCategories((current) => current.join(",") === next.categories.join(",") ? current : next.categories);
    setLang(next.lang); setSort(next.sort); setRange(next.range); setPriceCap(next.priceCap);
    setMinScore(next.minScore); setObtain(next.obtain); setKindFilter(next.kindFilter); setUnreadOnly(next.unreadOnly);
  }, []);
  const overlayEpoch = useRef(0);
  const closeOverlays = useCallback(() => {
    overlayEpoch.current += 1;
    setDetail(null); setQuickBlock(null); setRelatedOpen(null); setRelatedMap({});
    setPushPreview(null); setBlockedPreview(null); setCatOpen(false); setMobileFilterBar(false);
    setAuthOpen(false); setRssOpen(false); setWelcomeOpen(false); setDetailError(null); setDetailLoading(false);
  }, []);
  const contextKey = identityScope + ":" + effectiveScope + ":" + tab;
  const previousContext = useRef(contextKey);
  useEffect(() => {
    if (previousContext.current !== contextKey) closeOverlays();
    previousContext.current = contextKey;
  }, [contextKey, closeOverlays]);

  useEffect(() => {
    const restore = () => {
      const next = readFeedState(location.search);
      setTab(readTab(location.hash)); setWorkspaceScope(readWorkspaceScope(location.search));
      applyFeedState(next);
      closeOverlays();
    };
    window.addEventListener("popstate", restore); window.addEventListener("hashchange", restore);
    return () => { window.removeEventListener("popstate", restore); window.removeEventListener("hashchange", restore); };
  }, [closeOverlays, applyFeedState]);

  useEffect(() => {
    const p = new URLSearchParams(writeFeedSearch(location.search, feedState));
    if (workspaceScope === "site") p.set("workspace", "site"); else p.delete("workspace");
    const search = p.toString();
    const url = tabUrl(location.pathname, search ? "?" + search : "", tab);
    if (url !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", url);
  }, [feedState, tab, workspaceScope]);
  const detailId = detail?.id;
  useEffect(() => {
    if (!detailId) return;
    const ac = new AbortController();
    setDetailLoading(true); setDetailError(null);
    fetch(`/api/items/${detailId}`, { signal: ac.signal }).then(async (res) => {
      if (!res.ok) throw new Error(t("详情加载失败，请重试"));
      return await res.json() as Item;
    }).then((full) => {
      if (!ac.signal.aborted) setDetail((current) => current?.id === detailId ? { ...current, ...full } : current);
    }).catch((err: unknown) => { if (!ac.signal.aborted) setDetailError(String(err)); })
      .finally(() => { if (!ac.signal.aborted) setDetailLoading(false); });
    return () => ac.abort();
  }, [detailId, detailNonce]);

  const patch = useCallback(
    async (id: number, body: Record<string, unknown>) => {
      if (!bootData) { notify(t("站点配置加载中，请稍后重试")); return; }
      // 公开站未登录：只改本机 localStorage，不发请求，谁也不影响
      if (guestMode) {
        guestPatch(id, body as { starred?: boolean; read?: boolean; status?: string });
        syncGuest();
        if (detail && detail.id === id) {
          const next = readGuest();
          setDetail({
            ...detail,
            starred: next.starred.includes(id),
            read: next.read.includes(id),
          });
        }
        return;
      }
      const url = isPublicSite ? `/api/me/items/${id}` : `/api/items/${id}`;
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        notify(err.error ?? t("操作失败"));
        return;
      }
      clearApiSwrCache();
      items.reload();
      stats.reload();
      if (detail && detail.id === id) {
        const next = await fetch(`/api/items/${id}`).then((r) => r.json());
        setDetail((current) => current?.id === id ? next as Item : current);
      }
    },
    [items, stats, detail, guestMode, isPublicSite, syncGuest, notify, bootData],
  );

  const copyAffiliate = useCallback(
    async (item: Item) => {
      notify(t("正在自动识别平台并转链…"));
      try {
        const res = await fetch("/api/affiliate/convert", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ itemId: item.id }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          shareCopy?: string;
          stats?: { total: number; converted: number; skipped: number; failed: number };
        };
        if (!res.ok || !data.shareCopy) {
          notify(data.error ?? t("转链失败，请先在「返利转链」配置折淘客参数"));
          return;
        }
        await navigator.clipboard.writeText(data.shareCopy).catch(() => undefined);
        const st = data.stats;
        if (!st || st.total === 0) {
          notify(t("未发现电商链接，已复制原条文案"));
        } else if (st.converted > 0) {
          notify(
            t("已转链 {ok}/{total} 条链接并复制发单文案", {
              ok: st.converted,
              total: st.total,
            }),
          );
        } else {
          notify(t("已识别 {total} 条链接（平台未配置或转换失败），已复制原文案", { total: st.total }));
        }
      } catch (err) {
        notify(t("转链请求失败：") + (err instanceof Error ? err.message : String(err)));
      }
    },
    [notify],
  );

  const addRule = useCallback(
    async (pattern: string, mode: "keyword" | "regex", scope: string) => {
      // 公开站：登录用户写自己的规则，访客写本机 localStorage
      if (guestMode) {
        guestAddBlock(pattern);
        syncGuest();
        notify(t("已在本机屏蔽「{pattern}」", { pattern }));
        items.reload();
        return;
      }
      const ruleUrl = rulesBase + "/block-rules";
      const res = await fetch(ruleUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pattern, mode, scope }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        notify(err.error ?? t("添加失败"));
        throw new Error(err.error ?? t("添加失败"));
      }
      notify(t("已屏蔽「{pattern}」", { pattern }));
      blockRules.reload();
      clearApiSwrCache();
      items.reload();
      stats.reload();
      setBlockedPreview(null);
      setRelatedMap({});
    },
    [blockRules, items, stats, notify, guestMode, rulesBase, syncGuest],
  );

  const quickBlockAdd = useCallback(
    async (pattern: string, scope: string) => {
      await addRule(pattern, "keyword", scope);
    },
    [addRule],
  );

  const addSubscription = useCallback(
    async (kw: string) => {
      if (guestMode) {
        notify(t("登录后才能订阅关键词（访客偏好只存在本机）"));
        return;
      }
      const res = await fetch(rulesBase + "/subscriptions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ keyword: kw }),
      });
      if (!res.ok) { notify(((await res.json()) as { error?: string }).error ?? t("订阅失败")); throw new Error(t("订阅失败")); }
      subs.reload();
      items.reload();
      notify(t("已订阅「{kw}」", { kw }));
    },
    [subs, items, notify, guestMode, rulesBase],
  );

  const removeSubscription = useCallback(
    async (id: number) => {
      const res = await fetch(rulesBase + "/subscriptions/" + id, { method: "DELETE" });
      if (!res.ok) { notify(t("删除关注词失败")); return; }
      subs.reload();
      items.reload();
    },
    [subs, items, rulesBase, notify],
  );

  const refreshAll = useCallback(() => {
    clearApiSwrCache();
    items.reload();
    stats.reload();
    sources.reload();
    runs.reload();
    blockRules.reload();
    setRelatedMap({});
  }, [items, stats, sources, runs, blockRules]);

  const quickRestoreItem = useCallback(async (target: Item) => {
    if (!adminReady) return;
    const res = await fetch("/api/ai/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemId: target.id, action: "override_keep" }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      notify(data.error ?? t("放行失败，请重试"));
      return;
    }
    refreshAll();
    offlineAi.reload();
    ai.reload();
    notify(t("已误杀放行并恢复到列表（同时教给 AI）"));
  }, [adminReady, notify, refreshAll, offlineAi, ai]);

  const markVisibleRead = useCallback(async () => {
    const page = guestMode ? selectGuestItems(items.data?.items ?? [], guest, preset, unreadOnly) : items.data?.items ?? [];
    const unreadIds = page.filter((i) => !i.read).map((i) => i.id);
    if (!unreadIds.length) return;
    if (guestMode) {
      guestBatch(unreadIds, "read");
      syncGuest();
      notify(t("已在本机把 {n} 条标为已读", { n: unreadIds.length }));
      return;
    }
    const res = await fetch(isPublicSite ? "/api/me/items/batch" : "/api/items/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: unreadIds, action: "read" }),
    });
    if (!res.ok) { notify(t("标记已读失败，请重试")); return; }
    notify(t("已将本页 {n} 条标为已读", { n: unreadIds.length }));
    items.reload();
    stats.reload();
  }, [items, stats, notify, guestMode, isPublicSite, syncGuest, guest, preset, unreadOnly]);

// 访客本地隐藏 / 收藏 / 已读与本地屏蔽词在客户端生效；登录用户由服务端按 user_item_states 过滤
  const visible = guestMode ? selectGuestItems(items.data?.items ?? [], guest, preset, unreadOnly) : items.data?.items ?? [];
  const currentIndex = detail ? visible.findIndex((i) => i.id === detail.id) : -1;

  const enabledSources = (sources.data?.sources ?? []).filter((s) => s.enabled || showAllSources);
  const grouped = SOURCE_GROUPS.map((g) => ({
    ...g,
    sources: enabledSources.filter((s) => groupOfSource(s) === g.key),
  })).filter((g) => g.sources.length > 0);

  // 公开区显示「资源流 / 热榜 / 今日热点 / 每日精选」，其余 Tab 只有进管理区后才出现
  const tabs: { key: Tab; label: string; icon: typeof Activity; badge?: number }[] = [
    { key: "feed", label: t("资源流"), icon: Activity },
    { key: "rebang", label: t("热榜"), icon: TrendingUp },
    { key: "hot", label: t("今日热点"), icon: Flame },
    { key: "digest", label: t("每日精选"), icon: Radar },
    { key: "search", label: t("外部检索"), icon: Globe },
    ...(me ? [{ key: "me" as Tab, label: t("账号与通知"), icon: User }] : []),
    ...(!adminReady && me ? [
      { key: "rules" as Tab, label: t("我的订阅与屏蔽"), icon: ShieldBan, badge: blockRules.data?.rules.length },
      { key: "push" as Tab, label: t("我的推送规则"), icon: Zap, badge: push.data?.stats.queued },
    ] : []),
    ...(adminReady ? ADMIN_ENTRIES.map((entry) => ({
      ...entry,
      label: entry.key === "rules" ? effectiveScope === "personal" ? t("我的订阅与屏蔽") : t("全站订阅与屏蔽")
        : entry.key === "push" ? effectiveScope === "personal" ? t("我的推送规则") : t("全站推送规则") : entry.label,
      badge: entry.key === "rules" ? blockRules.data?.rules.length : entry.key === "push" ? push.data?.stats.queued : undefined,
    })) : []),
  ];
  const navigationGroup = (key: Tab) => key === "me" || ((key === "rules" || key === "push") && effectiveScope === "personal") ? t("个人空间") : t("站点管理");

  const handleTab = (key: Tab, feedPatch: Partial<FeedState> = {}) => {
    const nextFeed = { ...feedState, search: search.trim(), ...feedPatch };
    const p = new URLSearchParams(writeFeedSearch(location.search, nextFeed));
    const targetScope = key === "admin" ? "site" : workspaceScope;
    if (targetScope === "site") p.set("workspace", "site"); else p.delete("workspace");
    const queryString = p.toString();
    const url = tabUrl(location.pathname, queryString ? "?" + queryString : "", key);
    if (url !== location.pathname + location.search + location.hash) history.pushState(history.state, "", url);
    if (key === "admin") setWorkspaceScope("site");
    applyFeedState(nextFeed); closeOverlays(); setTab(key);
  };
  const changeWorkspace = (next: WorkspaceScope) => {
    const p = new URLSearchParams(writeFeedSearch(location.search, feedState));
    if (next === "site") p.set("workspace", "site"); else p.delete("workspace");
    const value = p.toString();
    const url = tabUrl(location.pathname, value ? "?" + value : "", tab);
    if (url !== location.pathname + location.search + location.hash) history.pushState(history.state, "", url);
    closeOverlays(); setWorkspaceScope(next);
  };


  const exportUrl = "/api/export?format=md&" + query.replace(/limit=\d+/, "limit=300");


  // 说明/RSS 入口：桌面侧栏与移动端品牌行共用同一份按钮，避免复制两份标记
  const helpRssNode = (
    <>
      <button
        type="button"
        onClick={() => setWelcomeOpen(true)}
        className={ICON_BTN}
        title={t("站点说明与使用提示")}
      >
        <BookOpen size={14} />
      </button>
      <button
        type="button"
        onClick={() => setRssOpen(true)}
        className={ICON_BTN}
        title={t("RSS 订阅地址")}
      >
        <Globe2 size={14} />
      </button>
    </>
  );

  // 主仓库入口：GitHub 图标，移动端品牌行与桌面侧栏都用它
  const githubNode = (
    <a
      href={REPO_URL}
      target="_blank"
      rel="noreferrer"
      className={ICON_BTN + " repo-link"}
      title={t("主仓库 · GitHub")}
      aria-label={t("GitHub 主仓库")}
    >
      <Github size={14} />
    </a>
  );

  const handleFeedSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      setDebounced(e.currentTarget.value.trim());
      return;
    }
    if (e.key === "Escape") {
      if (search) {
        clearSearch();
      } else {
        e.currentTarget.blur();
      }
    }
  };

  // 界面语言与主题：桌面侧栏第二行与移动端品牌行各放一个
  const langNode = <LangSwitch className={ICON_BTN} />;
  const themeNode = <ThemeSwitch className={ICON_BTN} />;

  // 账号入口（点击头像/用户名展开下拉菜单，用户信息与退出登录均收纳其中）
  const openLoginModal = () => {
    setAuthHash(null);
    setAuthOpen(true);
  };
  const renderAccountMenu = (align: "left" | "right" = "right") => (
    <AccountMenu
      user={me}
      loginEnabled={Boolean(bootData?.loginEnabled)}
      onOpenLogin={openLoginModal}
      onOpenProfile={() => handleTab("me")}
      onRequestLogout={() => setLogoutConfirmOpen(true)}
      align={align}
    />
  );

  // 快捷视图 + 数据源树：桌面在侧栏常驻，移动端折进「筛选」面板里
  const sourcePanelNode = (
    <SourcePanel
      views={SECONDARY_VIEWS.filter((view) => view.key !== "review" || adminReady)}
      preset={preset}
      onPickPreset={switchPreset}
      grouped={grouped}
      source={source}
      onPickSource={setSource}
      showAllSources={showAllSources}
      onToggleShowAll={() => setShowAllSources((v) => !v)}
      collapsedGroups={collapsedGroups}
      onToggleGroup={(key) => setCollapsedGroups((m) => ({ ...m, [key]: !m[key] }))}
    />
  );

  return (
    <div className="workspace-shell flex min-h-screen flex-col bg-surface lg:flex-row">
      {/* 左侧连续导轨（移动端为顶部收拢区，桌面端支持一键隐藏/展开） */}
      <aside
        className={
          "workspace-rail w-full shrink-0 border-b border-ink-200 bg-canvas/70 px-3.5 py-3 lg:w-[240px] lg:flex-col lg:gap-4 lg:border-r lg:border-b-0 lg:bg-canvas lg:px-3 lg:py-4 " +
          (sidebarHidden ? "lg:hidden" : "lg:flex")
        }
      >
        {/* 品牌行：说明/RSS/GitHub/导出/刷新 全部收进这一行，省掉整条第二栏 */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent-solid" aria-hidden="true" />
            <h1 className="shrink-0 whitespace-nowrap text-[14px] font-semibold tracking-tight text-ink-950">{t("资源雷达")}</h1>
          </div>
          <div className="hidden items-center gap-1.5 lg:flex">
            <span className="font-mono text-[11px] tabular-nums text-ink-400">
              {stats.data?.totals.aiKept ?? "—"} {t("精选")}
            </span>
            <button
              type="button"
              onClick={toggleSidebar}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900"
              title={t("隐藏左侧栏 (Ctrl+\\)")}
              aria-label={t("隐藏左侧栏")}
            >
              <PanelLeftClose size={14} />
            </button>
          </div>
          <div className="flex items-center gap-1.5 lg:hidden">
            <div className="mobile-toolbar flex items-center gap-1">
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                className={ICON_BTN}
                title={t("全站搜索 (/)")}
                aria-label={t("全站搜索")}
              >
                <Search size={14} />
              </button>
              <button type="button" onClick={() => setWelcomeOpen(true)} className={ICON_BTN} title={t("站点说明与使用提示")}>
                <BookOpen size={14} />
              </button>
              {themeNode}
              {langNode}
              <details className="feed-more">
                <summary aria-label={t("更多工具")} title={t("更多工具")}><MoreHorizontal size={16} aria-hidden="true" /></summary>
                <div className="feed-more-menu">
                  <button type="button" onClick={() => setRssOpen(true)}><Globe2 size={14} /> {t("RSS 订阅")}</button>
                  <a href={REPO_URL} target="_blank" rel="noreferrer"><Github size={14} /> GitHub</a>
                  {tab === "feed" && <a href={exportUrl}><Download size={14} /> {t("导出 Markdown")}</a>}
                </div>
              </details>
              <button type="button" onClick={refreshAll} className={ICON_BTN} title={t("刷新数据")}>
                <RefreshCw size={14} className={items.loading ? "animate-spin" : ""} />
              </button>
            </div>
            {renderAccountMenu("right")}
          </div>
        </div>

        {/* 桌面侧栏第二行：说明/RSS/GitHub/主题/语言；用户入口统一固定在页面右上角 */}
        <div className="mt-2 hidden items-center gap-1 px-1 lg:mt-0 lg:flex">
          {helpRssNode}
          {githubNode}
          {themeNode}
          {langNode}
        </div>

        {isPublicSite && (guest.hidden.length > 0 || guest.starred.length > 0 || guest.read.length > 0 || guest.blocked.length > 0) && (
          <div className="mt-2 rounded-md border border-ink-200 bg-surface-hover px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-600">
            {t("本机偏好：收藏 {starred} · 已读 {read} · 已关闭 {hidden}", { starred: guest.starred.length, read: guest.read.length, hidden: guest.hidden.length })}
            {bootData?.loginEnabled && (
              <button
                type="button"
                onClick={async () => {
                  if (!me) { setAuthOpen(true); return; }
                  const r = await importGuestToAccount(guest);
                  if (r.ok) {
                    notify(t("已合并 {n} 条偏好到账号", { n: r.imported }));
                    syncGuest();
                    items.reload();
                    stats.reload();
                    blockRules.reload();
                  } else {
                    notify(r.error ?? t("合并失败"));
                  }
                }}
                className="ml-1 font-medium text-accent hover:underline"
              >
                {me ? t("合并到当前账号") : t("登录后合并")}
              </button>
            )}
          </div>
        )}
        {/* 全站搜索触发器（仅桌面左侧栏显示，移动端收进顶栏图标按钮避免与筛选栏双框重叠；/ 或 Ctrl+K 唤起） */}
        <button
          type="button"
          onClick={() => setGlobalSearchOpen(true)}
          title={t("全站搜索资源、福利、新闻、热榜（按 / 或 Ctrl+K 打开）")}
          aria-label={t("全站搜索")}
          className="hidden h-8 w-full shrink-0 items-center gap-2 rounded-md border border-ink-200 bg-surface px-2.5 text-left text-[12px] text-ink-400 transition-colors hover:border-ink-300 hover:bg-surface-hover hover:text-ink-700 lg:flex"
        >
          <Search size={14} className="shrink-0 text-ink-400" />
          <span className="min-w-0 flex-1 truncate">{t("全站搜索…")}</span>
          <kbd className="shrink-0 rounded border border-ink-200 bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-400">
            /
          </kbd>
        </button>

        {/* 导航：小屏横向可滚，桌面纵列无边框 */}
        <div className="-mx-3.5 mt-2.5 flex items-center px-3.5 pb-0.5 lg:mx-0 lg:mt-0 lg:block lg:px-0 lg:pb-0">
          <nav ref={mobileNavRef} aria-label={t("页面导航")} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto lg:block lg:flex-none lg:space-y-0.5 lg:overflow-visible">
          {tabs.slice(0, 5).map((t) => (
            <button
              key={t.key}
              type="button"
              data-tab={t.key}
              aria-label={t.label}
              aria-current={tab === t.key ? "page" : undefined}
              onClick={() => handleTab(t.key)}
              className={
                "flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:w-full " +
                (tab === t.key
                  ? "bg-brand-subtle font-semibold text-accent lg:bg-canvas-subtle lg:text-ink-950"
                  : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
              }
            >
              <span className="flex items-center gap-2">
                <t.icon size={14} className={tab === t.key ? "lg:text-accent" : "text-ink-400"} />
                {t.label}
              </span>
              {t.key === "feed" && (stats.data?.totals.unread ?? 0) > 0 && (
                <span
                  className={
                    "hidden font-mono text-[11px] tabular-nums lg:inline " +
                    (tab === t.key ? "text-ink-600" : "text-ink-400")
                  }
                >
                  {stats.data?.totals.unread}
                </span>
              )}
            </button>
          ))}
          {tabs.length > 5 && <div className="mx-1 h-4 w-px shrink-0 self-center bg-ink-200 lg:hidden" />}
          {tabs.slice(5).map((navItem, index) => {
            const previous = tabs[index + 4];
            const group = navigationGroup(navItem.key);
            return <Fragment key={navItem.key}>
              {(index === 0 || !previous || group !== navigationGroup(previous.key)) && (
                group === t("站点管理") && adminReady ? (
                  <button
                    type="button"
                    onClick={() => { setWorkspaceScope("site"); handleTab("admin"); }}
                    className={
                      "hidden w-full px-2.5 pt-3 pb-1 text-left text-[12px] font-medium transition-colors lg:block " +
                      (tab === "admin" ? "text-accent" : "text-ink-500 hover:text-ink-900")
                    }
                    title={t("打开管理区总览")}
                  >
                    {group}
                  </button>
                ) : (
                  <div className="hidden px-2.5 pt-3 pb-1 text-[12px] font-medium text-ink-500 lg:block">{group}</div>
                )
              )}
            <button
              key={navItem.key}
              type="button"
              data-tab={navItem.key}
              aria-label={navItem.label}
              aria-current={tab === navItem.key ? "page" : undefined}
              onClick={() => handleTab(navItem.key)}
              className={
                "flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:w-full " +
                (tab === navItem.key
                  ? "bg-brand-subtle font-semibold text-accent lg:bg-canvas-subtle lg:text-ink-950"
                  : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
              }
            >
              <span className="flex items-center gap-2">
                <navItem.icon size={14} className={tab === navItem.key ? "lg:text-accent" : "text-ink-400"} />
                {navItem.label}
              </span>
              {typeof navItem.badge === "number" && navItem.badge > 0 && (
                <span
                  className={
                    "rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums " +
                    (tab === navItem.key
                      ? "bg-surface text-accent lg:text-ink-700"
                      : "bg-ink-200/80 text-ink-600")
                  }
                >
                  {navItem.badge}
                </span>
              )}
            </button>
            </Fragment>;
          })}
          </nav>
        </div>
        {tab !== "feed" && <nav className="mt-3 hidden border-t border-ink-200 pt-3 lg:block" aria-label={t("个人快捷入口")}>
          <div className="rail-section-label px-2.5 pb-1">{t("我的")}</div>
          {SECONDARY_VIEWS.filter((view) => view.key === "starred" || view.key === "hidden").map((view) => <button key={view.key} type="button"
            className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-ink-600 hover:bg-canvas-subtle"
            onClick={() => handleTab("feed", { ...DEFAULT_FEED_STATE, preset: view.key })}><view.icon size={14} />{view.label}</button>)}
        </nav>}
        {/* 场景预设 & 数据源：桌面侧栏常驻，移动端折进主区「筛选」面板 */}
        {tab === "feed" && (
          <div className="mt-3 hidden lg:mt-0 lg:block">
            <div className="space-y-4">{sourcePanelNode}</div>
          </div>
        )}
      </aside>

      {/* 右侧纯白主工作区 */}
      <div className="flex min-w-0 flex-1 flex-col bg-surface">
        {/* 桌面 48px 顶栏 */}
        <header className="sticky top-0 z-20 hidden h-12 items-center justify-between gap-4 border-b border-ink-200 bg-surface/95 px-6 backdrop-blur-sm lg:flex">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-expanded={!sidebarHidden}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950"
              title={sidebarHidden ? t("展开左侧栏 (Ctrl+\\)") : t("隐藏左侧栏 (Ctrl+\\)")}
              aria-label={sidebarHidden ? t("展开左侧栏") : t("隐藏左侧栏")}
            >
              {sidebarHidden ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
            </button>
            {sidebarHidden ? (
              <nav className="flex items-center gap-1" aria-label={t("快捷导航")}>
                {tabs.slice(0, 5).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleTab(item.key)}
                    className={
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors " +
                      (tab === item.key
                        ? "bg-brand-subtle font-semibold text-accent"
                        : "text-ink-600 hover:bg-canvas-subtle hover:text-ink-950")
                    }
                  >
                    <item.icon size={13} />
                    {item.label}
                  </button>
                ))}
              </nav>
            ) : (() => {
              const isPersonalView = tab === "me" || ((tab === "rules" || tab === "push") && effectiveScope === "personal");
              const isAdminView = !isPersonalView && (tab === "admin" || ADMIN_TABS.has(tab));
              const isAdminSubPage = isAdminView && tab !== "admin";
              const isPersonalSubPage = isPersonalView && tab !== "me";
              const currentLabel = isAdminSubPage
                ? (ADMIN_ENTRIES.find((e) => e.key === tab)?.label ?? tabs.find((item) => item.key === tab)?.label ?? tab)
                : (tabs.find((item) => item.key === tab)?.label ?? t("管理区"));

              const crumbs: Array<{ label: string; onClick?: () => void }> = isAdminView
                ? isAdminSubPage
                  ? [
                      { label: t("管理工作台"), onClick: () => { setWorkspaceScope("site"); handleTab("admin"); } },
                      { label: t("管理区"), onClick: () => { setWorkspaceScope("site"); handleTab("admin"); } },
                      { label: currentLabel },
                    ]
                  : [
                      { label: t("管理工作台") },
                      { label: t("管理区") },
                    ]
                : isPersonalView
                  ? isPersonalSubPage
                    ? [
                        { label: t("个人空间"), onClick: () => handleTab("me") },
                        { label: t("个人中心"), onClick: () => handleTab("me") },
                        { label: currentLabel },
                      ]
                    : [
                        { label: t("个人空间") },
                        { label: currentLabel },
                      ]
                  : [
                      { label: t("公开内容"), ...(tab !== "feed" ? { onClick: () => handleTab("feed") } : {}) },
                      { label: currentLabel },
                    ];

              return (
                <nav className="flex min-w-0 items-center gap-1.5" aria-label={t("面包屑导航")}>
                  {crumbs.map((crumb, idx) => {
                    const isLast = idx === crumbs.length - 1;
                    return (
                      <Fragment key={`${crumb.label}-${idx}`}>
                        {idx > 0 && <ChevronRight size={12} className="shrink-0 text-ink-300" />}
                        {crumb.onClick && !isLast ? (
                          <button
                            type="button"
                            onClick={crumb.onClick}
                            className="truncate rounded px-1 py-0.5 text-ink-500 transition-colors hover:bg-canvas-subtle hover:text-ink-950"
                          >
                            {crumb.label}
                          </button>
                        ) : (
                          <span className={isLast ? "truncate font-medium text-ink-900" : "truncate text-ink-500"}>
                            {crumb.label}
                          </span>
                        )}
                      </Fragment>
                    );
                  })}
                </nav>
              );
            })()}
          </div>

          <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-ink-500">
            {sidebarHidden && (
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                title={t("全站搜索（按 / 或 Ctrl+K 打开）")}
                aria-label={t("全站搜索")}
                className="inline-flex h-7 w-44 items-center gap-2 rounded-md border border-ink-200 bg-canvas px-2.5 text-left text-[12px] text-ink-400 transition-colors hover:border-ink-300 hover:bg-surface hover:text-ink-700"
              >
                <Search size={13} className="shrink-0 text-ink-400" />
                <span className="min-w-0 flex-1 truncate">{t("全站搜索…")}</span>
                <kbd className="shrink-0 rounded border border-ink-200 bg-surface px-1 py-0 font-mono text-[10px] text-ink-400">
                  /
                </kbd>
              </button>
            )}
            {tab === "feed" && <><span className="font-mono tabular-nums">
              24h <strong className="font-semibold text-ink-900">+{stats.data?.totals.last24h ?? "—"}</strong>
            </span>
            <a
              href={exportUrl}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-950"
              title={t("按当前筛选导出 Markdown")}
              aria-label={t("按当前筛选导出 Markdown")}
            >
              <Download size={14} />
            </a>
            </>}
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950"
              title={t("刷新数据")}
            >
              <RefreshCw size={13} className={items.loading ? "animate-spin" : ""} />
            </button>
            {renderAccountMenu("right")}
          </div>
        </header>

        {/* 主内容区 */}
        <main
          className={
            (tab === "feed" || tab === "rebang"
              ? "workspace-content min-w-0 flex-1"
              : "workspace-content min-w-0 flex-1 px-3.5 py-3.5 sm:px-6 sm:py-5") +
            (sidebarHidden ? " !max-w-[1640px]" : "")
          }
        >
          {/* 懒加载的面板首次进入时给一个轻量占位，避免整页闪白 */}
          {(ADMIN_TABS.has(tab) || tab === "admin") && <WorkspaceScopeBar
            scope={tab === "rules" || tab === "push" ? effectiveScope : "site"}
            subject={tab === "rules" ? "rules" : tab === "push" ? "push" : "admin"}
            canSwitch={Boolean(isPublicSite && me && (tab === "rules" || tab === "push"))}
            siteAllowed={adminReady} onChange={changeWorkspace} onOpenProfile={() => handleTab("me")}
            onBackToAdmin={
              adminReady && ADMIN_TABS.has(tab) && (tab === "rules" || tab === "push" ? effectiveScope === "site" : true)
                ? () => { setWorkspaceScope("site"); handleTab("admin"); }
                : undefined
            }
          />}
          {configurationError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-alert-subtle p-3 text-[13px] text-alert">
            <span>{t("配置加载失败：")}{configurationError}</span>
            <button type="button" className="font-medium underline" onClick={() => { subs.reload(); blockRules.reload(); push.reload(); }}>{t("重新加载")}</button>
          </div>}
          {canConfigure && configurationLoading && <div role="status" aria-label={t("配置加载中")} className="space-y-4 py-6">
            <div className="h-4 w-40 rounded bg-ink-100" /><div className="h-24 rounded bg-surface-muted" /><div className="h-24 rounded bg-surface-muted" />
          </div>}
          <Suspense
            fallback={
              <div className="flex items-center justify-center gap-1.5 px-6 py-10 text-[12px] text-ink-400">
                <Loader2 size={13} className="animate-spin" /> {t("载入中…")}
              </div>
            }
          >
          {(tab === "admin" || (ADMIN_TABS.has(tab) && !((tab === "rules" || tab === "push") ? canConfigure : adminReady))) && (
            <AdminGate
              protectedMode={protectedMode}
              authChecked={authChecked}
              entryAllowed={adminEntryAllowed}
              currentUser={me}
              onAuthChange={(authed) => {
                setAdminAuthed(authed);
                clearApiSwrCache();
                if (!authed) {
                  setWorkspaceScope("personal");
                  if (tab !== "feed" && tab !== "admin" && ADMIN_TABS.has(tab)) setTab("feed");
                }
              }}
              onSwitchToAdmin={() => {
                clearApiSwrCache();
                setDetail(null);
                boot.reload();
                void reloadAdminCheck();
                items.reload();
                stats.reload();
                sources.reload();
              }}
            >
              <div className="admin-entries grid gap-x-8 sm:grid-cols-2">
                {ADMIN_ENTRIES.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => { setWorkspaceScope("site"); handleTab(entry.key); }}
                    className="admin-entry flex flex-col items-start gap-1.5 py-4 text-left transition-colors hover:border-ink-400"
                  >
                    <entry.icon size={16} className="text-accent" />
                    <span className="text-[14px] font-semibold text-ink-950">{entry.label}</span>
                    <span className="text-[12px] leading-relaxed text-ink-500">{entry.desc}</span>
                  </button>
                ))}
              </div>
            </AdminGate>
          )}

          {tab === "feed" && (
            <>
              {firstVisitNotice && bootData && <section className="first-visit-notice" aria-label={t("站点公告")}>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-solid" aria-hidden="true" />
                <h2 className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-700">{t(bootData.onboarding.title)}</h2>
                <button type="button" className="scope-link shrink-0" onClick={() => setWelcomeOpen(true)}>{t("查看说明")}</button>
                <button type="button" className="notice-dismiss" aria-label={t("收起站点公告")} onClick={closeWelcome}><X size={15} /></button>
              </section>}
              {/* 移动端：频道胶囊 + 筛选/视图压成一行，省掉两条整行按钮 */}
              <div className="flex items-stretch border-b border-ink-100 bg-surface">
                <div ref={channelRef} onScroll={syncChannelScroll} className="channel-nav no-scrollbar min-w-0 flex-1" role="group" aria-label={t("内容频道")}>
                  {PRIMARY_CHANNELS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      aria-pressed={preset === p.key}
                      onClick={() => switchPreset(p.key)}
                      className="whitespace-nowrap transition-colors"
                    >
                      <p.icon size={11} />
                      {p.label}
                    </button>
                  ))}
                  {adminReady && (
                    <button
                      key="rejected"
                      type="button"
                      aria-pressed={preset === "rejected"}
                      onClick={() => switchPreset("rejected")}
                      title={t("仅管理员可见：查看全站被 AI 或人工误放拦截的内容")}
                      className="whitespace-nowrap transition-colors"
                    >
                      <ShieldBan size={11} />
                      {t("已拦截")}
                      {typeof stats.data?.totals.aiRejected === "number" && stats.data.totals.aiRejected > 0 && (
                        <span className="ml-0.5 font-mono text-[10.5px] opacity-75">
                          ({stats.data.totals.aiRejected})
                        </span>
                      )}
                    </button>
                  )}
                </div>
                {(channelScroll.left || channelScroll.right) && <button type="button" className="channel-scroll-control" aria-label={channelScroll.right ? t("更多频道") : t("前面频道")}
                  onClick={() => channelRef.current?.scrollBy({ left: channelScroll.right ? 240 : -240, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>
                  <ChevronRight size={16} className={channelScroll.right ? "" : "rotate-180"} />
                </button>}
                <div className="relative flex shrink-0 items-center gap-1 border-l border-ink-100 bg-surface px-2 lg:hidden">
                  {/* 左侧渐隐，避免横向滚动的频道胶囊被硬切一半 */}
                  <span className="pointer-events-none absolute inset-y-0 -left-4 w-4 bg-gradient-to-l from-surface to-transparent" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => setMobileFilterBar((v) => !v)}
                    className={
                      "relative inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors " +
                      (mobileFilterBar
                        ? "border-brand-border bg-brand-subtle text-accent"
                        : "border-ink-200 bg-surface text-ink-600")
                    }
                    title={t("筛选条件")}
                    aria-label={t("筛选条件")}
                    aria-expanded={mobileFilterBar}
                  >
                    <SlidersHorizontal size={14} />
                    {activeFilterCount > 0 && (
                      <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent-solid px-0.5 font-mono text-[11px] leading-none text-on-solid">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              <FeedToolbar
                policyLabels={preset === "offline" && offlineAiMode === "rejected" ? [t("已拦截（仅管理员）")] : policyLabels}
                loading={items.isStale || (items.loading && !items.data)}
                hasData={Boolean(items.data)}
                total={items.data?.total ?? 0}
                view={viewMode}
                onView={updateViewMode}
                showSummary={showRowSummary || preset === "offline" || preset === "rejected"}
                canToggleSummary={viewMode === "compact"}
                onToggleSummary={toggleRowSummary}
                canMarkRead={visible.some((item) => !item.read)}
                onMarkRead={() => void markVisibleRead()}
              />
              {preset === "rejected" && adminReady && (
                <div className="border-b border-alert-border/40 bg-alert-subtle/30 px-3.5 py-2 text-[12px] sm:px-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 font-semibold text-alert">
                        <ShieldBan size={13} />
                        {t("已拦截内容（仅管理员可见）")}
                      </span>
                      <div className="ml-1 flex flex-wrap items-center gap-1">
                        {(
                          [
                            { key: "all", label: t("全部拦截") },
                            { key: "human", label: t("🚫 人工误放拦截") },
                            { key: "ai", label: t("🤖 AI 自动拦截") },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={rejectSource === opt.key}
                            onClick={() => setRejectSource(opt.key)}
                            className={
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                              (rejectSource === opt.key
                                ? "border-alert bg-alert-solid text-on-solid"
                                : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <span className="text-[11px] text-ink-500">
                      {t("按最近拦截时间排序 · 点条目可在「档位」中一键放行并定档，或直接点右侧「放行」")}
                    </span>
                  </div>
                </div>
              )}
              {preset === "offline" && (
                <div className="border-b border-ink-100 bg-brand-subtle/30 px-3.5 py-2 text-[12px] sm:px-6">
                  {/* 「AI 智能筛选」模块：仅管理员可见（模型切换、模型管理、拦截/待审计数、立即 AI 筛选） */}
                  {adminReady && (
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-brand-border/25 pb-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold text-accent">
                          <Sparkles size={13} />
                          {t("AI 智能筛选")}
                        </span>
                        {offlineAi.data?.profiles && offlineAi.data.profiles.length > 0 ? (
                          <AiModelPicker
                            profiles={offlineAi.data.profiles}
                            activeId={offlineAi.data.activeProfileId ?? ""}
                            disabled={offlineSwitchingModel || offlineReviewing}
                            onSelect={(id) => void switchOfflineAiModel(id)}
                            ariaLabel={t("切换 AI 模型")}
                            title={t("快速切换 AI 模型（含中国电信星辰大模型与 DeepSeek）")}
                          />
                        ) : (
                          offlineAi.data?.model && (
                            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-ink-500">
                              {offlineAi.data.model}
                            </span>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => handleTab("ai")}
                          className="rounded px-1.5 py-0.5 text-[11px] text-ink-500 transition-colors hover:bg-surface hover:text-accent"
                          title={t("前往 AI 引擎管理模型密钥、参数与新增模型")}
                        >
                          {t("模型管理")}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                        {offlineAi.data && (
                          <span>
                            已拦截低质 <strong className="font-mono text-ink-800">{offlineAi.data.rejected}</strong> 条
                            {offlineAi.data.pending > 0 && (
                              <>
                                {" · "}待审 <strong className="font-mono text-accent">{offlineAi.data.pending}</strong> 条
                              </>
                            )}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={offlineReviewing || offlineSwitchingModel}
                          onClick={() =>
                            void runOfflineAiFilter(offlineAi.data && offlineAi.data.pending > 0 ? "pending" : "recent")
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-brand-border bg-surface px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-brand-subtle disabled:opacity-50"
                        >
                          {offlineReviewing ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                          {offlineReviewing
                            ? "AI 筛选中…"
                            : offlineAi.data && offlineAi.data.pending > 0
                              ? `立即 AI 筛选 (${offlineAi.data.pending})`
                              : "重新 AI 筛选"}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 价值档位胶囊（默认「精选羊毛」→「紧急神车」→「全部羊毛」，按用户持久化记住）+ 实时监控 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const urgentRecent = offlineAi.data?.urgentRecentCount ?? 0;
                        const urgentBadge = urgentRecent > 0 ? (urgentRecent > 99 ? "99+" : String(urgentRecent)) : null;
                        const tierTabs = [
                          {
                            key: "high" as const,
                            label: t("🔥 精选羊毛"),
                            badge: null as string | null,
                            title: t("默认视图：包含高价值大毛与紧急神车（按当前账号持久化记住）"),
                          },
                          {
                            key: "urgent" as const,
                            label: t("🚨 紧急神车"),
                            badge: urgentBadge,
                            title:
                              urgentRecent > 0
                                ? t("仅看紧急神车 / BUG 价（按当前账号持久化记住）· 近 24h 新增 {n} 条", { n: urgentRecent })
                                : t("仅看紧急神车 / BUG 价（按当前账号持久化记住）"),
                          },
                          {
                            key: "kept" as const,
                            label: t("全部羊毛"),
                            badge: null as string | null,
                            title: t("查看全部已通过审核的羊毛（含紧急神车 + 精选羊毛 + 日常羊毛）"),
                          },
                        ];
                        return tierTabs.map((opt) => {
                          const active = offlineAiMode === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              aria-pressed={active}
                              title={opt.title}
                              onClick={() => selectOfflineTier(opt.key)}
                              className={
                                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                                (active
                                  ? "border-brand-border bg-accent-solid text-on-solid"
                                  : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                              }
                            >
                              <span>{opt.label}</span>
                              {opt.badge && (
                                <span
                                  className={
                                    "rounded-full px-1.5 py-0 font-mono text-[10px] leading-[15px] font-semibold tabular-nums " +
                                    (active ? "bg-surface/20 text-on-solid" : "bg-alert-subtle text-alert")
                                  }
                                  title={t("近 24 小时新增")}
                                >
                                  {opt.badge}
                                </span>
                              )}
                            </button>
                          );
                        });
                      })()}

                      {/* 管理员运维视图：保留待办计数，与普通用户主视角视觉分隔 */}
                      {adminReady && (
                        <>
                          <span className="mx-0.5 h-3.5 w-px bg-ink-200" aria-hidden="true" />
                          {(
                            [
                              {
                                key: "all" as const,
                                label: `含待审${offlineAi.data ? ` (${offlineAi.data.pending})` : ""}`,
                                title: "仅管理员可见：包含尚未完成 AI 审核的新入库条目",
                                danger: false,
                              },
                              {
                                key: "rejected" as const,
                                label: `🚫 已拦截${offlineAi.data ? ` (${offlineAi.data.rejected})` : ""}`,
                                title: "仅管理员可见：查看被 AI 自动拦截及管理员手动「误放拦截」的实物福利",
                                danger: true,
                              },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.key}
                              type="button"
                              aria-pressed={offlineAiMode === opt.key}
                              title={opt.title}
                              onClick={() => setOfflineAiMode(opt.key)}
                              className={
                                "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors " +
                                (offlineAiMode === opt.key
                                  ? opt.danger
                                    ? "border-alert bg-alert-solid text-on-solid"
                                    : "border-brand-border bg-accent-solid text-on-solid"
                                  : opt.danger
                                    ? "border-alert-border/80 bg-surface text-alert hover:bg-alert-subtle"
                                    : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                              }
                            >
                              {opt.label}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setOfflineLive((v) => !v)}
                      title={offlineLive ? t("前端每 5 秒自动检测刷新（后端 2 秒实时采集），点击暂停") : t("已暂停页面自动刷新，点击恢复 5 秒倒计时刷新")}
                      className={
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors " +
                        (offlineLive
                          ? "border-deal-border bg-deal-subtle text-deal"
                          : "border-ink-200 bg-surface text-ink-500 hover:text-ink-800")
                      }
                    >
                      <span className={"h-1.5 w-1.5 rounded-full " + (offlineLive ? "bg-deal animate-pulse" : "bg-ink-400")} />
                      {offlineLive ? (offlineChecking ? "刷新中…" : `实时监控 ${offlineCountdown}s`) : "已暂停刷新"}
                    </button>
                  </div>

                  {/* 管理员「已拦截」子筛选：区分人工误放拦截 vs AI 自动拦截 */}
                  {adminReady && offlineAiMode === "rejected" && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-alert-border/30 pt-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-alert">{t("拦截来源")}</span>
                        {(
                          [
                            { key: "all", label: t("全部拦截") },
                            { key: "human", label: t("🚫 人工误放拦截") },
                            { key: "ai", label: t("🤖 AI 自动拦截") },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={rejectSource === opt.key}
                            onClick={() => setRejectSource(opt.key)}
                            className={
                              "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors " +
                              (rejectSource === opt.key
                                ? "border-alert bg-alert-solid text-on-solid"
                                : "border-ink-200 bg-surface text-ink-600 hover:bg-surface-hover hover:text-ink-950")
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <span className="text-[11px] text-ink-500">
                        {t("仅管理员可见 · 点开条目切到任意档位或点右侧「放行」即可恢复")}
                      </span>
                    </div>
                  )}

                  {adminReady && (() => {
                    const notice = offlineFailover ?? offlineAi.data?.lastFailover ?? null;
                    if (!notice || notice.at === dismissedOfflineFailoverAt) return null;
                    if (!notice.switched && offlineModelError) return null;
                    return (
                      <div
                        className={
                          "mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px] " +
                          (notice.switched
                            ? "border-brand-border bg-brand-subtle/60 text-ink-800"
                            : "border-alert-border bg-alert-subtle text-alert")
                        }
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <RefreshCw size={11} className={notice.switched ? "shrink-0 text-accent" : "shrink-0 text-alert"} />
                          <span className="min-w-0 break-words">{notice.message}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleTab("ai")}
                            className="font-semibold underline"
                          >
                            {t("查看模型配置")} →
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDismissedOfflineFailoverAt(notice.at);
                              setOfflineFailover(null);
                              void fetch("/api/ai/failover/dismiss", { method: "POST" }).catch(() => {});
                            }}
                            className="text-ink-500 hover:text-ink-800"
                            title={t("关闭提示")}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {adminReady && offlineModelError && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-alert-border bg-alert-subtle px-2.5 py-1.5 text-[11px] text-alert">
                      <span>{offlineModelError}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setOfflineModelError(null);
                            handleTab("ai");
                          }}
                          className="font-semibold underline"
                        >
                          前往「AI 引擎」管理模型 →
                        </button>
                        <button
                          type="button"
                          onClick={() => setOfflineModelError(null)}
                          className="text-ink-500 hover:text-ink-800"
                          title={t("关闭提示")}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {/* 统一 32px 筛选与排序工具栏：左区（维度筛选）｜中区（快捷开关）｜右区（排序+搜索） */}
              <div
                className={
                  "feed-controls border-b border-ink-200 bg-surface px-3.5 py-2.5 sm:px-6 sm:py-2 " +
                  (mobileFilterBar ? "block" : "hidden sm:block")
                }
              >
                {(() => {
                  const isOfflinePreset = preset === "offline";
                  const showCatFilter = categoriesForPreset(preset).length > 1;
                  const showDealAdvanced = preset !== "news" && preset !== "info" && preset !== "opensource";
                  const showLangFilter = !isOfflinePreset;
                  const advancedActiveCount =
                    (kindFilter !== "auto" ? 1 : 0) +
                    (showLangFilter && lang !== "all" ? 1 : 0) +
                    (minScore !== "all" ? 1 : 0) +
                    (showDealAdvanced && priceCap !== "auto" ? 1 : 0) +
                    (showDealAdvanced && obtain !== "auto" ? 1 : 0);
                  const draftAdvCount =
                    (draftKind !== "auto" ? 1 : 0) +
                    (showLangFilter && draftLang !== "all" ? 1 : 0) +
                    (draftMinScore !== "all" ? 1 : 0) +
                    (showDealAdvanced && draftPriceCap !== "auto" ? 1 : 0) +
                    (showDealAdvanced && draftObtain !== "auto" ? 1 : 0);
                  const kindDefaultLabel =
                    preset === "verified" ? t("默认（真福利）") : preset === "deal" ? t("默认（好价）") : preset === "opensource" ? t("默认（开源）") : preset === "news" ? t("默认（要闻）") : preset === "info" ? t("默认（资讯）") : t("默认（全部）");
                  const obtainDefaultLabel = preset === "verified" ? t("默认（白嫖+条件）") : t("不限");
                  const kindOptions = isOfflinePreset
                    ? [
                        { key: "auto", label: t("全部") },
                        { key: "deal", label: t("特价好价") },
                        { key: "freebie", label: t("白嫖福利") },
                        { key: "info", label: t("活动攻略") },
                      ]
                    : [
                        { key: "auto", label: kindDefaultLabel },
                        { key: "all", label: t("全部（含其它）") },
                        ...KIND_ORDER.map((k) => ({ key: k, label: t(KIND_LABEL[k] ?? k) })),
                      ];
                  const obtainOptions = isOfflinePreset
                    ? [
                        { key: "auto", label: t("不限") },
                        { key: "free", label: t("直接白嫖") },
                        { key: "conditional", label: t("有条件领取") },
                        { key: "lottery", label: t("抽奖/开奖") },
                        { key: "paid", label: t("需付费") },
                      ]
                    : [
                        { key: "auto", label: obtainDefaultLabel },
                        { key: "all", label: t("全部（含抽奖/试用）") },
                        { key: "free", label: t("仅直接白嫖") },
                        { key: "conditional", label: t("有条件领取") },
                        { key: "lottery", label: t("抽奖/开奖") },
                        { key: "trial", label: t("免费试用") },
                        { key: "promo", label: t("推广/引流") },
                        { key: "paid", label: t("需付费") },
                      ];

                  return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                      {/* 左区：核心条件筛选组 */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* 分类多选浮层（仅多分类频道显示；实物福利由「平台 / 渠道」承载分类维度） */}
                        {showCatFilter && (
                          <div className="filter-category filter-popover relative" ref={catRef}>
                            <button
                              type="button"
                              aria-expanded={catOpen} aria-controls="category-filter-options"
                              onClick={() => {
                                setFacetOpen(false);
                                setAdvOpen(false);
                                setCatOpen((v) => !v);
                              }}
                              className={
                                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors " +
                                (categories.length
                                  ? "border-brand-border bg-brand-subtle text-accent"
                                  : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                              }
                            >
                              <span>
                                {categories.length === 0
                                  ? t("分类")
                                  : categories.length === 1
                                    ? t("分类：{name}", { name: t(categoryLabelForPreset(categories[0]!, preset)) })
                                    : t("分类：{n} 项", { n: categories.length })}
                              </span>
                              <ChevronDown size={12} className={"text-ink-400 transition-transform " + (catOpen ? "rotate-180" : "")} />
                            </button>
                            {catOpen && (
                              <div id="category-filter-options" role="group" aria-label={t("筛选分类")} className="filter-popover-panel pop-enter panel absolute top-full left-0 z-40 mt-1.5 w-[268px] p-3 shadow-xl">
                                <div className="mb-2 flex items-center justify-between text-[11px] text-ink-500">
                                  <span>{preset === "news" ? t("要闻栏目（支持多选）") : preset === "info" ? t("行业资讯栏目（支持多选）") : preset === "deal" ? t("好价分类（支持多选）") : preset === "opensource" ? t("开源方向（支持多选）") : t("福利分类（支持多选）")}</span>
                                  {categories.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setCategories([])}
                                      className="font-medium text-accent hover:underline"
                                    >
                                      {t("清空")}
                                    </button>
                                  )}
                                </div>
                                <div className="grid max-h-[240px] grid-cols-2 gap-1.5 overflow-auto">
                                  {(() => {
                                    const countMap = new Map((stats.data?.byCategory ?? []).map((c) => [c.category ?? "other", c.n]));
                                    const allowed = categoriesForPreset(preset);
                                    const ordered = [...allowed].sort((a, b) => (countMap.get(b) ?? 0) - (countMap.get(a) ?? 0));
                                    return ordered.map((key) => {
                                      const n = countMap.get(key) ?? 0;
                                      const checked = categories.includes(key);
                                      return (
                                        <button
                                          key={key}
                                          type="button"
                                          aria-pressed={checked}
                                          onClick={() =>
                                            setCategories((cur) =>
                                              cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key],
                                            )
                                          }
                                          className={
                                            "flex items-center justify-between rounded-md border px-2 py-1 text-left text-[12px] transition-colors " +
                                            (checked
                                              ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                              : n > 0
                                                ? "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100"
                                                : "border-ink-100 bg-canvas/70 text-ink-400 hover:bg-ink-100")
                                          }
                                        >
                                          <span className="truncate">{t(categoryLabelForPreset(key, preset))}</span>
                                          <span className={"ml-1 font-mono text-[11px] " + (checked ? "text-accent/75" : "text-ink-400")}>
                                            {n}
                                          </span>
                                        </button>
                                      );
                                    });
                                  })()}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 平台/渠道多选筛选浮层（实物福利专用） */}
                        {preset === "offline" && (() => {
                          const totalSelected = offlinePlatforms.length + offlineChannels.length;
                          const singleLabel =
                            totalSelected === 1
                              ? offlinePlatforms.length === 1
                                ? `${t("平台")}：${DEAL_PLATFORMS.find((p) => p.key === offlinePlatforms[0])?.label ?? offlinePlatforms[0]}`
                                : `${t("渠道")}：${DEAL_CHANNELS.find((c) => c.key === offlineChannels[0])?.label ?? offlineChannels[0]}`
                              : null;
                          const toggleDraftPlatform = (key: DealPlatform) =>
                            setDraftPlatforms((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]));
                          const toggleDraftChannel = (key: DealChannel) =>
                            setDraftChannels((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]));

                          return (
                            <div className="filter-popover relative" ref={facetRef}>
                              <button
                                type="button"
                                aria-expanded={facetOpen}
                                aria-controls="facet-filter-options"
                                onClick={() => {
                                  setCatOpen(false);
                                  setAdvOpen(false);
                                  if (!facetOpen) {
                                    setDraftPlatforms(offlinePlatforms);
                                    setDraftChannels(offlineChannels);
                                  }
                                  setFacetOpen((v) => !v);
                                }}
                                className={
                                  "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors " +
                                  (totalSelected > 0
                                    ? "border-brand-border bg-brand-subtle text-accent"
                                    : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                                }
                              >
                                <Filter size={12} />
                                <span>
                                  {totalSelected === 0
                                    ? t("平台 / 渠道")
                                    : singleLabel ?? t("平台 / 渠道")}
                                </span>
                                {totalSelected > 1 && (
                                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-solid px-1 font-mono text-[10.5px] leading-none text-on-solid">
                                    {totalSelected}
                                  </span>
                                )}
                                <ChevronDown size={12} className={"text-ink-400 transition-transform " + (facetOpen ? "rotate-180" : "")} />
                              </button>
                              {facetOpen && (
                                <div
                                  id="facet-filter-options"
                                  role="dialog"
                                  aria-label={t("按平台与渠道筛选")}
                                  className="filter-popover-panel pop-enter panel absolute top-full left-0 z-40 mt-1.5 w-[330px] p-3.5 shadow-xl sm:w-[400px]"
                                >
                                  <div className="space-y-1">
                                    <div className="text-[13px] font-semibold text-ink-950">{t("按平台与渠道筛选")}</div>
                                    <p className="text-[11.5px] text-ink-500">{t("可多选，选中项之间的内容都会显示")}</p>
                                    <p className="text-[11px] text-ink-400">{t("未选条件——显示全部内容")}</p>
                                  </div>

                                  <div className="mt-3 max-h-[340px] space-y-3.5 overflow-auto pr-0.5">
                                    <div>
                                      <div className="mb-2 flex items-baseline gap-1.5">
                                        <span className="text-[12px] font-semibold text-ink-900">{t("平台")}</span>
                                        <span className="text-[11px] text-ink-400">{t("购物平台（可多选）")}</span>
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {DEAL_PLATFORMS.map((pl) => {
                                          const checked = draftPlatforms.includes(pl.key);
                                          const count = offlineAi.data?.byPlatform?.[pl.key];
                                          return (
                                            <button
                                              key={pl.key}
                                              type="button"
                                              role="checkbox"
                                              aria-checked={checked}
                                              onClick={() => toggleDraftPlatform(pl.key)}
                                              className={
                                                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors " +
                                                (checked
                                                  ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                  : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                              }
                                            >
                                              <span
                                                className={
                                                  "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors " +
                                                  (checked
                                                    ? "border-accent bg-accent-solid text-on-solid"
                                                    : "border-ink-300 bg-surface")
                                                }
                                              >
                                                {checked && <Check size={10} strokeWidth={3} />}
                                              </span>
                                              <span>{pl.label}</span>
                                              {typeof count === "number" && (
                                                <span className={"font-mono text-[10.5px] tabular-nums " + (checked ? "text-accent/80" : "text-ink-400")}>
                                                  {count}
                                                </span>
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    <div>
                                      <div className="mb-2 flex items-baseline gap-1.5">
                                        <span className="text-[12px] font-semibold text-ink-900">{t("渠道")}</span>
                                        <span className="text-[11px] text-ink-400">{t("线报来源（可多选）")}</span>
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {DEAL_CHANNELS.map((ch) => {
                                          const checked = draftChannels.includes(ch.key);
                                          const count = offlineAi.data?.byChannel?.[ch.key];
                                          return (
                                            <button
                                              key={ch.key}
                                              type="button"
                                              role="checkbox"
                                              aria-checked={checked}
                                              onClick={() => toggleDraftChannel(ch.key)}
                                              className={
                                                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors " +
                                                (checked
                                                  ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                  : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                              }
                                            >
                                              <span
                                                className={
                                                  "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors " +
                                                  (checked
                                                    ? "border-accent bg-accent-solid text-on-solid"
                                                    : "border-ink-300 bg-surface")
                                                }
                                              >
                                                {checked && <Check size={10} strokeWidth={3} />}
                                              </span>
                                              <span>{ch.label}</span>
                                              {typeof count === "number" && (
                                                <span className={"font-mono text-[10.5px] tabular-nums " + (checked ? "text-accent/80" : "text-ink-400")}>
                                                  {count}
                                                </span>
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="mt-3.5 flex items-center justify-between border-t border-ink-100 pt-2.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDraftPlatforms([]);
                                        setDraftChannels([]);
                                        setOfflinePlatforms([]);
                                        setOfflineChannels([]);
                                        setFacetOpen(false);
                                      }}
                                      className="text-[12px] text-ink-500 transition-colors hover:text-ink-900"
                                    >
                                      {t("全部（清除筛选）")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOfflinePlatforms(draftPlatforms);
                                        setOfflineChannels(draftChannels);
                                        setFacetOpen(false);
                                      }}
                                      className="rounded-full bg-solid px-4 py-1 text-[12px] font-medium text-on-solid transition-opacity hover:opacity-90"
                                    >
                                      {t("应用")}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* 时间窗口下拉（复用全局 select 统一下拉箭头，避免双箭头重影） */}
                        <select
                          value={range}
                          onChange={(e) => setRange(e.target.value)}
                          className={
                            "h-8 cursor-pointer rounded-md border pl-2.5 text-[12px] font-medium outline-none transition-colors focus:border-accent " +
                            (range !== "auto"
                              ? "border-brand-border bg-brand-subtle text-accent"
                              : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                          }
                          title={t("发布时间窗口")}
                        >
                          <option value="auto">
                            {t("时间：")}{preset === "verified" ? t("7天内") : t("不限")}
                          </option>
                          <option value="all">{t("时间：不限")}</option>
                          <option value="1d">{t("24 小时内")}</option>
                          <option value="3d">{t("3 天内")}</option>
                          <option value="7d">{t("一周内")}</option>
                          <option value="30d">{t("一个月内")}</option>
                        </select>

                        {/* 高级筛选独立选择面板（弹出式，不挤占工具栏行内空间） */}
                        <div className="filter-popover relative" ref={advRef}>
                          <button
                            type="button"
                            aria-expanded={advOpen}
                            aria-controls="advanced-filter-panel"
                            onClick={() => {
                              setCatOpen(false);
                              setFacetOpen(false);
                              if (!advOpen) {
                                setDraftKind(kindFilter);
                                setDraftLang(lang);
                                setDraftPriceCap(priceCap);
                                setDraftObtain(obtain);
                                setDraftMinScore(minScore);
                              }
                              setAdvOpen((v) => !v);
                            }}
                            className={
                              "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors " +
                              (advancedActiveCount > 0 || advOpen
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                            }
                          >
                            <SlidersHorizontal size={12} />
                            <span>{t("高级筛选")}</span>
                            {advancedActiveCount > 0 && (
                              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-solid px-1 font-mono text-[10.5px] leading-none text-on-solid">
                                {advancedActiveCount}
                              </span>
                            )}
                            <ChevronDown size={12} className={"text-ink-400 transition-transform " + (advOpen ? "rotate-180" : "")} />
                          </button>

                          {advOpen && (
                            <div
                              id="advanced-filter-panel"
                              role="dialog"
                              aria-label={t("高级筛选条件")}
                              className="filter-popover-panel pop-enter panel absolute top-full left-0 z-40 mt-1.5 w-[336px] p-3.5 shadow-xl sm:w-[440px]"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-950">
                                    <span>{t("高级筛选")}</span>
                                    {draftAdvCount > 0 && (
                                      <span className="rounded-full bg-brand-subtle px-2 py-0.5 text-[10.5px] font-medium text-accent">
                                        {t("已选 {n} 项", { n: draftAdvCount })}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-ink-500">
                                    {isOfflinePreset
                                      ? t("按价格、福利类型、获取方式与评分组合，点击应用后生效")
                                      : t("按形态、价格、方式、语言与评分精确组合，点击应用后生效")}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setAdvOpen(false)}
                                  aria-label={t("关闭高级筛选")}
                                  className="inline-flex !min-h-0 h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-surface-hover hover:text-ink-800"
                                >
                                  <X size={13} />
                                </button>
                              </div>

                              <div className="mt-3 max-h-[380px] space-y-3.5 overflow-auto pr-0.5">
                                {/* 实物福利将最常用的「价格上限」置顶；其它频道保持「内容形态」在首位 */}
                                {isOfflinePreset && showDealAdvanced && (
                                  <div>
                                    <div className="mb-1.5 text-[12px] font-semibold text-ink-900">{t("价格上限")}</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {[
                                        { key: "auto", label: t("不限") },
                                        { key: "free", label: t("仅白嫖 (0 元)") },
                                        { key: "5", label: t("≤ 5 元") },
                                        { key: "10", label: t("≤ 10 元") },
                                        { key: "30", label: t("≤ 30 元") },
                                        { key: "100", label: t("≤ 100 元") },
                                      ].map((opt) => {
                                        const active = draftPriceCap === opt.key || (opt.key === "auto" && draftPriceCap === "all");
                                        return (
                                          <button
                                            key={opt.key}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setDraftPriceCap(opt.key)}
                                            className={
                                              "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                              (active
                                                ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                            }
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {/* 福利类型（实物福利精简版）/ 内容形态（其它频道完整版） */}
                                <div>
                                  <div className="mb-1.5 text-[12px] font-semibold text-ink-900">
                                    {isOfflinePreset ? t("福利类型") : t("内容形态")}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {kindOptions.map((opt) => {
                                      const active = draftKind === opt.key || (isOfflinePreset && opt.key === "auto" && draftKind === "all");
                                      return (
                                        <button
                                          key={opt.key}
                                          type="button"
                                          aria-pressed={active}
                                          onClick={() => setDraftKind(opt.key)}
                                          className={
                                            "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                            (active
                                              ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                              : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                          }
                                        >
                                          {opt.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* 价格上限（非实物福利的福利/好价类频道） */}
                                {!isOfflinePreset && showDealAdvanced && (
                                  <div>
                                    <div className="mb-1.5 text-[12px] font-semibold text-ink-900">{t("价格上限")}</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {[
                                        { key: "auto", label: t("不限") },
                                        { key: "free", label: t("仅白嫖 (0 元)") },
                                        { key: "5", label: t("≤ 5 元") },
                                        { key: "10", label: t("≤ 10 元") },
                                        { key: "30", label: t("≤ 30 元") },
                                        { key: "100", label: t("≤ 100 元") },
                                      ].map((opt) => {
                                        const active = draftPriceCap === opt.key || (opt.key === "auto" && draftPriceCap === "all");
                                        return (
                                          <button
                                            key={opt.key}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setDraftPriceCap(opt.key)}
                                            className={
                                              "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                              (active
                                                ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                            }
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {/* 获取方式 */}
                                {showDealAdvanced && (
                                  <div>
                                    <div className="mb-1.5 text-[12px] font-semibold text-ink-900">{t("获取方式")}</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {obtainOptions.map((opt) => {
                                        const active = draftObtain === opt.key || (isOfflinePreset && opt.key === "auto" && draftObtain === "all");
                                        return (
                                          <button
                                            key={opt.key}
                                            type="button"
                                            aria-pressed={active}
                                            title={opt.key !== "auto" && opt.key !== "all" ? t(OBTAIN_HINT[opt.key] ?? "") : undefined}
                                            onClick={() => setDraftObtain(opt.key)}
                                            className={
                                              "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                              (active
                                                ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                            }
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {/* 标题语言（仅含外文源频道显示） + 最低评分 */}
                                <div className={showLangFilter ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : ""}>
                                  {showLangFilter && (
                                    <div>
                                      <div className="mb-1.5 text-[12px] font-semibold text-ink-900">{t("标题语言")}</div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {(
                                          [
                                            { key: "all", label: t("全部") },
                                            { key: "zh", label: t("仅中文") },
                                            { key: "en", label: t("仅英文") },
                                          ] as const
                                        ).map((opt) => {
                                          const active = draftLang === opt.key;
                                          return (
                                            <button
                                              key={opt.key}
                                              type="button"
                                              aria-pressed={active}
                                              onClick={() => setDraftLang(opt.key)}
                                              className={
                                                "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                                (active
                                                  ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                  : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                              }
                                            >
                                              {opt.label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  <div>
                                    <div className="mb-1.5 text-[12px] font-semibold text-ink-900">{t("最低评分")}</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {[
                                        { key: "all", label: t("不限") },
                                        { key: "50", label: "≥ 50" },
                                        { key: "60", label: "≥ 60" },
                                        { key: "70", label: "≥ 70" },
                                      ].map((opt) => {
                                        const active = draftMinScore === opt.key;
                                        return (
                                          <button
                                            key={opt.key}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setDraftMinScore(opt.key)}
                                            className={
                                              "rounded-full border px-2.5 py-1 text-[11.5px] transition-colors " +
                                              (active
                                                ? "border-brand-border bg-brand-subtle font-medium text-accent"
                                                : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 hover:bg-surface-hover")
                                            }
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="mt-3.5 flex items-center justify-between border-t border-ink-100 pt-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDraftKind("auto");
                                    setDraftLang("all");
                                    setDraftPriceCap("auto");
                                    setDraftObtain("auto");
                                    setDraftMinScore("all");
                                    setKindFilter("auto");
                                    setLang("all");
                                    setPriceCap("auto");
                                    setObtain("auto");
                                    setMinScore("all");
                                    setAdvOpen(false);
                                  }}
                                  className="text-[12px] text-ink-500 transition-colors hover:text-ink-900"
                                >
                                  {t("重置高级筛选")}
                                </button>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setAdvOpen(false)}
                                    className="rounded-full px-3 py-1 text-[12px] text-ink-500 hover:bg-surface-hover hover:text-ink-800"
                                  >
                                    {t("取消")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setKindFilter(draftKind);
                                      setLang(draftLang);
                                      setPriceCap(draftPriceCap);
                                      setObtain(draftObtain);
                                      setMinScore(draftMinScore);
                                      setAdvOpen(false);
                                    }}
                                    className="rounded-full bg-solid px-4 py-1 text-[12px] font-medium text-on-solid transition-opacity hover:opacity-90"
                                  >
                                    {t("应用")}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-ink-200 lg:block" />

                      {/* 中区：高频一键开关 */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {showDealAdvanced && (
                          <button
                            type="button"
                            aria-pressed={lowPriceOnly}
                            onClick={() => setLowPriceOnly((v) => !v)}
                            title={t("仅显示破历史低价或低于近90天均价 15%+ 的标品商品")}
                            className={
                              "inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[12px] font-medium transition-colors active:scale-[0.97] " +
                              (lowPriceOnly
                                ? "border-deal-border bg-deal-subtle text-deal"
                                : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                            }
                          >
                            <span>📉 {t("破史低/低于均价")}</span>
                            {preset === "offline" && typeof offlineAi.data?.lowPriceCount === "number" && (
                              <span className={"font-mono text-[11px] tabular-nums " + (lowPriceOnly ? "text-deal/80" : "text-ink-400")}>
                                ({offlineAi.data.lowPriceCount})
                              </span>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          aria-pressed={unreadOnly}
                          onClick={() => setUnreadOnly((v) => !v)}
                          className={
                            "inline-flex h-8 items-center rounded-md border px-2.5 text-[12px] font-medium transition-colors active:scale-[0.97] " +
                            (unreadOnly
                              ? "border-brand-border bg-brand-subtle text-accent"
                              : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                          }
                        >
                          {t("未读")}
                        </button>
                      </div>

                      {/* 右区：排序 + 当前频道内筛选搜索（与左侧全站搜索相互独立） */}
                      <div className="ml-auto flex w-full shrink-0 items-center gap-1.5 sm:w-auto">
                        <div className="relative inline-flex shrink-0 items-center">
                          <ArrowUpDown size={12} className="pointer-events-none absolute left-2.5 text-ink-400" />
                          <select
                            value={sort}
                            onChange={(e) => setSort(e.target.value)}
                            className={
                              "h-8 cursor-pointer rounded-md border pl-7 text-[12px] font-medium outline-none transition-colors focus:border-accent " +
                              (sort !== "newest"
                                ? "border-brand-border bg-brand-subtle text-accent"
                                : "border-transparent bg-canvas text-ink-600 hover:bg-canvas-subtle hover:text-ink-900")
                            }
                            title={t("排序方式")}
                          >
                            <option value="newest">{t("最新")}</option>
                            <option value="score">{t("高分")}</option>
                            <option value="oldest">{t("最早")}</option>
                            <option value="expiring">{t("快截止")}</option>
                            {preset !== "news" && preset !== "info" && <option value="price_asc">{t("低价")}</option>}
                          </select>
                        </div>

                        <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none md:w-52">
                          <Search size={12} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-400" />
                          <input
                            type="text"
                            maxLength={300}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            onKeyDown={handleFeedSearchKeyDown}
                            aria-label={t("筛选当前频道")}
                            title={t("仅筛选当前频道（空格多词，-词排除；回车立即搜索，Esc 清空）")}
                            placeholder={t("搜「{channel}」…", {
                              channel: PRESETS.find((p) => p.key === preset)?.label ?? (preset === "rejected" ? t("已拦截") : t("当前频道")),
                            })}
                            className="h-8 w-full rounded-md border border-ink-200 bg-canvas pr-6 pl-7 text-[12px] text-ink-950 transition-colors outline-none placeholder:text-ink-400 focus:border-accent focus:bg-surface"
                          />
                          {search && (
                            <button
                              type="button"
                              onClick={clearSearch}
                              className="feed-search-clear absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                              title={t("清空当前频道搜索")}
                              aria-label={t("清空当前频道搜索")}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
                {/* 移动端：快捷视图与数据源折进这个面板，排在筛选条之后 */}
                <ActiveFilters
                  state={feedState}
                  onRemove={removeFilter}
                  onReset={resetFilters}
                  sourceName={sourceName}
                  categoryName={(category) => t(categoryLabelForPreset(category, preset))}
                  platforms={preset === "offline" ? offlinePlatforms : undefined}
                  channels={preset === "offline" ? offlineChannels : undefined}
                  lowPriceOnly={lowPriceOnly}
                  platformName={(k) => DEAL_PLATFORMS.find((p) => p.key === k)?.label ?? k}
                  channelName={(k) => DEAL_CHANNELS.find((c) => c.key === k)?.label ?? k}
                />
                {tab === "feed" && mobileFilterBar && (
                  <details className="mobile-source"><summary>{t("快捷视图与数据源")}</summary>{sourcePanelNode}</details>
                )}

              </div>
              {activeFilterCount > 0 && !mobileFilterBar && <div className="flex items-center justify-between gap-3 border-b border-ink-100 bg-brand-subtle/40 px-3.5 py-2 text-[12px] sm:hidden">
                <button type="button" onClick={() => setMobileFilterBar(true)} className="min-w-0 truncate text-ink-700">{t("已筛选 {n} 项", { n: activeFilterCount })}{source ? ` · ${sourceName(source)}` : ""}{categories.length ? ` · ${categories.map((cat) => t(categoryLabelForPreset(cat, preset))).join("、")}` : ""} · {t("查看条件")}</button>
                <button type="button" onClick={resetFilters} className="shrink-0 font-medium text-accent">{t("清除")}</button>
              </div>}


              {/* 列表容器固定最小视口高度 + 零占位顶部细进度条：切换 Tab 时保留旧列表平滑过渡，不塌陷、不闪骨架屏、不顶起页脚 */}
              <div className="relative min-h-[62vh]">
                {items.isStale && (
                  <div
                    role="progressbar"
                    aria-label={t("切换加载中")}
                    className="feed-progress-track pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-brand-subtle"
                  >
                    <div className="feed-progress-bar h-full rounded-full bg-accent-solid" />
                  </div>
                )}

                {items.error && (
                  <div role="alert" className="mx-3.5 my-3 rounded-lg border border-alert-border bg-alert-subtle p-4 text-[13px] text-alert sm:mx-6">
                    {t("加载失败：")}{items.error} <button type="button" onClick={items.reload} className="ml-2 underline">{t("重新加载")}</button>
                  </div>
                )}

                {/* 仅在首次冷启动尚无任何数据时展示骨架占位；Tab 切换已有内容时不闪烁骨架屏 */}
                {items.loading && !items.data && (
                  <div role="status" aria-label={t("资源加载中")} className="divide-y divide-ink-100">
                    {Array.from({ length: 8 }, (_, index) => (
                      <div key={index} className="flex items-center gap-4 px-3.5 py-4 sm:px-6">
                        <div className="h-4 w-9 rounded bg-ink-100" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3.5 w-2/3 rounded bg-ink-100" />
                          <div className="h-2.5 w-1/3 rounded bg-ink-100" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {visible.length > 0 && (
                  viewMode === "compact" ? (
                    <div className={"transition-opacity duration-150 " + (items.isStale ? "opacity-60" : "opacity-100")}>
                      {visible.map((item) => (
                        <Fragment key={item.id}>
                          <CompactRow
                            item={item}
                            showSummary={showRowSummary || preset === "offline" || preset === "rejected"}
                            sourceName={sourceName}
                            selected={detail?.id === item.id}
                            onPatch={patch}
                            onOpen={setDetail}
                            onQuickBlock={setQuickBlock}
                            onCopyCode={copyCode}
                            onAffiliateCopy={adminReady ? copyAffiliate : undefined}
                            onQuickRestore={adminReady ? quickRestoreItem : undefined}
                            expanded={relatedOpen === item.id}
                            onToggleRelated={(id) => setRelatedOpen((cur) => (cur === id ? null : id))}
                          />
                          {relatedOpen === item.id && relatedMap[item.id] ? (
                            <div className="pop-enter border-b border-ink-100 bg-surface-hover px-3.5 py-2 sm:px-6">
                              <div className="mb-1 text-[11px] font-medium text-ink-500">
                                {t("同一事件 / 福利的其他 {n} 条来源报道", { n: relatedMap[item.id]!.length })}
                              </div>
                              <ul className="space-y-1">
                                {relatedMap[item.id]!.map((r) => (
                                  <li key={r.id} className="flex items-center gap-2 text-[12px]">
                                    <span className="w-20 shrink-0 truncate text-ink-500 sm:w-28">{r.sourceName ?? r.source_id}</span>
                                    <a
                                      href={r.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="truncate text-ink-700 hover:text-accent hover:underline"
                                    >
                                      {r.title}
                                    </a>
                                    <span className="shrink-0 font-mono text-[11px] text-ink-400">
                                      {String(r.first_seen_at).slice(5, 16).replace("T", " ")}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </Fragment>
                      ))}
                    </div>
                  ) : (
                    <div
                      className={
                        "transition-opacity duration-150 " +
                        (items.isStale ? "opacity-60 " : "opacity-100 ") +
                        (viewMode === "grid3"
                          ? "grid grid-cols-1 gap-3.5 px-3.5 py-3 md:grid-cols-2 xl:grid-cols-3 sm:px-6 sm:py-4"
                          : "grid grid-cols-1 gap-3.5 px-3.5 py-3 md:grid-cols-2 sm:px-6 sm:py-4")
                      }
                    >
                      {visible.map((item) => (
                        <ItemCard
                          key={item.id}
                          item={item}
                          sourceName={sourceName}
                          onPatch={patch}
                          onOpen={setDetail}
                          onQuickBlock={setQuickBlock}
                          onCopyCode={copyCode}
                          onAffiliateCopy={adminReady ? copyAffiliate : undefined}
                          onQuickRestore={adminReady ? quickRestoreItem : undefined}
                          expanded={relatedOpen === item.id}
                          relatedItems={relatedOpen === item.id ? relatedMap[item.id] : undefined}
                          onToggleRelated={(id) => setRelatedOpen((cur) => (cur === id ? null : id))}
                        />
                      ))}
                    </div>
                  )
                )}

                {!items.loading && !items.isStale && !items.error && !visible.length && (
                  <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
                    <Radar size={28} className="text-ink-300" />
                    <div className="text-[17px] font-medium text-ink-900">{preset === "hidden" ? t("还没有已关闭的内容") : preset === "starred" ? t("还没有符合条件的收藏") : t("当前条件下暂无内容")}</div>
                    <p className="max-w-md text-[13px] leading-relaxed text-ink-500">
                      {preset === "hidden" ? t("列表里点“不想看”的内容会来到这里，需要时可恢复。") : preset === "starred" ? t("点资源旁的星标即可收藏；已收藏但未显示时，可先清除筛选。") : t("「{channel}」暂时没有匹配结果，可以清除条件或浏览全部收录。", { channel: PRESETS.find((p) => p.key === preset)?.label ?? t("当前频道") })}
                    </p>
                    {preset === "pan" && isPublicSite && <p className="max-w-md text-[12px] leading-relaxed text-ink-500">{t("网盘与网课条目的可见范围由站点访问策略决定；第三方分享请核对来源与版权。")}</p>}
                    <div className="flex gap-2">
                      {activeFilterCount > 0 && <button type="button" onClick={resetFilters} className="rounded-md border border-ink-200 px-4 py-2 text-[12px] font-medium text-ink-700 hover:bg-ink-100">{t("清除当前条件")}</button>}
                      <button type="button" onClick={() => { resetFilters(); setPreset("all"); }} className="rounded-md bg-solid px-4 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover">{t("浏览全部收录")}</button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === "rebang" && (
            <RebangPanel
              key={me ? `u-${me.id}` : adminReady ? "admin" : "guest"}
              search={rebangSearch}
              onSearchChange={setRebangSearch}
              onNotify={notify}
              canManage={adminReady || Boolean(me)}
              canManageCustomSources={adminReady}
              storageScope={me ? `u_${me.id}` : adminReady ? "admin" : "guest"}
              onRequestLogin={!me && bootData?.loginEnabled ? () => { setAuthHash(null); setAuthOpen(true); } : undefined}
            />
          )}

          {tab === "search" && (
            <SearchPage
              key={`${searchSeed.q}|${searchSeed.sources.join(",")}`}
              initialQuery={searchSeed.q}
              initialSources={searchSeed.sources}
            />
          )}
          {tab === "hot" && (
            <HotPanel
              report={hot.data}
              loading={hot.loading}
              error={hot.error}
              hours={hotHours}
              scope={hotScope}
              onHours={setHotHours}
              onScope={setHotScope}
              onReload={hot.reload}
              onSearchWord={(w) => handleTab("feed", { ...DEFAULT_FEED_STATE, search: w, preset: hotScope === "news" ? "news" : hotScope === "info" ? "info" : hotScope === "deals" ? "verified" : "all" })}
              onJumpCategory={(cat) => {
                const targetPreset =
                  hotScope === "news" || cat === "news"
                    ? "news"
                    : hotScope === "info" || cat === "stock" || cat === "tech" || cat === "finance"
                      ? "info"
                      : "all";
                handleTab("feed", { ...DEFAULT_FEED_STATE, preset: targetPreset, categories: [cat] });
              }}
              onOpenItem={async (id) => {
                const epoch = overlayEpoch.current;
                const found = items.data?.items?.find((it) => it.id === id);
                if (found) {
                  setDetail(found);
                  return;
                }
                try {
                  const res = await fetch("/api/items/" + id);
                  if (res.ok) {
                    const item = (await res.json()) as Item;
                    if (epoch !== overlayEpoch.current) return;
                    setDetail(item);
                    return;
                  }
                } catch {
                  /* 回退到资源流 */
                }
                if (epoch === overlayEpoch.current) handleTab("feed");
              }}
              sourceName={sourceName}
            />
          )}

          {tab === "digest" && (
            <DigestPanel
              digests={digests.data?.digests ?? []}
              detail={digestDetail}
              pickedDate={pickedDate}
              onPickDate={setPickedDate}
              canAdmin={adminReady}
              onRunDaily={async () => {
                notify(t("正在生成今日精选…"));
                const res = await fetch("/api/digests/run", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { date?: string; count?: number; error?: string };
                if (!res.ok) notify(data.error ?? t("生成失败"));
                else notify(t("已生成 {n} 条精选", { n: data.count ?? 0 }));
                digests.reload();
                setPickedDate(res.ok && data.date ? data.date : null);
                digestDetail.reload();
              }}
              sourceName={sourceName}
              onPatch={patch}
              onOpen={setDetail}
              onQuickBlock={setQuickBlock}
              onCopyCode={copyCode}
              onRunWeekly={async () => {
                notify(t("正在汇总本周精选…"));
                const res = await fetch("/api/digests/weekly", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { date?: string; count?: number; error?: string; pushed?: boolean };
                if (!res.ok) notify(data.error ?? t("生成失败"));
                else notify(t("周报已生成 {n} 条{suffix}", { n: data.count ?? 0, suffix: data.pushed ? t("，已发 Telegram") : "" }));
                digests.reload();
                setPickedDate(res.ok && data.date ? data.date : null);
                digestDetail.reload();
              }}
            />
          )}

          {canConfigure && !configurationLoading && !configurationError && tab === "rules" && (
            <RulesPanel
              key={configScopeKey}
              allowRegex={effectiveScope === "site" && adminReady}
              subscriptions={subs.data?.subscriptions ?? []}
              rules={blockRules.data?.rules ?? []}
              presets={blockRules.data?.presets ?? []}
              totalBlocked={blockRules.data?.totalBlocked ?? 0}
              sources={sources.data?.sources ?? []}
              blockedPreview={blockedPreview}
              sourceName={sourceName}
              onAddSub={addSubscription}
              onRemoveSub={removeSubscription}
              onJumpToSubscribed={(kw) => handleTab("feed", { ...DEFAULT_FEED_STATE, preset: "all", search: kw })}
              onAddRule={addRule}
              onImportPresets={async () => {
                const res = await fetch(rulesBase + "/block-rules", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ presets: true }),
                });
                if (!res.ok) { notify(t("导入屏蔽词失败")); return; }
                blockRules.reload();
                items.reload();
                stats.reload();
                notify(t("已导入常见噪音屏蔽词"));
              }}
              onToggleRule={async (id, enabled) => {
                const res = await fetch(rulesBase + "/block-rules/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ enabled }),
                });
                if (!res.ok) { notify(t("修改规则失败")); return; }
                blockRules.reload();
                items.reload();
                setBlockedPreview(null);
              }}
              onDeleteRule={async (id) => {
                const res = await fetch(rulesBase + "/block-rules/" + id, { method: "DELETE" });
                if (!res.ok) { notify(t("删除规则失败")); return; }
                blockRules.reload();
                items.reload();
                stats.reload();
                setBlockedPreview(null);
                notify(t("规则已删除，相关条目已恢复显示"));
              }}
              onLoadBlockedPreview={async () => {
                const res = await fetch("/api/items?includeBlocked=1&limit=80&sort=newest");
                const data = (await res.json()) as { items: Item[] };
                setBlockedPreview(data.items);
              }}
              onTierChanged={() => {
                refreshAll();
                offlineAi.reload();
              }}
              onNotify={notify}
            />
          )}

          {pushBase && !configurationLoading && !configurationError && tab === "push" && (
            <PushPanel
              key={configScopeKey}
              payload={push.data}
              preview={pushPreview}
              logs={pushLogs.data?.logs ?? []}
              sources={sources.data?.sources ?? []}
              onSave={async (p: Partial<PushSettings>) => {
                const res = await fetch(pushBase ?? "/api/push", {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(p),
                });
                if (!res.ok) {
                  const error = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? t("保存失败");
                  notify(error);
                  throw new Error(error);
                }
                push.reload();
                setPushPreview(null);
                notify(t("推送规则已保存"));
              }}
              onPreview={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/preview?limit=6");
                if (!res.ok) { notify(t("试算失败，请稍后重试")); return; }
                setPushPreview((await res.json()) as PushPreview);
              }}
              onFlush={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/flush", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { sent?: number; queued?: number; error?: string };
                if (!res.ok) { notify(data.error ?? t("发送失败")); return; }
                notify(t("已发送 {sent} 条，队列剩 {queued} 条", { sent: data.sent ?? 0, queued: data.queued ?? 0 }));
                push.reload();
                pushLogs.reload();
                setPushPreview(null);
              }}
              onTest={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/test", { method: "POST" });
                const data = await res.json().catch(() => ({})) as { error?: string };
                notify(res.ok ? t("测试消息已发送到当前渠道") : data.error ?? t("推送未启用或缺少凭据"));
                pushLogs.reload();
              }}
            />
          )}

          {adminReady && tab === "ai" && (
            <AiPanel
              data={ai.data}
              sources={sources.data?.sources ?? []}
              reload={ai.reload}
              onNotify={notify}
              sourceName={sourceName}
              onOpenItem={async (id) => {
                const epoch = overlayEpoch.current;
                const found = items.data?.items?.find((it) => it.id === id);
                if (found) {
                  setDetail(found);
                  return;
                }
                try {
                  const res = await fetch("/api/items/" + id);
                  if (res.ok) {
                    const item = (await res.json()) as Item;
                    if (epoch !== overlayEpoch.current) return;
                    setDetail(item);
                  }
                } catch {
                  /* ignore */
                }
              }}
            />
          )}

          {adminReady && tab === "affiliate" && <AffiliatePanel onNotify={notify} />}

          {tab === "me" && !me && bootData && <div className="space-y-3 py-10">
            <h2 className="text-[17px] font-semibold text-ink-950">{t("登录后查看账号与通知")}</h2>
            <p className="text-[13px] text-ink-500">{t("未登录时，收藏和屏蔽保存在当前浏览器中。")}</p>
            {bootData.loginEnabled && <button type="button" className="rounded-md bg-solid px-4 py-2 text-[13px] text-on-solid" onClick={() => { setAuthHash(null); setAuthOpen(true); }}>{t("登录")}</button>}
            <button type="button" className="scope-link ml-3" onClick={() => handleTab("feed")}>{t("回到资源流")}</button>
          </div>}
          {me && tab === "me" && bootData && <UserPushPanel key={me.id} boot={bootData} onProfileUpdated={boot.reload} />}
          {adminReady && tab === "site" && <SiteAdminPanel onPublicConfigChange={boot.reload} />}
          {adminReady && tab === "ops" && (
            <OpsPanel
              onClassificationChanged={() => { refreshAll(); hot.reload(); digestDetail.reload(); }}
              sources={sources.data?.sources ?? []}
              runs={runs.data?.runs ?? []}
              sourceName={sourceName}
              onCollectSource={async (id) => {
                const isCookieSite = id === "zhihu-search" || id === "xhs-search" || id === "xiaoheihe-search";
                notify(isCookieSite ? t("正在通过 VPS Cookie 采集（约 15-40 秒）…") : t("正在采集…"));
                const res = await fetch(`/api/sources/${id}/collect`, { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as {
                  ok?: boolean;
                  error?: string;
                  summary?: { inserted: number; fetched: number; status: string };
                };
                if (!res.ok || data.ok === false || data.summary?.status === "failed") {
                  notify(data.error ?? t("采集失败"));
                } else {
                  notify(t("完成：抓取 {fetched}，新增 {inserted}", { fetched: data.summary?.fetched ?? 0, inserted: data.summary?.inserted ?? 0 }));
                }
                refreshAll();
              }}
              onToggleSource={async (id, enabled) => {
                await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ enabled }),
                });
                sources.reload();
                notify(enabled ? t("已启用该源") : t("已禁用该源"));
              }}
              onChangeInterval={async (id, sec) => {
                await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ interval_sec: sec }),
                });
                sources.reload();
                notify(t("采集周期已改为 {interval}", { interval: formatInterval(sec) }));
              }}
              onAddRss={async (name, url, intervalSec, kindHint, categoryHint, fixedCategory) => {
                notify(t("正在添加并试采…"));
                const res = await fetch("/api/sources", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ name, url, intervalSec, kindHint, categoryHint, fixedCategory }),
                });
                const data = (await res.json().catch(() => ({}))) as {
                  error?: string;
                  summary?: { fetched: number; inserted: number; status: string; error?: string };
                };
                if (!res.ok) notify(data.error ?? t("添加失败"));
                else if (data.summary?.status === "failed") notify(t("已添加，但首次采集失败：{error}", { error: data.summary.error ?? "" }));
                else notify(t("已添加，抓取 {fetched} 条，新增 {inserted}", { fetched: data.summary?.fetched ?? 0, inserted: data.summary?.inserted ?? 0 }));
                refreshAll();
              }}
              onUpdateSource={async (id, patch) => {
                const res = await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(patch),
                });
                const data = (await res.json().catch(() => ({}))) as { error?: string; reclassified?: number };
                if (!res.ok) {
                  notify(data.error ?? t("保存失败"));
                  return false;
                }
                // Commit the acknowledged config locally before closing/reopening the editor.
                // A background refresh must not make immediate re-edit show the previous values.
                sources.update((current) => current ? { ...current, sources: current.sources.map((source) => source.id === id ? { ...source, ...patch } : source) } : current);
                refreshAll();
                hot.reload();
                digestDetail.reload();
                notify(data.reclassified ? t("配置已更新，{n} 条历史资源已重新归类", { n: data.reclassified }) : t("数据源配置已更新"));
                return true;
              }}
              onDeleteSource={async (id) => {
                const res = await fetch("/api/sources/" + id, { method: "DELETE" });
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) {
                  notify(data.error ?? t("删除失败"));
                  return false;
                }
                refreshAll();
                notify(t("已删除自定义数据源"));
                return true;
              }}
              onNotify={notify}
            />
          )}
          </Suspense>
        </main>

        <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 px-3.5 py-3 text-[12px] text-ink-400 sm:px-6">
          <span>{t("资源雷达 · 多源聚合 · 浏览筛选与通知配置独立")}</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink-500 hover:text-accent" aria-label={t("GitHub 主仓库")}><Github size={12} /> GitHub</a>
          <span className="font-mono tabular-nums">
            {t("{active} 条在库 · {unread} 条未读", { active: stats.data?.totals.active ?? 0, unread: stats.data?.totals.unread ?? 0 })}
          </span>
          <span className="w-full text-[11px] leading-relaxed text-ink-400">
            {t("本站仅聚合公开渠道的资源标题与原始链接，不存储、不代理、不转存任何文件。如权利人认为内容侵权，请联系删除，本站将在收到通知后第一时间下架。")}
          </span>
        </footer>
      </div>

      {detail && (
        <ItemDetailDrawer
          item={detail}
          loading={detailLoading}
          error={detailError}
          onRetry={() => setDetailNonce((n) => n + 1)}
          sourceName={sourceName}
          hasPrev={currentIndex > 0}
          hasNext={currentIndex >= 0 && currentIndex < visible.length - 1}
          onPrev={() => currentIndex > 0 && setDetail(visible[currentIndex - 1] ?? null)}
          onNext={() => currentIndex >= 0 && currentIndex < visible.length - 1 && setDetail(visible[currentIndex + 1] ?? null)}
          onClose={() => setDetail(null)}
          onPatch={patch}
          onClassificationSave={adminReady ? async (id, update) => {
            const response = await fetch(`/api/admin/items/${id}/classification`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(update) });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error ?? t("保存分类失败"));
            // A fresh detail carries personal state and manual metadata without crossing user/admin scopes.
            const fullResponse = await fetch(`/api/items/${id}`);
            if (fullResponse.ok) {
              const full = await fullResponse.json() as Item;
              setDetail((current) => current?.id === id ? full : current);
            }
            refreshAll(); hot.reload(); digestDetail.reload();
          } : undefined}
          onAiFeedback={adminReady ? async (payload) => {
            const response = await fetch("/api/ai/feedback", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(payload),
            });
            const result = (await response.json()) as { ok?: boolean; error?: string; autoDistillTriggered?: boolean };
            if (!response.ok || !result.ok) {
              const msg = result.error ?? t("记录 AI 纠偏失败");
              notify(msg);
              throw new Error(msg);
            }
            const fullResponse = await fetch(`/api/items/${payload.itemId}`);
            if (fullResponse.ok) {
              const full = (await fullResponse.json()) as Item;
              setDetail((current) => (current?.id === payload.itemId ? full : current));
            }
            refreshAll();
            offlineAi.reload();
            ai.reload();
            notify(
              result.autoDistillTriggered
                ? t("已记入 AI 纠偏记忆，后台正在自动总结新偏好铁律…")
                : payload.action === "confirm_ok"
                  ? t("已确认 AI 判定无误")
                  : payload.action === "override_reject"
                    ? t("已误放拦截并教给 AI，可在「已拦截」Tab 中随时查看或放行")
                    : payload.action === "override_keep"
                      ? t("已误杀放行并恢复到列表（同时教给 AI）")
                      : t("已纠偏并教给 AI，后续同类条目将自动遵循"),
            );
          } : undefined}
          onQuickBlock={setQuickBlock}
          onCopyCode={copyCode}
          onOpenAffiliateConfig={adminReady ? () => handleTab("affiliate") : undefined}
          onUserTierSet={Boolean(me) || (!isPublicSite && adminReady) ? async (itemId, tier) => {
            const res = await fetch(`/api/tier/items/${itemId}`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ tier }),
            });
            const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) {
              notify(data.error ?? t("保存个人调级失败"));
              return;
            }
            const fullRes = await fetch(`/api/items/${itemId}`);
            if (fullRes.ok) {
              const full = (await fullRes.json()) as Item;
              setDetail((current) => (current?.id === itemId ? full : current));
            }
            refreshAll();
            offlineAi.reload();
            notify(t("已按你的选择锁定档位"));
          } : undefined}
          onUserTierClear={Boolean(me) || (!isPublicSite && adminReady) ? async (itemId) => {
            const res = await fetch(`/api/tier/items/${itemId}`, { method: "DELETE" });
            if (!res.ok) { notify(t("恢复默认失败")); return; }
            const fullRes = await fetch(`/api/items/${itemId}`);
            if (fullRes.ok) {
              const full = (await fullRes.json()) as Item;
              setDetail((current) => (current?.id === itemId ? full : current));
            }
            refreshAll();
            offlineAi.reload();
            notify(t("已恢复默认档位"));
          } : undefined}
          onSaveTierPref={Boolean(me) || (!isPublicSite && adminReady) ? async (payload) => {
            const res = await fetch("/api/tier/preferences", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(payload),
            });
            const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) {
              notify(data.error ?? t("保存个人偏好失败"));
              return;
            }
            if (detail) {
              const fullRes = await fetch(`/api/items/${detail.id}`);
              if (fullRes.ok) {
                const full = (await fullRes.json()) as Item;
                setDetail((current) => (current?.id === detail.id ? full : current));
              }
            }
            refreshAll();
            offlineAi.reload();
            notify(t("已保存同类自动归类规则，新老条目立即生效"));
          } : undefined}
          onAdminTierSet={adminReady ? async (itemId, tier) => {
            const res = await fetch(`/api/admin/tier/items/${itemId}`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ tier }),
            });
            const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) {
              notify(data.error ?? t("设置全站默认档位失败"));
              return;
            }
            const fullRes = await fetch(`/api/items/${itemId}`);
            if (fullRes.ok) {
              const full = (await fullRes.json()) as Item;
              setDetail((current) => (current?.id === itemId ? full : current));
            }
            refreshAll();
            offlineAi.reload();
            notify(t("已更新全站默认档位（不会覆盖用户已手动选择的分类）"));
          } : undefined}
          onAdminTierClear={adminReady ? async (itemId) => {
            const res = await fetch(`/api/admin/tier/items/${itemId}`, { method: "DELETE" });
            if (!res.ok) { notify(t("清除全站默认覆盖失败")); return; }
            const fullRes = await fetch(`/api/items/${itemId}`);
            if (fullRes.ok) {
              const full = (await fullRes.json()) as Item;
              setDetail((current) => (current?.id === itemId ? full : current));
            }
            refreshAll();
            offlineAi.reload();
            notify(t("已清除管理员单条默认覆盖"));
          } : undefined}
          onOpenTierPreferences={canConfigure ? () => handleTab("rules") : undefined}
        />
      )}

      {quickBlock && (
        <QuickBlockModal
          item={quickBlock}
          sourceName={sourceName}
          onClose={() => setQuickBlock(null)}
          onAddRule={quickBlockAdd}
        />
      )}

      <Toast message={toast} />

      {welcomeOpen && bootData && (
        <WelcomeModal
          boot={bootData}
          onClose={closeWelcome}
          onLogin={() => {
            closeWelcome();
            setAuthHash(null);
            setAuthOpen(true);
          }}
        />
      )}

      {authOpen && bootData && (
        <AuthModal
          boot={bootData}
          initialHash={authHash}
          onClose={() => setAuthOpen(false)}
          onDone={() => {
            setAuthOpen(false);
            clearToken();
            setAdminAuthed(false);
            clearApiSwrCache();
            setDetail(null);
            setWorkspaceScope("personal");
            const isAdminOnlyTab = tab === "admin" || tab === "ai" || tab === "ops" || tab === "site" || tab === "affiliate";
            const nextTab: Tab = isAdminOnlyTab ? "feed" : tab;
            const p = new URLSearchParams(location.search);
            p.delete("workspace");
            const qs = p.toString() ? "?" + p.toString() : "";
            history.replaceState(history.state, "", tabUrl(location.pathname, qs, nextTab));
            if (isAdminOnlyTab) setTab("feed");
            if (preset === "rejected" || preset === "review") setPreset("verified");
            boot.reload();
            void reloadAdminCheck();
            setTimeout(() => {
              items.reload();
              stats.reload();
              sources.reload();
            }, 250);
          }}
        />
      )}

      {globalSearchOpen && (
        <GlobalSearchModal
          storageScope={me ? `u_${me.id}` : adminReady ? "admin" : "guest"}
          sourceName={sourceName}
          onClose={() => setGlobalSearchOpen(false)}
          onSelectItem={(item) => setDetail(item)}
          onViewAllItems={(q) => handleTab("feed", { ...DEFAULT_FEED_STATE, preset: "all", search: q })}
          onViewAllRebang={(q) => {
            setRebangSearch(q);
            handleTab("rebang");
          }}
          onExternalSearch={(q) => {
            history.replaceState(null, "", searchUrl(location.pathname, location.search, q, []));
            setSearchSeed({ q, sources: [] });
            setTab("search");
          }}
          onJumpChannel={(ch) => {
            if (ch.type === "rebang") {
              handleTab("rebang");
            } else if (ch.type === "search") {
              history.replaceState(null, "", searchUrl(location.pathname, location.search, "", []));
              setSearchSeed({ q: "", sources: [] });
              setTab("search");
            } else {
              handleTab("feed", { ...DEFAULT_FEED_STATE, preset: ch.key });
            }
          }}
        />
      )}

      {rssOpen && bootData && <RssModal boot={bootData} currentQuery={query} onClose={() => setRssOpen(false)} />}

      {logoutConfirmOpen && (
        <Dialog
          label={t("确认退出登录")}
          onClose={() => { if (!loggingOut) setLogoutConfirmOpen(false); }}
          className="max-w-[380px]"
        >
          <div className="sheet-enter panel w-full max-w-[380px] overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <LogOut size={15} className="text-alert" />
                <h2 className="text-[15px] font-semibold text-ink-950">{t("确认退出登录")}</h2>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setLogoutConfirmOpen(false)}
                className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-50"
                title={t("关闭")}
              >
                <X size={14} />
              </button>
            </div>
            <div className="px-5 py-4 text-[13px] leading-relaxed text-ink-600">
              {t("退出当前账号「{name}」后将返回访客视图，已保存的个人收藏、屏蔽与热榜配置不会丢失，随时可重新登录。", {
                name: me?.name ?? me?.username ?? "",
              })}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-ink-100 bg-surface-hover px-5 py-3">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setLogoutConfirmOpen(false)}
                className="rounded-lg border border-ink-200 bg-surface px-3.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
              >
                {t("取消")}
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-alert-solid px-3.5 py-1.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-60"
              >
                {loggingOut ? <Loader2 size={12} className="animate-spin" /> : <LogOut size={12} />}
                {t("确认退出")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
