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
 *   they are dropped after a year;
 * - settings, profile, program, exercise notes, recovery checks and the active
 *   workout each come from the side that changed that section most recently.
 *
 * Local data belongs to one account. When a different account signs in on
 * this device, nothing is merged until the person chooses what to do.
 */

import { idbClear } from "./idb";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";
import { callbackUrl, friendlyAuthError, parseCallback } from "./authRedirect";
import { BACKUP_KEY, defaultData, migrate } from "./storage";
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

/** Parts of the document that are merged as a whole, each by its own last change. */
export const SECTIONS = ["settings", "profile", "program", "exerciseNotes", "recoveryChecks", "active"] as const;
export type Section = (typeof SECTIONS)[number];
export type SectionTimes = Partial<Record<Section, number>>;
/** When a document and each of its sections last changed (ms). */
export interface DocTimes {
  doc: number;
  sections: SectionTimes;
}

/** Deletions older than this are forgotten; a device offline for longer could bring an item back. */
export const TOMBSTONE_TTL_MS = 365 * 86400e3;

interface Meta {
  tombstones: Tombstones;
  /** Last local change (ms). */
  changedAt: number;
  /** Last local change per section (ms); missing sections fall back to changedAt. */
  sections: SectionTimes;
  /** Local changes not yet uploaded. */
  dirty: boolean;
  syncedAt: number | null;
  /** The account this device's data belongs to, once it has synced. */
  owner: string | null;
  ownerEmail: string | null;
}

export type SyncState = "signed-out" | "idle" | "syncing" | "offline" | "error";
/** A different account signed in on a device holding someone's data: sync waits for a choice. */
export interface AccountConflict {
  email: string | null;
  /** Who this device's data belongs to, when known. */
  ownerEmail: string | null;
  /** Workouts and activities on this device. */
  local: { sessions: number; activities: number };
  /** Changes on this device that never reached its owner's account. */
  unsynced: boolean;
}
export interface SyncStatus {
  ready: boolean;
  email: string | null;
  state: SyncState;
  error: string | null;
  syncedAt: number | null;
  conflict: AccountConflict | null;
}

// ---------- status store ----------
let status: SyncStatus = { ready: false, email: null, state: "signed-out", error: null, syncedAt: null, conflict: null };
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
    if (m && typeof m === "object")
      return {
        tombstones: m.tombstones ?? {},
        changedAt: m.changedAt ?? 0,
        sections: m.sections && typeof m.sections === "object" ? m.sections : {},
        dirty: !!m.dirty,
        syncedAt: m.syncedAt ?? null,
        owner: typeof m.owner === "string" ? m.owner : null,
        ownerEmail: typeof m.ownerEmail === "string" ? m.ownerEmail : null,
      };
  } catch {}
  return { tombstones: {}, changedAt: 0, sections: {}, dirty: true, syncedAt: null, owner: null, ownerEmail: null };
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

/** Drop deletions older than TOMBSTONE_TTL_MS. */
export function pruneTombstones(t: Tombstones, now: number): Tombstones {
  const cutoff = now - TOMBSTONE_TTL_MS;
  const out: Tombstones = {};
  for (const [k, v] of Object.entries(t)) if (v >= cutoff) out[k] = v;
  return out;
}

function sectionAt(t: DocTimes, s: Section): number {
  return t.sections[s] ?? t.doc;
}

/** Latest change per section across both sides. */
export function mergeTimes(a: DocTimes, b: DocTimes): DocTimes {
  const sections: SectionTimes = {};
  for (const s of SECTIONS) sections[s] = Math.max(sectionAt(a, s), sectionAt(b, s));
  return { doc: Math.max(a.doc, b.doc), sections };
}

const asTimes = (t: number | DocTimes): DocTimes => (typeof t === "number" ? { doc: t, sections: {} } : t);

