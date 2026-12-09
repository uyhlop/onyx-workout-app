"use client";

import { Minus, Plus, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import { haptic } from "@/lib/feedback";
import { store } from "@/lib/store";
import { cx } from "@/lib/utils";

function vibOn() {
  try {
    return store.get().settings.vibration;
  } catch {
    return false;
  }
}

/* ───────────── Buttons ───────────── */

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";

export function Button({
  variant = "secondary",
  size = "md",
  className,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      type="button"
      {...rest}
      onClick={(e) => {
        haptic(vibOn(), 8);
        onClick?.(e);
      }}
      className={cx(
        "inline-flex select-none items-center justify-center gap-2 rounded-2xl font-semibold [&_svg]:shrink-0 transition-[transform,background-color,opacity] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40",
        size === "sm" && "min-h-11 px-3.5 text-[15px]",
        size === "md" && "min-h-12 px-4 text-base",
        size === "lg" && "min-h-14 px-5 text-[17px]",
        variant === "primary" && "bg-ink text-on-ink",
        variant === "secondary" && "bg-field text-ink",
        variant === "ghost" && "text-ink-2 hover:bg-field",
        variant === "outline" && "border border-line text-ink",
        variant === "danger" && "bg-danger/15 text-danger",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      onClick={(e) => {
        haptic(vibOn(), 6);
        onClick?.(e);
      }}
      className={cx(
        "inline-flex size-11 shrink-0 select-none items-center justify-center rounded-full text-ink-2 transition active:scale-90 active:bg-field disabled:opacity-40",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ───────────── Layout ───────────── */

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx("rounded-3xl border border-line/60 bg-card", className)}>
      {children}
    </div>
  );
}

export function ScreenHeader({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <header className="flex items-end justify-between gap-3 px-5 pb-4 pt-[calc(env(safe-area-inset-top)+20px)]">
      <div className="min-w-0">
        {subtitle && <p className="mb-1 text-sm font-medium text-muted">{subtitle}</p>}
        <h1 className="truncate text-[32px] font-bold leading-tight tracking-tight">{title}</h1>
      </div>
      {right && <div className="flex shrink-0 items-center gap-1">{right}</div>}
    </header>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-7 flex items-center justify-between px-1">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{children}</h2>
      {right}
    </div>
  );
}

export function Chip({ children, active, onClick, className }: { children: ReactNode; active?: boolean; onClick?: () => void; className?: string }) {
  const Comp = onClick ? "button" : "span";
  return (
    <Comp
      {...(onClick ? { type: "button" as const, onClick, "aria-pressed": active } : {})}
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium",
        onClick ? "min-h-11" : "py-1",
        active ? "border-ink bg-ink text-on-ink" : "border-line text-ink-2",
        className,
      )}
    >
      {children}
    </Comp>
  );
}

/* ───────────── Controls ───────────── */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("flex rounded-2xl bg-field p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => {
            haptic(vibOn(), 6);
            onChange(o.value);
          }}
          className={cx(
            "min-h-11 flex-1 rounded-xl px-2 text-[14px] font-semibold transition",
            value === o.value ? "bg-card text-ink shadow-sm" : "text-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-2">
      <span className="min-w-0">
        <span className="block text-[16px] text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{description}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          onChange={(e) => {
            haptic(vibOn(), 6);
            onChange(e.target.checked);
          }}
        />
        <span className="h-8 w-[52px] rounded-full bg-line transition peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-ink-2" />
        <span className="absolute left-1 top-1 size-6 rounded-full bg-card shadow transition peer-checked:translate-x-5 peer-checked:bg-on-ink" />
      </span>
    </label>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 999,
  step = 1,
  label,
  format,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  format?: (v: number) => string;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <IconButton label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))} className="bg-field">
        <Minus size={18} />
      </IconButton>
      <span className="tnum min-w-14 text-center text-[17px] font-semibold" aria-live="polite">
        {format ? format(value) : value}
      </span>
      <IconButton label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))} className="bg-field">
        <Plus size={18} />
      </IconButton>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full min-h-12 rounded-2xl border border-transparent bg-field px-4 text-[16px] text-ink placeholder:text-muted focus:border-ink-2 focus:outline-none";

/* ───────────── Sheet / dialogs ───────────── */

let openSheets = 0;

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  full,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  full?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    openSheets++;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    const prevFocus = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      openSheets--;
      if (openSheets <= 0) document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="presentation">
      <div className="absolute inset-0 animate-fade-in bg-black/55" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        className={cx(
          "relative flex w-full max-w-lg animate-sheet-in flex-col rounded-t-[28px] bg-card outline-none sm:rounded-[28px]",
          full ? "h-[calc(100dvh-env(safe-area-inset-top)-12px)] sm:h-[85dvh]" : "max-h-[calc(100dvh-env(safe-area-inset-top)-12px)] sm:max-h-[85dvh]",
        )}
      >
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-line sm:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between gap-2 py-1 pl-5 pr-2">
          <h2 className="min-w-0 flex-1 truncate text-[19px] font-bold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={22} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
        {footer && <div className="border-t border-line/60 px-5 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3">{footer}</div>}
        {!footer && <div className="pb-[env(safe-area-inset-bottom)]" />}
      </div>
    </div>,
    document.body,
  );
}

export function Confirm({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <div className="flex gap-3">
          <Button className="flex-1" onClick={onCancel}>
            Cancel
          </Button>
          <Button className="flex-1" variant={danger ? "danger" : "primary"} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="pb-2 text-[16px] leading-relaxed text-ink-2">{message}</div>
    </Sheet>
  );
}

/* ───────────── Toasts ───────────── */

interface ToastItem {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
let toasts: ToastItem[] = [];
const toastListeners = new Set<() => void>();
let toastId = 0;
const emitToasts = () => toastListeners.forEach((l) => l());

export function toast(text: string, action?: ToastItem["action"], ms = 4000) {
  const id = ++toastId;
  toasts = [...toasts.slice(-1), { id, text, action }];
  emitToasts();
  setTimeout(() => dismissToast(id), ms);
}
export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

const EMPTY: ToastItem[] = [];
export function Toasts() {
  const list = useSyncExternalStore(
    (fn) => {
      toastListeners.add(fn);
      return () => toastListeners.delete(fn);
    },
    () => toasts,
    () => EMPTY,
  );
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+8px)]" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="pointer-events-auto flex w-full max-w-md animate-fade-in items-center gap-3 rounded-2xl bg-ink py-2 pl-4 pr-2 text-on-ink shadow-lg">
          <span className="min-w-0 flex-1 py-1.5 text-[15px] font-medium">{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="min-h-11 shrink-0 rounded-xl px-3 text-[15px] font-bold underline-offset-2 active:opacity-70"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 flex size-14 items-center justify-center rounded-full bg-field text-ink-2">{icon}</div>
      <p className="text-[17px] font-semibold">{title}</p>
      {children && <div className="mt-1.5 max-w-xs text-[15px] leading-relaxed text-muted">{children}</div>}
    </div>
  );
}

export function ProgressRing({ value, size = 56, stroke = 5, children }: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))}
          style={{ transition: "stroke-dashoffset 300ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}
