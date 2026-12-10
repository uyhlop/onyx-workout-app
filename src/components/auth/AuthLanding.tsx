"use client";

import { useEffect, useRef, useState } from "react";
import { safeNext } from "@/lib/authRedirect";
import { completeAuthCallback, updatePassword, type CallbackOutcome } from "@/lib/sync";
import { Button, Field, inputCls } from "@/components/ui";

type View = { k: "working" } | { k: "outcome"; o: CallbackOutcome } | { k: "password-saved" };

/** Landing page for email links. `mode` decides what happens after sign-in. */
export function AuthLanding({ mode }: { mode: "callback" | "reset" }) {
  const [view, setView] = useState<View>({ k: "working" });
  const [next, setNext] = useState("/");
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return; // the code is single-use; StrictMode would run this twice
    ran.current = true;
    const href = window.location.href;
    const nx = safeNext(new URL(href).searchParams.get("next"));
    // Remove codes/tokens from the address bar and history right away.
    window.history.replaceState(null, "", window.location.pathname);
    completeAuthCallback(href).then((o) => {
      setNext(nx);
      if (o.status === "signed-in" && mode === "callback") return window.location.replace(nx);
      setView({ k: "outcome", o });
    });
  }, [mode]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-6 py-10" data-testid="auth-landing">
      <p className="text-[13px] font-semibold uppercase tracking-[0.18em] text-muted">Onyx</p>
      {view.k === "working" && <p className="text-[17px]">Checking your link…</p>}
      {view.k === "outcome" && view.o.status === "error" && (
        <>
          <h1 className="text-[24px] font-bold">Link not valid</h1>
          <p role="alert" className="text-[15px] leading-relaxed text-ink-2">
            {view.o.message}
          </p>
          <Button variant="primary" size="lg" onClick={() => window.location.replace("/#settings")}>
            Go to Onyx
          </Button>
        </>
      )}
      {view.k === "outcome" && view.o.status === "confirmed" && (
        <>
          <h1 className="text-[24px] font-bold">Now sign in to Onyx</h1>
          <p className="text-[15px] leading-relaxed text-ink-2">
            If this link came from your Onyx confirmation email, your address is confirmed. This browser can&apos;t finish signing you in, so open Onyx (from your Home
            Screen if you installed it) and sign in with your email and password.
          </p>
          <Button variant="primary" size="lg" onClick={() => window.location.replace("/#settings")}>
            Open Onyx
          </Button>
        </>
      )}
      {view.k === "outcome" && view.o.status === "signed-in" && mode === "reset" && <NewPassword onDone={() => setView({ k: "password-saved" })} />}
      {view.k === "password-saved" && (
        <>
          <h1 className="text-[24px] font-bold">Password updated</h1>
          <p className="text-[15px] leading-relaxed text-ink-2">You&apos;re signed in. Use the new password next time.</p>
          <Button variant="primary" size="lg" onClick={() => window.location.replace(next)}>
            Continue
          </Button>
        </>
      )}
    </main>
  );
}

function NewPassword({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) return setErr("Use a password of at least 8 characters.");
    if (pw !== pw2) return setErr("The passwords don't match.");
    setBusy(true);
    const r = await updatePassword(pw);
    setBusy(false);
    if (r) return setErr(r);
    onDone();
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <h1 className="text-[24px] font-bold">Choose a new password</h1>
      <Field label="New password">
        <input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      </Field>
      <Field label="Repeat new password">
        <input className={inputCls} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </Field>
      {err && (
        <p role="alert" className="text-[14px] text-danger">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
        {busy ? "Saving…" : "Save password"}
      </Button>
    </form>
  );
}