export function mergeDocs(local: AppData, localAt: number | DocTimes, remote: AppData, remoteAt: number | DocTimes, tomb: Tombstones): AppData {
  const lt = asTimes(localAt);
  const rt = asTimes(remoteAt);
  const localNewer = lt.doc >= rt.doc;
  const newer = localNewer ? local : remote;
  const older = localNewer ? remote : local;
  // Each section from whichever side changed it last (ties keep this device's copy).
  const pick = (s: Section) => (sectionAt(lt, s) >= sectionAt(rt, s) ? local : remote);
  const sessions = mergeById(older.sessions, newer.sessions, tomb).sort((a, b) => a.startedAt - b.startedAt);
  const activities = mergeById(older.activities, newer.activities, tomb).sort((a, b) => a.at - b.at);
  const customExercises = mergeById(older.customExercises, newer.customExercises, tomb);
  const activeFrom = pick("active");
  let active = activeFrom.active;
  if (active && (active.id in tomb || sessions.some((s) => s.id === active!.id))) active = null;
  return {
    ...newer,
    createdAt: Math.min(local.createdAt, remote.createdAt),
    settings: pick("settings").settings,
    profile: pick("profile").profile,
    program: pick("program").program,
    exerciseNotes: pick("exerciseNotes").exerciseNotes,
    recoveryChecks: pick("recoveryChecks").recoveryChecks,
    sessions,
    activities,
    customExercises,
    active,
    timer: active ? activeFrom.timer : null,
  };
}

/** Sections whose content changed between two versions of the document. */
export function changedSections(prev: AppData, next: AppData): Section[] {
  return SECTIONS.filter((s) => (s === "active" ? prev.active !== next.active || prev.timer !== next.timer : prev[s] !== next[s]));
}

// Section times travel inside the synced document. "at" records the document
// time they were written with: a copy of the app from before section merging
// keeps the field but not its meaning, so a mismatch means they are stale.
const SYNC_FIELD = "_sync";
interface SyncField {
  at: number;
  sections: SectionTimes;
}

/** Split a synced row into the document and its change times. */
export function readRemote(raw: unknown, changedAt: number): { doc: AppData; times: DocTimes } {
  const { [SYNC_FIELD]: field, ...rest } = (raw ?? {}) as Record<string, unknown>;
  const f = field as SyncField | undefined;
  const fresh = f && typeof f === "object" && f.at === changedAt && f.sections && typeof f.sections === "object";
  return { doc: migrate(rest), times: { doc: changedAt, sections: fresh ? f.sections : {} } };
}

