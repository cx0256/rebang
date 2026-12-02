import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut, User } from "lucide-react";
import { t } from "../lib/i18n.ts";
import type { SessionUser } from "../lib/session.ts";

function providerLabel(me: SessionUser): string {
  if (me.authProvider === "local") return t("站内账号");
  if (me.authProvider === "github" || me.linuxdoId < 0) return "GitHub";
  return `LINUX DO · TL${me.trustLevel}`;
}

export function AccountMenu({
  user,
  loginEnabled,
  onOpenLogin,
  onOpenProfile,
  onRequestLogout,
  align = "right",
}: {
  user: SessionUser | null;
  loginEnabled: boolean;
  onOpenLogin: () => void;
  onOpenProfile: () => void;
  onRequestLogout: () => void;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!user) {
    if (!loginEnabled) return null;
    return (
      <button
        type="button"
        onClick={onOpenLogin}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-solid px-2.5 text-[12px] font-medium whitespace-nowrap text-on-solid transition-colors hover:bg-solid-hover"
        title={t("登录或注册账号")}
      >
        <User size={12} /> {t("登录")}
      </button>
    );
  }

  const displayName = user.name ?? user.username;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("用户菜单")}
        title={`${displayName} · ${providerLabel(user)}`}
        className={
          "flex h-7 max-w-[168px] items-center gap-1.5 rounded-md border px-1.5 text-[12px] font-medium text-ink-800 transition-colors " +
          (open
            ? "border-brand-border bg-brand-subtle/60 text-ink-950"
            : "border-ink-200 bg-surface hover:bg-ink-100/80")
        }
      >
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className="h-5 w-5 shrink-0 rounded-full border border-ink-200" />
        ) : (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-subtle text-[11px] font-semibold text-accent">
            {displayName.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="hidden min-w-0 truncate sm:inline">{displayName}</span>
        <ChevronDown
          size={12}
          className={"shrink-0 text-ink-400 transition-transform " + (open ? "rotate-180" : "")}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t("账号操作")}
          className={
            "pop-enter panel absolute top-full z-50 mt-1.5 w-[204px] overflow-hidden p-1 shadow-xl " +
            (align === "left" ? "left-0" : "right-0")
          }
        >
          <div className="border-b border-ink-100 px-2.5 py-2">
            <div className="truncate text-[13px] font-semibold text-ink-950">{displayName}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-500">
              <span className="truncate font-mono">@{user.username}</span>
              <span className="shrink-0 rounded bg-canvas-subtle px-1.5 py-0.5 text-[10px] text-ink-600">
                {providerLabel(user)}
              </span>
            </div>
          </div>

          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenProfile();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] font-medium text-ink-700 transition-colors hover:bg-surface-hover hover:text-ink-950"
            >
              <User size={13} className="shrink-0 text-ink-500" />
              <span>{t("用户信息")}</span>
            </button>
          </div>

          <div className="border-t border-ink-100 pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onRequestLogout();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] font-medium text-alert transition-colors hover:bg-alert-subtle"
            >
              <LogOut size={13} className="shrink-0" />
              <span>{t("退出登录")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
