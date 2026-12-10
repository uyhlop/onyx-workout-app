"use client";

import { Bot, Check, ClipboardCopy, FileUp, HeartPulse, RefreshCw, Smartphone, TriangleAlert, Unplug } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { navigate } from "@/components/App";
import {
  API_URL,
  CHATGPT_EXPORT_PROMPT,
  deleteMyHealthData,
  disconnectApp,
  importScan,
  loadOverview,
  parsePasted,
  SOURCE_LABEL,
  turnOffConnection,
  uploadWorkouts,
  type Connection,
  type HealthOverview,
  type ImportTotals,
  type Source,
  type Workout,
} from "@/lib/health";
import { scanExportFile } from "@/lib/healthExport";
import { syncConfigured, syncNow, useSync } from "@/lib/sync";
import type { AppData } from "@/lib/types";
import { useNow } from "@/lib/useNow";
import { cx, fmtNum } from "@/lib/utils";
import { BarChart, LineChart } from "../charts";
import { Button, Card, Confirm, Empty, ScreenHeader, SectionTitle, toast } from "../ui";

const TYPE_LABEL: Record<string, string> = {
  running: "Run",
  treadmill_running: "Treadmill run",
  cycling: "Ride",
  stairmaster: "Stair climber",
  walking: "Walk",
  elliptical: "Elliptical",
  strength_training: "Strength",
  recovery: "Recovery",
  other: "Workout",
};

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const m = Math.round((now - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

const ON_FOOT = new Set(["running", "treadmill_running", "walking"]);

/** "Hiking", "Swimming"… for workouts Onyx files under "other". */
function workoutName(w: Workout): string {
  const a = w.details?.activity_type;
  if (w.workout_type === "other" && a) return a.replace(/([a-z])([A-Z])/g, "$1 $2");
  return TYPE_LABEL[w.workout_type] ?? "Workout";
}

const pace = (s: number | null) => (s == null ? null : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}/mi`);
const mins = (s: number | null) => (s == null ? null : `${Math.round(s / 60)} min`);

function SourceChip({ source, name }: { source: Source; name?: string | null }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-line px-2 py-0.5 text-[12px] font-medium text-ink-2"
      title={name ? `${SOURCE_LABEL[source]} · ${name}` : SOURCE_LABEL[source]}
      data-testid="source-chip"
    >
      {source === "apple_health" || source === "health_export" ? <HeartPulse size={12} aria-hidden="true" /> : source === "chatgpt" || source === "mcp" ? <Bot size={12} aria-hidden="true" /> : null}
      {SOURCE_LABEL[source]}
    </span>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-field p-3">
      <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{label}</p>
      <p className="tnum mt-1 text-[22px] font-bold leading-tight">{value}</p>
      {note && <p className="mt-0.5 text-[12px] leading-snug text-muted">{note}</p>}
    </div>
  );
}

export function HealthScreen({ data }: { data: AppData }) {
  void data;
  const st = useSync();
  if (!syncConfigured || !st.email) {
    return (
      <div>
        <ScreenHeader title="Health" />
        <Empty icon={<HeartPulse size={26} />} title="Sign in to bring in Apple Health">
          Apple Health workouts, imports and assistant connections live in your Onyx account. Sign in from Settings, then come back here.
        </Empty>
        <div className="px-5">
          <Button variant="primary" className="w-full" onClick={() => navigate("settings")}>
            Go to Settings
          </Button>
        </div>
      </div>
    );
  }
  return <SignedInHealth />;
}

function SignedInHealth() {
  const now = useNow(30_000);
  const [ov, setOv] = useState<HealthOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  const refresh = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      setOv(await loadOverview());
    } catch {
      setErr("Couldn't load your health data. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    loadOverview()
      .then(
        (o) => live && setOv(o),
        () => live && setErr("Couldn't load your health data. Check your connection and try again."),
      )
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, []);

  const syncNowAll = async () => {
    await syncNow().catch(() => {});
    await refresh();
    toast("Up to date");
  };

  return (
    <div data-testid="health-screen">
      <ScreenHeader
        title="Health"
        right={
          <Button size="sm" onClick={syncNowAll} disabled={busy} aria-label="Sync now">
            <RefreshCw size={17} className={cx(busy && "animate-spin")} aria-hidden="true" />
            Sync now
          </Button>
        }
      />
      <div className="px-4">
        {err && (
          <p role="alert" className="mb-3 rounded-2xl bg-danger/15 p-3 text-[14px] text-danger">
            {err}
          </p>
        )}
        {!ov && !err && <p className="px-1 text-[15px] text-muted">Loading…</p>}
        {ov && (
          <>
            <Sources ov={ov} now={now} onChange={refresh} />
            <Weekly ov={ov} />
            <Cardio ov={ov} />
            <Recent workouts={ov.recent} />
            <Import onDone={refresh} />
            <History ov={ov} now={now} />
            <Assistants ov={ov} now={now} onChange={refresh} />
            <DeleteData onDone={refresh} />
          </>
        )}
      </div>
    </div>
  );
}

function Sources({ ov, now, onChange }: { ov: HealthOverview; now: number; onChange: () => void }) {
  const [off, setOff] = useState<Connection | null>(null);
  const devices = ov.status.connections.filter((c) => c.kind !== "assistant");
  const iphone = devices.some((c) => c.kind === "apple_health_ios" && !c.revoked);
  return (
    <>
      <SectionTitle>Sources</SectionTitle>
      <Card className="divide-y divide-line/60" data-testid="sources">
        {devices.map((c) => (
          <div key={c.id} className="flex items-center gap-3 p-4">
            {c.kind === "apple_health_ios" ? <Smartphone size={20} className="shrink-0 text-ink-2" aria-hidden="true" /> : <FileUp size={20} className="shrink-0 text-ink-2" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold">{c.kind === "apple_health_ios" ? `Apple Health · ${c.label}` : c.label}</p>
              <p className={cx("text-[13px]", c.last_error && !c.revoked ? "text-danger" : "text-muted")}>
                {c.revoked ? "Turned off" : c.last_error ? `Last sync had problems: ${c.last_error}` : `Last synced ${ago(c.last_success_at, now)}`}
              </p>
            </div>
            {!c.revoked && c.kind === "apple_health_ios" && (
              <Button size="sm" variant="ghost" onClick={() => setOff(c)}>
                Turn off
              </Button>
            )}
          </div>
        ))}
        {!iphone && (
          <div className="p-4 text-[14px] leading-relaxed text-muted">
            <p className="font-semibold text-ink">Automatic Apple Health sync needs the Onyx iPhone companion.</p>
            Websites can&apos;t read Apple Health. Until the companion is installed, import your Health export below, or paste workouts from ChatGPT.
          </div>
        )}
        {iphone && (
          <p className="p-4 text-[13px] leading-relaxed text-muted">
            New Apple Watch workouts upload in the background when iOS allows it (usually within an hour). Open the Onyx companion and tap Sync now to send them immediately.
          </p>
        )}
      </Card>
      <Confirm
        open={!!off}
        title="Turn off Apple Health sync?"
        message="This iPhone will stop sending workouts to Onyx. Workouts already imported stay. You can turn it back on from the iPhone app."
        confirmLabel="Turn off"
        danger
        onCancel={() => setOff(null)}
        onConfirm={async () => {
          const c = off!;
          setOff(null);
          await turnOffConnection(c.id).then(
            () => toast("Apple Health sync turned off"),
            () => toast("Couldn't turn it off. Try again."),
          );
          onChange();
        }}
      />
    </>
  );
}

function Weekly({ ov }: { ov: HealthOverview }) {
  const wk = ov.weeks[ov.weeks.length - 1];
  if (!wk) return null;
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <>
      <SectionTitle>This week</SectionTitle>
      <div className="grid grid-cols-2 gap-2" data-testid="weekly">
        <Stat label="Cardio" value={`${fmtNum(wk.cardio_minutes)} min`} note={`${wk.cardio_sessions} session${wk.cardio_sessions === 1 ? "" : "s"}`} />
        <Stat label="Running" value={`${fmtNum(wk.running_miles, 1)} mi`} />
        <Stat
          label="Active energy"
          value={wk.energy_kcal == null ? "—" : `${fmtNum(wk.energy_kcal)} kcal`}
          note={wk.sessions_without_energy ? `${wk.sessions_without_energy} workout${wk.sessions_without_energy === 1 ? "" : "s"} without energy data` : undefined}
        />
        <Stat label="Workouts" value={String(wk.workouts)} note={wk.strength_sessions ? `${wk.strength_sessions} strength` : undefined} />
      </div>
      {ov.weeks.some((w) => w.workouts > 0) && (
        <div className="mt-3 space-y-3">
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">Cardio minutes per week</p>
            <BarChart title="Cardio minutes per week" unit="min" bars={ov.weeks.map((w) => ({ label: label(w.week_start), value: w.cardio_minutes }))} />
          </Card>
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">Running miles per week</p>
            <BarChart title="Running miles per week" unit="mi" format={(v) => fmtNum(v, 1)} bars={ov.weeks.map((w) => ({ label: label(w.week_start), value: w.running_miles }))} />
          </Card>
        </div>
      )}
    </>
  );
}

function Cardio({ ov }: { ov: HealthOverview }) {
  const runs = ov.cardio.filter((s) => (s.workout_type === "running" || s.workout_type === "treadmill_running") && s.avg_pace_s_per_mi != null);
  const hr = ov.cardio.filter((s) => s.avg_hr != null);
  const vo2 = ov.vo2max;
  const t = (d: string) => Date.parse(`${d}T12:00:00`);
  const day = (d: string) => new Date(t(d)).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (!runs.length && !hr.length && !vo2.length) return null;
  const latest = vo2[vo2.length - 1];
  return (
    <>
      <SectionTitle>Cardio fitness</SectionTitle>
      <div className="space-y-3">
        {latest && (
          <Card className="p-4">
            <p className="text-[13px] text-muted">VO₂ max · {day(latest.date)}</p>
            <p className="tnum text-[28px] font-bold">
              {fmtNum(latest.value, 1)} <span className="text-[15px] font-semibold text-muted">mL/kg/min</span>
            </p>
            {vo2.length > 1 && <LineChart format={(v) => fmtNum(v, 1)} title="VO₂ max" unit="mL/kg/min" points={vo2.map((v) => ({ x: t(v.date), y: v.value, label: day(v.date) }))} />}
          </Card>
        )}
        {runs.length > 1 && (
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">Running pace per mile (lower is faster)</p>
            <LineChart
              title="Running pace per mile"
              unit="/mi"
              format={(v) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`}
              points={runs.map((s) => ({ x: t(s.date), y: s.avg_pace_s_per_mi!, label: day(s.date) }))}
            />
          </Card>
        )}
        {hr.length > 1 && (
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">Average heart rate per workout</p>
            <LineChart title="Average heart rate" unit="bpm" points={hr.map((s) => ({ x: t(s.date), y: s.avg_hr!, label: day(s.date) }))} />
          </Card>
        )}
      </div>
    </>
  );
}

