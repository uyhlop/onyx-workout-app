"use client";

import { Cloud, CloudOff, LoaderCircle, LogOut, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { signIn, signOut, signUp, syncConfigured, syncNow, useSync } from "@/lib/sync";
import { useNow } from "@/lib/useNow";
import { Button, Card, Field, inputCls, Segmented, Sheet, toast } from "./ui";

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function AccountCard() {
  const st = useSync();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);

  if (!syncConfigured) return null;

  if (!st.email) {
    return (
      <Card className="p-4" data-testid="account-card">
        <div className="flex items-start gap-3">
          <Cloud size={22} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-semibold">Sync across devices</p>
            <p className="mt-0.5 text-[14px] leading-snug text-muted">
              Sign in to back up your training to your account and see it on your phone, tablet and computer. Optional; the app works fully without it.
            </p>
          </div>
        </div>
        <Button variant="primary" className="mt-3 w-full" onClick={() => setOpen(true)} disabled={!st.ready}>
          Sign in or create account
        </Button>
        <AuthSheet open={open} onClose={() => setOpen(false)} />
      </Card>
    );
  }

  const line =
    st.state === "syncing"
      ? "Syncing…"
      : st.state === "offline"
        ? "Offline. Changes are saved on this device and will sync when you're back online."
        : st.state === "error"
          ? st.error ?? "Sync failed."
          : st.syncedAt
            ? `Synced ${ago(now - st.syncedAt)}`
            : "Waiting to sync";
  const Icon = st.state === "syncing" ? LoaderCircle : st.state === "offline" ? CloudOff : st.state === "error" ? TriangleAlert : Cloud;

  return (
    <Card className="p-4" data-testid="account-card">
      <p className="text-[12px] text-muted">Signed in as</p>
      <p className="truncate text-[16px] font-semibold">{st.email}</p>
      <p className={`mt-2 flex items-start gap-2 text-[14px] leading-snug ${st.state === "error" ? "text-danger" : "text-ink-2"}`} data-testid="sync-status" aria-live="polite">
        <Icon size={16} className={`mt-0.5 shrink-0 ${st.state === "syncing" ? "animate-spin" : ""}`} aria-hidden="true" />
        {line}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button size="sm" onClick={() => void syncNow()} disabled={st.state === "syncing"}>
          <RefreshCw size={16} /> Sync now
        </Button>
        <Button
          size="sm"
          onClick={async () => {
            await signOut();
            toast("Signed out. Your data stays on this device.");
          }}
        >
          <LogOut size={16} /> Sign out
        </Button>
      </div>
    </Card>
  );
}

function AuthSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.includes("@")) return setErr("Enter your email address.");
    if (pw.length < 6) return setErr("Use a password of at least 6 characters.");
    setBusy(true);
    setErr(null);
    const r = mode === "in" ? await signIn(email, pw) : await signUp(email, pw);
    setBusy(false);
    if (r) return setErr(r);
    setPw("");
    onClose();
    toast(mode === "in" ? "Signed in. Syncing your data…" : "Account created. Your data is syncing.");
  };

  return (
    <Sheet open={open} onClose={onClose} title={mode === "in" ? "Sign in" : "Create account"}>
      <form onSubmit={submit} className="space-y-4 pb-3" noValidate>
        <Segmented
          label="Account action"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setErr(null);
          }}
          options={[
            { value: "in", label: "Sign in" },
            { value: "up", label: "Create account" },
          ]}
        />
        <Field label="Email">
          <input className={inputCls} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
        <Field label="Password">
          <input
            className={inputCls}
            type="password"
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder={mode === "up" ? "At least 6 characters" : ""}
          />
        </Field>
        {err && (
          <p role="alert" className="text-[14px] text-danger">
            {err}
          </p>
        )}
        <p className="text-[13px] leading-relaxed text-muted">
          {mode === "up"
            ? "Anything already on this device is added to your new account."
            : "Workouts on this device and in your account are combined; nothing is overwritten."}
        </p>
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
          {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}
        </Button>
      </form>
    </Sheet>
  );
}