/** The document as uploaded, with its section times. */
export function writeRemote(doc: AppData, times: DocTimes): Record<string, unknown> {
  return { ...doc, [SYNC_FIELD]: { at: times.doc, sections: times.sections } satisfies SyncField };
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
    const now = Date.now();
    for (const id of removedIds(prev, next)) m.tombstones[id] = now;
    for (const sec of changedSections(prev, next)) m.sections[sec] = now;
    m.changedAt = now;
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

let pending: { id: string; email: string | null } | null = null;

/** Real personal data on this device (not just the defaults). */
function hasLocalData(d: AppData): boolean {
  return d.sessions.length > 0 || d.activities.length > 0 || !!d.active || d.customExercises.length > 0 || !!d.profile.completedAt;
}

let checking: string | null = null;

async function onSignedIn(id: string, email: string | null) {
  if (userId === id || pending?.id === id || checking === id) return;
  checking = id;
  try {
    await checkOwner(id, email);
  } finally {
    checking = null;
  }
}

async function checkOwner(id: string, email: string | null) {
  const meta = loadMeta();
  const local = store.get();
  let ask = false;
  if (meta.owner && meta.owner !== id) {
    ask = hasLocalData(local);
    // Nothing personal here: start this account's sync records afresh.
    if (!ask) saveMeta({ tombstones: {}, changedAt: 0, sections: {}, dirty: false, syncedAt: null, owner: id, ownerEmail: email });
  } else if (!meta.owner) {
    // Synced before this check existed: the data already lives in this account.
    if (meta.syncedAt) saveMeta({ ...meta, owner: id, ownerEmail: email });
    // Never synced: only ask when both this device and the account hold data.
    else if (hasLocalData(local)) ask = await accountHasData(id);
  }
  if (ask) {
    pending = { id, email };
    setStatus({
      ready: true,
      email: null,
      state: "signed-out",
      error: null,
      conflict: {
        email,
        ownerEmail: meta.owner && meta.owner !== id ? meta.ownerEmail : null,
        local: { sessions: local.sessions.length, activities: local.activities.length },
        unsynced: !!meta.owner && meta.owner !== id && meta.dirty,
      },
    });
    return;
  }
  await startSync(id, email);
}

async function accountHasData(id: string): Promise<boolean> {
  try {
    const c = await getClient();
    const { data } = await c.from(TABLE).select("data").eq("user_id", id).maybeSingle();
    if (!data) return false;
    return hasLocalData(readRemote(data.data, 0).doc);
  } catch {
    return true; // Can't tell: ask rather than merge.
  }
}

async function startSync(id: string, email: string | null) {
  pending = null;
  userId = id;
  setStatus({ ready: true, email, state: "idle", error: null, syncedAt: loadMeta().syncedAt, conflict: null });
  await syncNow();
  subscribe();
}

export type ConflictChoice = "switch" | "merge" | "cancel";

/**
 * Answer an account conflict:
 * - switch: this device shows the signed-in account's data; the other
 *   person's data stays in their own account;
 * - merge: add this device's data to the signed-in account;
 * - cancel: sign out and leave everything as it was.
 */
export async function resolveConflict(choice: ConflictChoice) {
  const p = pending;
  if (!p) return;
  if (choice === "cancel") {
    pending = null;
    const c = await getClient();
    await c.auth.signOut().catch(() => {});
    onSignedOut();
    return;
  }
  const meta = loadMeta();
  if (choice === "switch") {
    // Start from an empty document; the first sync brings in the account's data.
    saveMeta({ tombstones: {}, changedAt: 0, sections: {}, dirty: false, syncedAt: null, owner: p.id, ownerEmail: p.email });
    replaceLocal(defaultData());
  } else saveMeta({ ...meta, owner: p.id, ownerEmail: p.email });
  await startSync(p.id, p.email);
}

/** Replace everything on this device, including the rolling backup. */
function replaceLocal(d: AppData) {
  store.set(d, true, true);
  try {
    localStorage.removeItem(BACKUP_KEY);
    localStorage.removeItem("bo-ppl:cardio-cache");
  } catch {}
  void idbClear();
}

function onSignedOut() {
  userId = null;
  pending = null;
  // Imported-cardio cache belongs to the account (see cardioRemote.ts).
  try {
    localStorage.removeItem("bo-ppl:cardio-cache");
  } catch {}
  void idbClear();
  if (channel && client) void client.removeChannel(channel);
  channel = null;
  setStatus({ ready: true, email: null, state: "signed-out", error: null, conflict: null });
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
    const localTimes: DocTimes = { doc: meta.changedAt, sections: meta.sections };
    let merged = local;
    let tomb = pruneTombstones(meta.tombstones, Date.now());
    let times = mergeTimes(localTimes, localTimes);
    let remote: AppData | null = null;
    let remoteTimes: DocTimes | null = null;
    if (row) {
      ({ doc: remote, times: remoteTimes } = readRemote(row.data, Number(row.changed_at) || 0));
      tomb = pruneTombstones(mergeTombstones(meta.tombstones, (row.tombstones as Tombstones) ?? {}), Date.now());
      merged = mergeDocs(local, localTimes, remote, remoteTimes, tomb);
      times = mergeTimes(localTimes, remoteTimes);
    }
    const changedAt = times.doc;
    if (userId !== uid) return;
    // Don't clobber edits made while the request was in flight; the next round merges them.
    if (changeSeq !== seqAtStart) {
      again = true;
      return;
    }
    if (!sameJson(merged, local)) store.set(merged, true, true);
    const needPush =
      !row || !sameJson(merged, remote) || !sameJson(tomb, row.tombstones ?? {}) || !remoteTimes || !sameJson(times, mergeTimes(remoteTimes, remoteTimes));
    if (needPush) {
      lastPushedAt = changedAt;
      const { error: upErr } = await c
        .from(TABLE)
        .upsert({ user_id: uid, data: writeRemote(merged, times), tombstones: tomb, changed_at: changedAt, updated_at: new Date().toISOString() });
      if (upErr) throw upErr;
    }
    const now = Date.now();
    saveMeta({ tombstones: tomb, changedAt, sections: times.sections, dirty: changeSeq !== seqAtStart, syncedAt: now, owner: uid, ownerEmail: status.email });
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

/**
 * Sign out. With removeData, this device is cleared afterwards (the account
 * keeps its copy), so the next person using it sees none of it.
 */
export async function signOut({ removeData = false } = {}) {
  if (userId && loadMeta().dirty) await syncNow().catch(() => {});
  const c = await getClient();
  await c.auth.signOut().catch(() => {});
  onSignedOut();
  if (removeData) {
    try {
      localStorage.removeItem(META_KEY);
    } catch {}
    replaceLocal(defaultData());
  }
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