function Recent({ workouts }: { workouts: Workout[] }) {
  return (
    <>
      <SectionTitle>Recent workouts</SectionTitle>
      {workouts.length === 0 ? (
        <Card className="p-4 text-[14px] text-muted">No imported workouts yet. Nothing is estimated: workouts appear here once a source sends them.</Card>
      ) : (
        <Card className="divide-y divide-line/60" data-testid="recent-workouts">
          {workouts.map((w) => {
            const facts = [
              mins(w.active_duration_s),
              w.distance_mi != null ? `${fmtNum(w.distance_mi, 2)} mi` : null,
              w.avg_pace_s_per_mi != null && ON_FOOT.has(w.workout_type) ? `${pace(w.avg_pace_s_per_mi)}${w.pace_derived ? " (calc.)" : ""}` : null,
              w.avg_hr != null ? `${w.avg_hr} bpm avg` : null,
              w.energy_kcal != null ? `${fmtNum(w.energy_kcal)} kcal` : null,
            ].filter(Boolean);
            return (
              <div key={w.id} className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[15px] font-semibold">{workoutName(w)}</p>
                  <SourceChip source={w.source} name={w.source_name} />
                </div>
                <p className="text-[13px] text-muted">
                  {new Date(w.started_at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(w.timezone ? { timeZone: w.timezone } : {}) })}
                </p>
                <p className="tnum mt-1 text-[14px] text-ink-2">{facts.length ? facts.join(" · ") : "No metrics recorded"}</p>
              </div>
            );
          })}
        </Card>
      )}
    </>
  );
}

