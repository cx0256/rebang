import { useEffect, useState } from "react";
import { AlertTriangle, Github, KeyRound, Loader2, LogIn, Ticket, UserPlus, X } from "lucide-react";
import type { Bootstrap } from "../lib/session.ts";
import { clearAdminSession } from "../lib/auth.ts";
import { t } from "../lib/i18n.ts";
import { Dialog } from "./Dialog.tsx";

const HASH_MESSAGES: Record<string, string> = {
  "login-disabled": t("站点当前已关闭登录"),
  "login-unconfigured": t("站点还没配置 LINUX DO 登录凭据"),
  "login-failed": t("登录失败，请重试"),
  "login-state-mismatch": t("登录状态校验失败（可能链接过期），请重新发起登录"),
  "login-inactive": t("该 LINUX DO 账号未激活"),
  "login-silenced": t("该 LINUX DO 账号处于禁言状态，暂时无法登录"),
  "login-trust": t("信任等级不足，站点设置了登录门槛"),
  "login-banned": t("该账号已被站点停用"),
  "register-closed": t("站点当前已停止新用户注册（老用户仍可正常登录）"),
  "quota-full": t("站点注册名额已满，暂时停止新用户注册（老用户仍可正常登录）"),
  "invite-invalid": t("邀请码无效或已用完"),
};

