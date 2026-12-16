"use client";

/**
 * Optional account sync (Supabase). The app stays local-first: everything
 * works signed out and offline. When signed in, the whole document is kept in
 * one row per user (row-level security: only that user can read/write it).
 *
 * Merge rules, so two devices never lose each other's work:
 * - sessions, activities and custom exercises are unioned by id
 *   (same id on both sides: the side changed most recently wins);
 * - deletions are recorded as tombstones (id → time) and travel with the data;
 * - everything else (settings, program, notes, active workout, timer) comes
 *   from the side changed most recently.
 */

import { idbClear } from "./idb";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";
import { callbackUrl, friendlyAuthError, parseCallback } from "./authRedirect";
import { migrate } from "./storage";
import { store } from "./store";
import type { AppData } from "./types";

// NEXT_PUBLIC_ONYX_* point at the Onyx Supabase project; the older names are
// the ones the Vercel Marketplace integration injects (kept as a fallback).
const SB_URL = process.env.NEXT_PUBLIC_ONYX_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SB_KEY =
  process.env.NEXT_PUBLIC_ONYX_SUPABASE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
export const syncConfigured = Boolean(SB_URL && SB_KEY);

const META_KEY = "bo-ppl:sync";
const AUTH_KEY = "bo-ppl:auth";
const TABLE = "app_data";

type Tombstones = Record<string, number>;
interface Meta {
  tombstones: Tombstones;
  /** Last local change (ms). */
  changedAt: number;
  /** Local changes not yet uploaded. */
  dirty: boolean;
  syncedAt: number | null;
}

export type SyncState = "signed-out" | "idle" | "syncing" | "offline" | "error";
export interface SyncStatus {
  ready: boolean;
  email: string | null;
  state: SyncState;
  error: string | null;
  syncedAt: number | null;
}

// ---------- status store ----------
let status: SyncStatus = { ready: false, email: null, state: "signed-out", error: null, syncedAt: null };
const listeners = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  for (const l of listeners) l();
}
export function useSync(): SyncStatus {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => status,
    () => status,
  );
}

// ---------- meta ----------
function loadMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) || "null");
    if (m && typeof m === "object") return { tombstones: m.tombstones ?? {}, changedAt: m.changedAt ?? 0, dirty: !!m.dirty, syncedAt: m.syncedAt ?? null };
  } catch {}
  return { tombstones: {}, changedAt: 0, dirty: true, syncedAt: null };
}
function saveMeta(m: Meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m));
  } catch {}
}

// ---------- pure merge (exported for tests) ----------
/** JSON with sorted keys, so documents compare equal regardless of key order. */
export function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x,
  );
}

/** JSON's view of a value: what it would serialize to, before comparing. */
function jsonValue(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  return v === undefined || typeof v === "function" || typeof v === "symbol" ? undefined : v;
}

/**
 * Whether two documents serialize to the same JSON, ignoring key order:
 * stable(a) === stable(b), without building either string. Sync compares
 * whole documents every round, and this stops at the first difference.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  a = jsonValue(a);
  b = jsonValue(b);
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(jsonValue(a[i]) ?? null, jsonValue(y[i]) ?? null)) return false;
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  let n = 0;
  for (const k of Object.keys(x)) {
    if (jsonValue(x[k]) === undefined) continue;
    n++;
    if (!Object.hasOwn(y, k) || jsonValue(y[k]) === undefined || !sameJson(x[k], y[k])) return false;
  }
  for (const k of Object.keys(y)) if (jsonValue(y[k]) !== undefined) n--;
  return n === 0;
}

function mergeById<T extends { id: string }>(older: T[], newer: T[], tomb: Tombstones): T[] {
  const map = new Map<string, T>();
  for (const x of older) map.set(x.id, x);
  for (const x of newer) map.set(x.id, x);
  return [...map.values()].filter((x) => !(x.id in tomb));
}

export function mergeTombstones(a: Tombstones, b: Tombstones): Tombstones {
  const out: Tombstones = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

export function mergeDocs(local: AppData, localAt: number, remote: AppData, remoteAt: number, tomb: Tombstones): AppData {
  const localNewer = localAt >= remoteAt;
  const newer = localNewer ? local : remote;
  const older = localNewer ? remote : local;
  const sessions = mergeById(older.sessions, newer.sessions, tomb).sort((a, b) => a.startedAt - b.startedAt);
  const activities = mergeById(older.activities, newer.activities, tomb).sort((a, b) => a.at - b.at);
  const customExercises = mergeById(older.customExercises, newer.customExercises, tomb);
  let active = newer.active;
  if (active && (active.id in tomb || sessions.some((s) => s.id === active!.id))) active = null;
  return { ...newer, createdAt: Math.min(local.createdAt, remote.createdAt), sessions, activities, customExercises, active, timer: active ? newer.timer : null };
}

/** Ids present before a change and gone after it. */
function removedIds(prev: AppData, next: AppData): string[] {
  const out: string[] = [];
  const diff = <T extends { id: string }>(a: T[], b: T[]) => {
    if (a === b) return;
    const keep = new Set(b.map((x) => x.id));
    for (const x of a) if (!keep.has(x.id)) out.push(x.id);
  };
  diff(prev.sessions, next.sessions);
  diff(prev.activities, next.activities);
  diff(prev.customExercises, next.customExercises);
  return out;
}