function Totals({ t }: { t: ImportTotals }) {
  return (
    <div className="rounded-2xl bg-field p-3 text-[14px]" role="status" data-testid="import-result">
      <p className="font-semibold">
        {t.inserted} new · {t.updated} updated · {t.duplicates} already in Onyx{t.rejected ? ` · ${t.rejected} skipped` : ""}
        {t.metrics ? ` · ${t.metrics} VO₂ max / resting HR readings` : ""}
      </p>
      {t.errors.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-muted">
          {t.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Import({ onDone }: { onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [result, setResult] = useState<ImportTotals | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [recentOnly, setRecentOnly] = useState(false);
  const [paste, setPaste] = useState("");
  const [copied, setCopied] = useState(false);

  const run = async (fn: () => Promise<ImportTotals>) => {
    setErr(null);
    setResult(null);
    try {
      const t = await fn();
      setResult(t);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setPhase(null);
    }
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    void run(async () => {
      setPhase("Reading export…");
      const since = recentOnly ? new Date(Date.now() - 90 * 86400_000).toISOString() : undefined;
      const scan = await scanExportFile(f, (b) => setPhase(`Reading export… ${Math.round((b / Math.max(f.size, 1)) * 100)}%`), since);
      if (!scan.workouts.length && !scan.metrics.length) throw new Error("No workouts found in this file.");
      setPhase(`Uploading ${scan.workouts.length} workouts…`);
      return importScan(scan, (done, total) => setPhase(`Uploading ${done} of ${total} workouts…`));
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  const onPaste = () => {
    const p = parsePasted(paste);
    if ("error" in p) return setErr(p.error);
    void run(async () => {
      setPhase(`Uploading ${p.workouts.length} workouts…`);
      const t = await uploadWorkouts(p.workouts, "manual");
      setPaste("");
      return t;
    });
  };

  return (
    <>
      <SectionTitle>Import</SectionTitle>
      <Card className="space-y-4 p-4" data-testid="import">
        <div>
          <p className="text-[15px] font-semibold">Apple Health export</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
            On iPhone: Health → your picture → Export All Health Data, then choose the export.zip here. Only workouts, VO₂ max and resting heart rate are read; daily totals like
            steps are skipped. The file is read on this device and never uploaded whole.
          </p>
          <label className="mt-3 flex min-h-11 items-center gap-2 text-[14px]">
            <input type="checkbox" className="size-5 accent-[var(--color-ink)]" checked={recentOnly} onChange={(e) => setRecentOnly(e.target.checked)} />
            Only the last 90 days
          </label>
          <input ref={fileRef} type="file" accept=".zip,.xml,application/zip,text/xml" className="sr-only" id="health-export-file" onChange={(e) => onFile(e.target.files?.[0])} />
          <Button className="mt-2 w-full" disabled={!!phase} onClick={() => fileRef.current?.click()}>
            <FileUp size={18} aria-hidden="true" /> Choose export.zip
          </Button>
        </div>
        <div className="border-t border-line/60 pt-4">
          <p className="text-[15px] font-semibold">Paste from ChatGPT</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
            If ChatGPT has your Apple Health data, ask it with the prompt below and paste its reply here. Onyx checks every field and skips anything invalid.
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="mt-1 -ml-2"
            onClick={async () => {
              await navigator.clipboard?.writeText(CHATGPT_EXPORT_PROMPT).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <ClipboardCopy size={16} aria-hidden="true" />} {copied ? "Prompt copied" : "Copy prompt for ChatGPT"}
          </Button>
          <textarea
            aria-label="Pasted workouts JSON"
            className="mt-2 h-28 w-full rounded-2xl border border-line bg-field p-3 font-mono text-[13px] text-ink"
            placeholder='{"workouts":[…]}'
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <Button className="mt-2 w-full" disabled={!!phase || !paste.trim()} onClick={onPaste}>
            Import pasted workouts
          </Button>
        </div>
        {phase && (
          <p className="text-[14px] text-ink-2" role="status" aria-live="polite">
            {phase}
          </p>
        )}
        {err && (
          <p role="alert" className="text-[14px] text-danger">
            {err}
          </p>
        )}
        {result && <Totals t={result} />}
      </Card>
    </>
  );
}

function History({ ov, now }: { ov: HealthOverview; now: number }) {
  const runs = ov.status.recent_runs;
  if (!runs.length) return null;
  return (
    <>
      <SectionTitle>Sync history</SectionTitle>
      <Card className="divide-y divide-line/60" data-testid="sync-history">
        {runs.map((r) => (
          <details key={r.id} className="group p-4">
            <summary className="flex cursor-pointer list-none items-center gap-3">
              {r.status === "success" ? (
                <Check size={18} className="shrink-0 text-ink-2" aria-label="Succeeded" />
              ) : (
                <TriangleAlert size={18} className="shrink-0 text-danger" aria-label={r.status === "failed" ? "Failed" : "Partly failed"} />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">
                  {SOURCE_LABEL[r.source]} · {ago(r.created_at, now)}
                </p>
                <p className="text-[13px] text-muted">
                  {r.inserted} new · {r.updated} updated · {r.duplicates} duplicate{r.rejected ? ` · ${r.rejected} rejected` : ""}
                </p>
              </div>
            </summary>
            {r.errors.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-9 text-[13px] text-muted">
                {r.errors.map((e) => (
                  <li key={e.index}>
                    Record {e.index + 1}: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </details>
        ))}
      </Card>
    </>
  );
}

function Assistants({ ov, now, onChange }: { ov: HealthOverview; now: number; onChange: () => void }) {
  const [revoke, setRevoke] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const url = `${API_URL}/mcp`;
  return (
    <>
      <SectionTitle>Assistants</SectionTitle>
      <Card className="divide-y divide-line/60" data-testid="assistants">
        {ov.apps.map((a) => (
          <div key={a.client_id} className="flex items-center gap-3 p-4">
            <Bot size={20} className="shrink-0 text-ink-2" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold">{a.client_name}</p>
              <p className="text-[13px] text-muted">
                {a.scopes.includes("onyx.write") ? "Can read and log workouts" : "Can read workouts"} · used {ago(a.last_used_at ?? a.connected_at, now)}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setRevoke(a.client_id)}>
              <Unplug size={16} aria-hidden="true" /> Disconnect
            </Button>
          </div>
        ))}
        <div className="p-4 text-[13px] leading-relaxed text-muted">
          <p>
            Connect ChatGPT or Claude so you can say “log my run” or ask about your training. Add a custom connector with this URL and sign in with your Onyx account:
          </p>
          <button
            type="button"
            className="mt-2 flex w-full min-h-11 items-center justify-between gap-2 rounded-2xl bg-field px-3 text-left font-mono text-[13px] text-ink"
            onClick={async () => {
              await navigator.clipboard?.writeText(url).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <span className="truncate">{url}</span>
            {copied ? <Check size={16} aria-label="Copied" /> : <ClipboardCopy size={16} aria-label="Copy" />}
          </button>
        </div>
      </Card>
      <Confirm
        open={!!revoke}
        title="Disconnect this assistant?"
        message="It immediately loses access to your Onyx data. Workouts it already logged stay. You can reconnect later."
        confirmLabel="Disconnect"
        danger
        onCancel={() => setRevoke(null)}
        onConfirm={async () => {
          const id = revoke!;
          setRevoke(null);
          await disconnectApp(id).then(
            () => toast("Disconnected"),
            () => toast("Couldn't disconnect. Try again."),
          );
          onChange();
        }}
      />
    </>
  );
}

function DeleteData({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SectionTitle>Your data</SectionTitle>
      <Card className="p-4">
        <p className="text-[13px] leading-relaxed text-muted">
          Removes every imported workout, VO₂ max and resting heart rate reading, sync history and device connection from your Onyx account, and disconnects all assistants.
          Workouts you logged in the Onyx app itself aren&apos;t affected.
        </p>
        <Button variant="danger" className="mt-3 w-full" onClick={() => setOpen(true)}>
          Delete my health data
        </Button>
      </Card>
      <Confirm
        open={open}
        title="Delete all imported health data?"
        message="This can't be undone. To import again, re-run Apple Health sync or an export import."
        confirmLabel="Delete"
        danger
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          setOpen(false);
          await deleteMyHealthData().then(
            () => toast("Health data deleted"),
            () => toast("Couldn't delete. Try again."),
          );
          onDone();
        }}
      />
    </>
  );
}
