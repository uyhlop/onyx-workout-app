"use client";

import { Cloud, CloudOff, LoaderCircle, LogOut, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { requestPasswordReset, resendConfirmation, resolveConflict, signIn, signOut, signUp, syncConfigured, syncNow, useSync, type ConflictChoice } from "@/lib/sync";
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
        <Button size="sm" onClick={() => setOpen(true)}>
          <LogOut size={16} /> Sign out
        </Button>
      </div>
      <SignOutSheet open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

function SignOutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const go = async (removeData: boolean) => {
    setBusy(true);
    await signOut({ removeData });
    setBusy(false);
    onClose();
    if (removeData) {
      // Start clean, as on a new device.
      window.location.replace(window.location.pathname);
      return;
    }
    toast("Signed out. Your data stays on this device.");
  };
  return (
    <Sheet open={open} onClose={onClose} title="Sign out">
      <p className="text-[15px] leading-snug text-ink-2">
        Your workouts stay in your account either way. On a shared device, remove them from here so the next person can&apos;t see them.
      </p>
      <div className="mt-4 grid gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void go(false)}>
          Sign out, keep data on this device
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void go(true)}>
          Sign out and remove my data from this device
        </Button>
      </div>
    </Sheet>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Shown when an account signs in on a device that holds someone's data.
 * Nothing syncs until the person picks one of these.
 */
export function AccountConflictSheet() {
  const { conflict } = useSync();
  const [busy, setBusy] = useState(false);
  if (!conflict) return null;
  const who = conflict.ownerEmail ?? "someone else";
  const counts = [plural(conflict.local.sessions, "workout"), plural(conflict.local.activities, "activity", "activities")].join(" and ");
  const choose = async (c: ConflictChoice) => {
    setBusy(true);
    await resolveConflict(c);
    setBusy(false);
    if (c === "switch") toast(`Showing ${conflict.email ?? "your account"}'s data.`);
    if (c === "merge") toast("This device's data was added to your account.");
  };
  return (
    <Sheet open onClose={() => void choose("cancel")} title="This device has someone's data">
      <div data-testid="account-conflict">
        <p className="text-[15px] leading-snug text-ink-2">
          {conflict.ownerEmail ? (
            <>
              The {counts} on this device belong to <strong className="text-ink">{who}</strong>.
            </>
          ) : (
            <>This device has {counts} that aren&apos;t in an account yet.</>
          )}{" "}
          You signed in as <strong className="text-ink">{conflict.email ?? "a different account"}</strong>. Nothing has been synced yet.
        </p>
        {conflict.unsynced && (
          <p className="mt-3 rounded-2xl bg-danger/15 p-3 text-[14px] text-danger" role="alert">
            Some changes on this device never reached {who}&apos;s account. Switching accounts removes them from here.
          </p>
        )}
        <div className="mt-4 grid gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void choose("switch")}>
            Use only {conflict.email ?? "this account"}&apos;s data
          </Button>
          <p className="px-1 text-[13px] text-muted">
            {conflict.ownerEmail ? `${who}'s data stays in their account and leaves this device.` : "This device's data is removed from here."}
          </p>
          <Button disabled={busy} onClick={() => void choose("merge")}>
            Add this device&apos;s data to {conflict.email ?? "this account"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void choose("cancel")}>
            Cancel and sign out
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

type Mode = "in" | "up" | "forgot";

export function AuthSheet({ open, onClose, initialMode = "in" }: { open: boolean; onClose: () => void; initialMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<null | "confirm" | "reset">(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);

  const switchMode = (m: Mode) => {
    setMode(m);
    setErr(null);
    setSent(null);
    setNeedsConfirm(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setErr("Enter your email address.");
    if (mode !== "forgot" && pw.length < 8) return setErr("Use a password of at least 8 characters.");
    setBusy(true);
    setErr(null);
    setNeedsConfirm(false);
    if (mode === "forgot") {
      const r = await requestPasswordReset(email);
      setBusy(false);
      return r ? setErr(r) : setSent("reset");
    }
    if (mode === "up") {
      const r = await signUp(email, pw);
      setBusy(false);
      if (r.error) return setErr(r.error);
      if (r.checkEmail) return setSent("confirm");
    } else {
      const r = await signIn(email, pw);
      setBusy(false);
      if (r) {
        setNeedsConfirm(/confirm your email/i.test(r));
        return setErr(r);
      }
    }
    setPw("");
    onClose();
    toast(mode === "in" ? "Signed in. Syncing your data…" : "Account created. Your data is syncing.");
  };

  const resend = async () => {
    setBusy(true);
    const r = await resendConfirmation(email);
    setBusy(false);
    if (r) setErr(r);
    else {
      setErr(null);
      setNeedsConfirm(false);
      setSent("confirm");
    }
  };

  const title = mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Reset password";

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {sent ? (
        <div className="space-y-4 pb-3" data-testid="check-email">
          <p className="text-[17px] font-semibold">Check your email</p>
          <p className="text-[15px] leading-relaxed text-ink-2">
            {sent === "confirm"
              ? `We sent a confirmation link to ${email.trim()}. Open it on this device to finish creating your account, then come back and sign in.`
              : `If ${email.trim()} has an Onyx account, we sent a link to choose a new password.`}
          </p>
          <p className="text-[13px] leading-relaxed text-muted">
            Using Onyx from your Home Screen? The link opens in Safari; after confirming there, return to the app and sign in with your password. Nothing arrived after a few
            minutes? Check spam, then try again.
          </p>
          {sent === "confirm" && (
            <Button className="w-full" onClick={resend} disabled={busy}>
              Resend confirmation email
            </Button>
          )}
          <Button variant="primary" className="w-full" onClick={() => switchMode("in")}>
            Back to sign in
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4 pb-3" noValidate>
          {mode !== "forgot" && (
            <Segmented
              label="Account action"
              value={mode}
              onChange={(m) => switchMode(m)}
              options={[
                { value: "in", label: "Sign in" },
                { value: "up", label: "Create account" },
              ]}
            />
          )}
          <Field label="Email">
            <input className={inputCls} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </Field>
          {mode !== "forgot" && (
            <Field label="Password">
              <input
                className={inputCls}
                type="password"
                autoComplete={mode === "in" ? "current-password" : "new-password"}
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder={mode === "up" ? "At least 8 characters" : ""}
              />
            </Field>
          )}
          {err && (
            <p role="alert" className="text-[14px] text-danger">
              {err}
            </p>
          )}
          {needsConfirm && (
            <Button className="w-full" onClick={resend} disabled={busy}>
              Resend confirmation email
            </Button>
          )}
          {mode !== "forgot" && (
            <p className="text-[13px] leading-relaxed text-muted">
              {mode === "up"
                ? "We'll email you a link to confirm your address. Anything already on this device is added to your account."
                : "Workouts on this device and in your account are combined; nothing is overwritten."}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
            {busy ? "Please wait…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Email me a reset link"}
          </Button>
          <button
            type="button"
            className="min-h-11 w-full text-[14px] font-medium text-ink-2 underline underline-offset-4"
            onClick={() => switchMode(mode === "forgot" ? "in" : "forgot")}
          >
            {mode === "forgot" ? "Back to sign in" : "Forgot password?"}
          </button>
        </form>
      )}
    </Sheet>
  );
}