// ---------- client ----------
let client: SupabaseClient | null = null;
let userId: string | null = null;
let channel: RealtimeChannel | null = null;
let changeSeq = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;
let lastPushedAt = 0;
let initialized = false;

/** The shared Supabase client (loaded on demand). */
export async function getClient(): Promise<SupabaseClient> {
  if (client) return client;
  const { createClient } = await import("@supabase/supabase-js");
  client = createClient(SB_URL, SB_KEY, {
    // PKCE: email links carry a one-time code, never tokens in the URL. The
    // /auth/callback page exchanges it explicitly (detectSessionInUrl off).
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce", storageKey: AUTH_KEY },
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") onSignedOut();
    else if (session?.user && session.user.id !== userId) void onSignedIn(session.user.id, session.user.email ?? null);
  });
  return client;
}

function isOffline(e: unknown) {
  return (typeof navigator !== "undefined" && navigator.onLine === false) || (e instanceof TypeError && /fetch|network/i.test(e.message));
}

/** Call once on app start. Does nothing (and loads nothing) unless sync is configured. */
export function initSync() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  store.onChange((prev, next, fromSync) => {
    if (fromSync) return;
    const m = loadMeta();
    for (const id of removedIds(prev, next)) m.tombstones[id] = Date.now();
    m.changedAt = Date.now();
    m.dirty = true;
    saveMeta(m);
    changeSeq++;
    if (userId) schedulePush();
  });
  if (!syncConfigured) return setStatus({ ready: true });
  window.addEventListener("online", () => userId && void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (!userId) return;
    if (document.visibilityState === "visible") void syncNow();
    else if (loadMeta().dirty) void syncNow();
  });
  setInterval(() => {
    if (userId && document.visibilityState === "visible") void syncNow();
  }, 60_000);
  // Only load the Supabase library when this device has signed in before.
  if (!localStorage.getItem(AUTH_KEY)) return setStatus({ ready: true });
  void getClient()
    .then((c) => c.auth.getSession())
    .then(({ data }) => {
      const u = data.session?.user;
      if (u) void onSignedIn(u.id, u.email ?? null);
      else setStatus({ ready: true });
    })
    .catch(() => setStatus({ ready: true }));
}

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void syncNow(), 1500);
}

async function onSignedIn(id: string, email: string | null) {
  if (userId === id) return;
  userId = id;
  setStatus({ ready: true, email, state: "idle", error: null, syncedAt: loadMeta().syncedAt });
  await syncNow();
  subscribe();
}

function onSignedOut() {
  userId = null;
  // Imported-cardio cache belongs to the account (see cardioRemote.ts).
  try {
    localStorage.removeItem("bo-ppl:cardio-cache");
  } catch {}
  void idbClear();
  if (channel && client) void client.removeChannel(channel);
  channel = null;
  setStatus({ ready: true, email: null, state: "signed-out", error: null });
}