export function AuthModal({
  boot,
  initialHash,
  onClose,
  onDone,
}: {
  boot: Bootstrap;
  initialHash?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [inviteMode, setInviteMode] = useState(initialHash === "invite-required");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    initialHash ? (HASH_MESSAGES[initialHash] ?? null) : null,
  );

  const canRegister = boot.registrationMode !== "closed";
  const hasOAuth = boot.oauthConfigured || boot.githubConfigured;

  useEffect(() => {
    if (initialHash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [initialHash]);

  const startLogin = (code?: string, provider: "linuxdo" | "github" = "linuxdo") => {
    // 发起普通账号 OAuth 登录前先清除本页管理 Token，避免回跳后残留管理权限
    clearAdminSession();
    const q = code?.trim() ? "?invite=" + encodeURIComponent(code.trim()) : "";
    window.location.href = `/api/auth/${provider}/login` + q;
  };

  const submitLocalAuth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError(null);
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setError(t("请输入用户名"));
      return;
    }
    if (!password) {
      setError(t("请输入密码"));
      return;
    }
    if (mode === "register") {
      if (password.length < 6) {
        setError(t("密码长度至少 6 位"));
        return;
      }
      if (password !== confirmPassword) {
        setError(t("两次输入的密码不一致"));
        return;
      }
      if (boot.registrationMode === "invite" && !invite.trim()) {
        setError(t("站点开启了邀请码注册，请填写邀请码"));
        return;
      }
    }

    setBusy(mode);
    try {
      const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const payload =
        mode === "register"
          ? {
              username: trimmedUser,
              password,
              name: displayName.trim() || undefined,
              invite: invite.trim() || undefined,
            }
          : { username: trimmedUser, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(data.error ?? (mode === "register" ? t("注册失败，请重试") : t("登录失败，请重试")));
        return;
      }
      clearAdminSession();
      onDone();
    } catch {
      setError(t("网络异常，请重试"));
    } finally {
      setBusy(null);
    }
  };

  const devLogin = async (preset: "alice" | "bob") => {
    setBusy(preset);
    setError(null);
    try {
      const res = await fetch("/api/auth/dev-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ preset }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; needInvite?: boolean; message?: string };
      if (!res.ok) {
        setError(data.error ?? t("本地测试登录失败"));
        return;
      }
      // 邀请码模式下后端会返回 needInvite：切到补码界面，走和真实 OAuth 一样的准入
      if (data.needInvite) {
        setInviteMode(true);
        setError(data.error ?? data.message ?? null);
        return;
      }
      clearAdminSession();
      onDone();
    } catch {
      setError(t("网络异常，请重试"));
    } finally {
      setBusy(null);
    }
  };

  const submitInvite = async () => {
    if (!invite.trim()) return;
    setBusy("invite");
    setError(null);
    try {
      const res = await fetch("/api/auth/redeem-invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: invite.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; expired?: boolean };
      if (!res.ok) {
        setError(data.error ?? t("邀请码校验失败"));
        return;
      }
      clearAdminSession();
      onDone();
    } catch {
      setError(t("网络异常，请重试"));
    } finally {
      setBusy(null);
    }
  };

  const modalTitle = inviteMode
    ? t("输入邀请码完成注册")
    : mode === "register"
      ? t("注册资源雷达账号")
      : t("登录资源雷达");

  return (
    <Dialog label={modalTitle} onClose={onClose} className="max-w-[420px]">
      <div className="sheet-enter panel w-full max-w-[420px] overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
          <div>
            <h2 className="text-[17px] font-semibold text-ink-950">{modalTitle}</h2>
            <p className="mt-0.5 text-[12px] text-ink-500">
              {inviteMode
                ? t("你的登录身份已验证，再填一枚邀请码即可开通账号")
                : t("独立保存你的收藏、屏蔽、热榜标签页与个人推送规则")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900"
            title={t("关闭")}
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-alert-border bg-alert-subtle px-3 py-2 text-[12px] text-alert">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {inviteMode ? (
            <>
              <label className="block">
                <span className="text-[12px] font-medium text-ink-700">{t("邀请码")}</span>
                <input
                  value={invite}
                  onChange={(e) => setInvite(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitInvite();
                  }}
                  placeholder="FR-XXXX-XXXX"
                  maxLength={32}
                  autoFocus
                  className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 font-mono text-[13px] tracking-wider text-ink-950 outline-none focus:border-accent"
                />
              </label>
              <button
                type="button"
                onClick={() => void submitInvite()}
                disabled={busy === "invite" || !invite.trim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
              >
                {busy === "invite" ? <Loader2 size={14} className="animate-spin" /> : <Ticket size={14} />}
                {t("验证并完成注册")}
              </button>
              <p className="text-[11px] leading-relaxed text-ink-500">
                {t("凭证 10 分钟内有效。过期了就关掉这个窗口重新发起登录。")}
              </p>
            </>
          ) : (
            <>
              {boot.loginEnabled ? (
                <>
                  {/* 登录 / 注册 切换 */}
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-hover p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMode("login");
                        setError(null);
                      }}
                      className={
                        "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition-colors " +
                        (mode === "login"
                          ? "bg-surface text-ink-950 shadow-sm"
                          : "text-ink-500 hover:text-ink-900")
                      }
                    >
                      <KeyRound size={12} /> {t("账号登录")}
                    </button>
                    <button
                      type="button"
                      disabled={!canRegister}
                      onClick={() => {
                        setMode("register");
                        setError(null);
                      }}
                      title={!canRegister ? t("站点当前已停止新用户注册") : undefined}
                      className={
                        "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 " +
                        (mode === "register"
                          ? "bg-surface text-ink-950 shadow-sm"
                          : "text-ink-500 hover:text-ink-900")
                      }
                    >
                      <UserPlus size={12} />
                      {canRegister ? t("注册新账号") : t("已暂停注册")}
                    </button>
                  </div>

                  {/* 用户名 + 密码表单 */}
                  <form onSubmit={(e) => void submitLocalAuth(e)} className="space-y-2.5">
                    <label className="block">
                      <span className="text-[12px] font-medium text-ink-700">{t("用户名")}</span>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        autoComplete="username"
                        autoFocus
                        maxLength={24}
                        placeholder={mode === "register" ? t("2-24 位字母、数字、中文或下划线") : t("输入用户名")}
                        className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[13px] text-ink-950 outline-none focus:border-accent"
                      />
                    </label>

                    {mode === "register" && (
                      <label className="block">
                        <span className="text-[12px] font-medium text-ink-700">
                          {t("显示昵称")} <span className="font-normal text-ink-400">{t("（可选）")}</span>
                        </span>
                        <input
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          maxLength={32}
                          placeholder={t("留空则默认使用用户名")}
                          className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[13px] text-ink-950 outline-none focus:border-accent"
                        />
                      </label>
                    )}

                    <label className="block">
                      <span className="text-[12px] font-medium text-ink-700">{t("密码")}</span>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete={mode === "register" ? "new-password" : "current-password"}
                        maxLength={128}
                        placeholder={mode === "register" ? t("至少 6 位字符") : t("输入密码")}
                        className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[13px] text-ink-950 outline-none focus:border-accent"
                      />
                    </label>

                    {mode === "register" && (
                      <label className="block">
                        <span className="text-[12px] font-medium text-ink-700">{t("确认密码")}</span>
                        <input
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          autoComplete="new-password"
                          maxLength={128}
                          placeholder={t("再次输入密码")}
                          className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[13px] text-ink-950 outline-none focus:border-accent"
                        />
                      </label>
                    )}

                    {mode === "register" && boot.registrationMode === "invite" && (
                      <label className="block">
                        <span className="text-[12px] font-medium text-ink-700">{t("邀请码")}</span>
                        <input
                          value={invite}
                          onChange={(e) => setInvite(e.target.value.toUpperCase())}
                          placeholder="FR-XXXX-XXXX"
                          maxLength={32}
                          className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 font-mono text-[13px] tracking-wider text-ink-950 outline-none focus:border-accent"
                        />
                      </label>
                    )}

                    <button
                      type="submit"
                      disabled={busy !== null}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
                    >
                      {busy === "login" || busy === "register" ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : mode === "register" ? (
                        <UserPlus size={14} />
                      ) : (
                        <LogIn size={14} />
                      )}
                      {mode === "register" ? t("注册并登录") : t("登录")}
                    </button>
                  </form>

                  {/* 第三方 OAuth 登录（仅在服务端配置凭据时显示） */}
                  {hasOAuth && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-2 text-[11px] text-ink-400">
                        <span className="h-px flex-1 bg-ink-100" />
                        <span>{t("或使用第三方账号")}</span>
                        <span className="h-px flex-1 bg-ink-100" />
                      </div>
                      {mode === "login" && boot.registrationMode === "invite" && (
                        <input
                          value={invite}
                          onChange={(e) => setInvite(e.target.value.toUpperCase())}
                          placeholder={t("首次授权注册需填邀请码，老用户留空")}
                          maxLength={32}
                          className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] tracking-wider text-ink-950 outline-none focus:border-accent"
                        />
                      )}
                      <div className="flex flex-col gap-2">
                        {boot.oauthConfigured && (
                          <button
                            type="button"
                            onClick={() => startLogin(invite, "linuxdo")}
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-800 hover:bg-ink-100"
                          >
                            <LogIn size={13} />
                            {t("使用 LINUX DO 登录")}
                          </button>
                        )}
                        {boot.githubConfigured && (
                          <button
                            type="button"
                            onClick={() => startLogin(invite, "github")}
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-2 text-[12px] font-medium text-ink-800 hover:bg-ink-100"
                          >
                            <Github size={13} />
                            {t("使用 GitHub 登录")}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="rounded-md border border-ink-200 bg-surface-hover px-3 py-2 text-[12px] text-ink-600">
                  {t("站点当前已关闭登录入口。已有登录态不受影响。")}
                </p>
              )}

              {boot.devMockEnabled && (
                <div className="rounded-lg border border-ink-200 bg-surface-hover p-3">
                  <div className="mb-2 text-[12px] font-medium text-ink-700">{t("本地测试账号（仅非生产环境可见）")}</div>
                  <div className="flex gap-2">
                    {(["alice", "bob"] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => void devLogin(preset)}
                        disabled={busy !== null}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
                      >
                        {busy === preset ? <Loader2 size={12} className="animate-spin" /> : null}
                        {t("账号")} {preset === "alice" ? "A" : "B"}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                    {t("用来验证「A 关掉的条目不会影响 B」，以及两个账号各自推送到自己的 Bot。")}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
