import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, RefreshCw } from "lucide-react";
import { t } from "../lib/i18n.ts";

export type AiModelPickerOption = {
  id: string;
  name: string;
  hasKey: boolean;
  autoFallbackOnError?: boolean;
  health?: { label: string; error?: string } | null;
};

export function AiModelPicker({
  profiles,
  activeId,
  disabled = false,
  onSelect,
  ariaLabel,
  title,
  compact = false,
  align = "left",
}: {
  profiles: AiModelPickerOption[];
  activeId: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
  ariaLabel?: string;
  title?: string;
  compact?: boolean;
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

  const active = profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null;

  return (
    <div ref={rootRef} className="relative inline-block max-w-full align-middle">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ?? t("切换 AI 模型")}
        title={title ?? (active ? active.name : undefined)}
        onClick={() => setOpen((v) => !v)}
        className={
          "inline-flex max-w-[280px] items-center gap-1.5 overflow-hidden rounded-md border text-left font-medium whitespace-nowrap transition-colors outline-none disabled:opacity-50 " +
          (compact
            ? "h-6 border-transparent bg-transparent px-1.5 text-[12px] text-ink-900 hover:bg-surface"
            : "h-7 border-brand-border/70 bg-surface px-2.5 text-[11.5px] text-ink-800 hover:border-accent") +
          (open ? " border-accent" : "")
        }
      >
        <span className="min-w-0 flex-1 truncate">{active ? active.name : t("选择模型")}</span>
        {active?.health && (
          <AlertTriangle
            size={11}
            className="shrink-0 text-alert"
            aria-label={t("模型异常")}
          />
        )}
        {active?.autoFallbackOnError && (
          <RefreshCw
            size={11}
            className="shrink-0 text-accent"
            aria-label={t("已开启查询失败自动切换")}
          />
        )}
        {active?.hasKey ? (
          <Check size={11} className="shrink-0 text-deal" aria-hidden="true" />
        ) : active ? (
          <span className="shrink-0 text-[10px] font-normal text-ink-400">{t("无 Key")}</span>
        ) : null}
        <ChevronDown
          size={12}
          className={"shrink-0 text-ink-400 transition-transform " + (open ? "rotate-180" : "")}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel ?? t("选择 AI 模型")}
          className={
            "pop-enter panel absolute top-full z-50 mt-1.5 max-h-[300px] min-w-[260px] max-w-[340px] overflow-y-auto p-1 shadow-xl " +
            (align === "right" ? "right-0" : "left-0")
          }
        >
          {profiles.map((p) => {
            const selected = p.id === active?.id;
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setOpen(false);
                  if (p.id !== activeId) onSelect(p.id);
                }}
                className={
                  "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] transition-colors " +
                  (selected
                    ? "bg-brand-subtle/70 font-medium text-ink-950"
                    : "text-ink-700 hover:bg-surface-hover hover:text-ink-950")
                }
              >
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {p.health && (
                    <span className="rounded bg-alert-subtle px-1.5 py-0.5 text-[10px] font-medium text-alert">
                      {t("异常")}
                    </span>
                  )}
                  {p.autoFallbackOnError && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded bg-brand-subtle px-1.5 py-0.5 text-[10px] font-medium text-accent"
                      title={t("查询失败自动切换")}
                    >
                      <RefreshCw size={9} />
                      {t("自动切换")}
                    </span>
                  )}
                  {p.hasKey ? (
                    <Check size={12} className="text-deal" aria-label={t("已配 Key")} />
                  ) : (
                    <span className="text-[10px] text-ink-400">{t("需配 Key")}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