function subscribe() {
  if (!client || !userId || channel) return;
  channel = client
    .channel(`app_data:${userId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: TABLE, filter: `user_id=eq.${userId}` }, (payload) => {
      const at = (payload.new as { changed_at?: number } | undefined)?.changed_at;
      if (at !== undefined && at === lastPushedAt) return; // our own write
      void syncNow();
    })
    .subscribe();
}

/** Pull, merge, and push if anything differs. Safe to call often. */
export function syncNow(): Promise<void> {
  if (!userId) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again && userId);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce() {
  const uid = userId;
  if (!uid) return;
  const c = await getClient();
  const seqAtStart = changeSeq;
  setStatus({ state: "syncing", error: null });
  try {
    const { data: row, error } = await c.from(TABLE).select("data, tombstones, changed_at").eq("user_id", uid).maybeSingle();
    if (error) throw error;
    const meta = loadMeta();
    const local = store.get();
    let merged = local;
    let tomb = meta.tombstones;
    let changedAt = meta.changedAt;
    let remote: AppData | null = null;
    if (row) {
      remote = migrate(row.data);
      tomb = mergeTombstones(meta.tombstones, (row.tombstones as Tombstones) ?? {});
      merged = mergeDocs(local, meta.changedAt, remote, Number(row.changed_at) || 0, tomb);
      changedAt = Math.max(meta.changedAt, Number(row.changed_at) || 0);
    }
    if (userId !== uid) return;
    // Don't clobber edits made while the request was in flight; the next round merges them.
    if (changeSeq !== seqAtStart) {
      again = true;
      return;
    }
    if (!sameJson(merged, local)) store.set(merged, true, true);
    const needPush = !row || !sameJson(merged, remote) || !sameJson(tomb, row.tombstones ?? {});
    if (needPush) {
      lastPushedAt = changedAt;
      const { error: upErr } = await c
        .from(TABLE)
        .upsert({ user_id: uid, data: merged, tombstones: tomb, changed_at: changedAt, updated_at: new Date().toISOString() });
      if (upErr) throw upErr;
    }
    const now = Date.now();
    saveMeta({ tombstones: tomb, changedAt, dirty: changeSeq !== seqAtStart, syncedAt: now });
    setStatus({ state: "idle", syncedAt: now, error: null });
  } catch (e) {
    if (isOffline(e)) return setStatus({ state: "offline", error: null });
    const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
    setStatus({ state: "error", error: /relation .* does not exist|schema cache/i.test(msg) ? "Sync isn't set up on the server yet." : msg });
  }
}

// ---------- account actions ----------
function friendly(msg: string) {
  if (/email not confirmed/i.test(msg)) return "Confirm your email first: open the link we sent you, then sign in here.";
  if (/invalid login credentials/i.test(msg)) return "Wrong email or password.";
  if (/already registered|already exists/i.test(msg)) return "That email already has an account. Sign in instead.";
  if (/password should be at least|weak password/i.test(msg)) return "Use a password of at least 8 characters.";
  if (/same.*password|different from the old/i.test(msg)) return "Choose a password you haven't used for Onyx before.";
  if (/rate limit/i.test(msg)) return "Too many attempts. Wait a few minutes and try again.";
  if (/failed to fetch|network/i.test(msg)) return "You're offline. Connect to the internet to sign in.";
  return msg;
}

export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { data, error } = await c.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return friendly(error.message);
    if (data.user) await onSignedIn(data.user.id, data.user.email ?? null);
    return null;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export type SignUpResult = { error: string | null; checkEmail: boolean };

export async function signUp(email: string, password: string): Promise<SignUpResult> {
  try {
    const c = await getClient();
    const { data, error } = await c.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: callbackUrl(typeof window !== "undefined" ? window.location.origin : null) },
    });
    if (error) return { error: friendly(error.message), checkEmail: false };
    if (data.session?.user) {
      await onSignedIn(data.session.user.id, data.session.user.email ?? null);
      return { error: null, checkEmail: false };
    }
    return { error: null, checkEmail: true };
  } catch (e) {
    return { error: friendly(e instanceof Error ? e.message : String(e)), checkEmail: false };
  }
}

export async function resendConfirmation(email: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { error } = await c.auth.resend({
      type: "signup",
      email: email.trim(),
      options: { emailRedirectTo: callbackUrl(typeof window !== "undefined" ? window.location.origin : null) },
    });
    return error ? friendly(error.message) : null;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export async function requestPasswordReset(email: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { error } = await c.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: callbackUrl(typeof window !== "undefined" ? window.location.origin : null, "reset"),
    });
    return error ? friendly(error.message) : null;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export async function updatePassword(password: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { error } = await c.auth.updateUser({ password });
    return error ? friendly(error.message) : null;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export async function signOut() {
  if (userId && loadMeta().dirty) await syncNow().catch(() => {});
  const c = await getClient();
  await c.auth.signOut().catch(() => {});
  onSignedOut();
}

export type CallbackOutcome =
  | { status: "signed-in"; recovery: boolean }
  | { status: "confirmed" } // email confirmed, but this browser can't finish sign-in (e.g. link opened outside the installed app)
  | { status: "error"; message: string };

/**
 * Finishes an email link (confirmation, password reset). Handles the PKCE
 * code, token_hash links and the legacy implicit fragment. Never trusts the
 * URL for where to go next: callers pass the result through safeNext.
 */
export async function completeAuthCallback(href: string): Promise<CallbackOutcome> {
  const p = parseCallback(href);
  if (p.kind === "error") return { status: "error", message: friendlyAuthError(p.code) };
  if (p.kind === "none") return { status: "error", message: "This link is missing its sign-in code. Request a new one from the sign-in screen." };
  try {
    const c = await getClient();
    let recovery = false;
    if (p.kind === "code") {
      const { data, error } = await c.auth.exchangeCodeForSession(p.code);
      if (error) {
        // The confirmation itself already happened at Supabase before the redirect;
        // only the code verifier (stored by the browser that signed up) is missing.
        if (/code verifier|code_verifier|pkce|both auth code/i.test(error.message)) return { status: "confirmed" };
        return { status: "error", message: friendlyAuthError(error.code || error.message) };
      }
      if (!data.session) return { status: "error", message: friendlyAuthError("unknown") };
    } else if (p.kind === "token_hash") {
      const { error } = await c.auth.verifyOtp({ token_hash: p.tokenHash, type: p.type });
      if (error) return { status: "error", message: friendlyAuthError(error.code || error.message) };
      recovery = p.type === "recovery";
    } else {
      const { error } = await c.auth.setSession({ access_token: p.accessToken, refresh_token: p.refreshToken });
      if (error) return { status: "error", message: friendlyAuthError(error.code || error.message) };
      recovery = p.type === "recovery";
    }
    const { data } = await c.auth.getUser();
    if (!data.user) return { status: "error", message: friendlyAuthError("unknown") };
    await onSignedIn(data.user.id, data.user.email ?? null);
    return { status: "signed-in", recovery };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/code verifier|pkce/i.test(msg)) return { status: "confirmed" };
    return { status: "error", message: friendly(msg) };
  }
}
