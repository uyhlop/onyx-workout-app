"use client";

import { useState } from "react";
import { estimateCalories } from "@/lib/recovery";
import { store } from "@/lib/store";
import type { Activity, AppData, CardioType, Intensity } from "@/lib/types";
import { cx, uid } from "@/lib/utils";
import { Button, Field, inputCls, Segmented, Sheet, toast } from "./ui";

export type ActivityKind = "cardio" | "sauna" | "checkin";

const CARDIO_TYPES: { value: CardioType; label: string }[] = [
  { value: "running", label: "Running" },
  { value: "cycling", label: "Cycling" },
  { value: "stairmaster", label: "StairMaster" },
  { value: "walking", label: "Walking" },
  { value: "rowing", label: "Rowing" },
  { value: "elliptical", label: "Elliptical" },
  { value: "other", label: "Other" },
];

function num(s: string): number | null {
  if (s.trim() === "") return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Add, or replace by id when editing. */
function saveActivity(a: Activity) {
  store.update((d) => {
    const exists = d.activities.some((x) => x.id === a.id);
    return { ...d, activities: exists ? d.activities.map((x) => (x.id === a.id ? a : x)) : [...d.activities, a] };
  }, true);
}

const FT_PER_M = 3.28084;

function toLocalInput(t: number): string {
  const d = new Date(t);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function ActivitySheet({ data, kind, onClose, editing }: { data: AppData; kind: ActivityKind | null; onClose: () => void; editing?: Activity }) {
  return (
    <Sheet open={!!kind} onClose={onClose} title={editing ? "Edit activity" : "Log activity"} full>
      {kind && <ActivityForm key={editing?.id ?? "new"} data={data} initial={kind} onDone={onClose} editing={editing} />}
    </Sheet>
  );
}

const str = (n: number | null | undefined, digits = 2) => (n == null ? "" : String(Math.round(n * 10 ** digits) / 10 ** digits));

function Scale({ value, onChange, label, low, high }: { value: number | null; onChange: (v: number | null) => void; label: string; low: string; high: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium text-ink-2">{label}</p>
      <div className="flex gap-2" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(value === v ? null : v)}
            className={cx("tnum min-h-12 flex-1 rounded-2xl border text-[17px] font-semibold", value === v ? "border-ink bg-ink text-on-ink" : "border-line text-ink-2")}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-muted">
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}

function ActivityForm({ data, initial, onDone, editing }: { data: AppData; initial: ActivityKind; onDone: () => void; editing?: Activity }) {
  const s = data.settings;
  const c = editing?.kind === "cardio" ? editing : null;
  // Distances are shown in the preferred unit; an edited entry keeps its own unit.
  const distUnit = c?.distanceUnit ?? s.distanceUnit ?? (s.unit === "kg" ? "km" : "mi");
  const elevUnit = distUnit === "km" ? "m" : "ft";
  const [kind, setKind] = useState<ActivityKind>(initial);
  const [when, setWhen] = useState(() => toLocalInput(editing?.at ?? Date.now()));
  const [type, setType] = useState<CardioType>(c?.type ?? "running");
  const [indoor, setIndoor] = useState(c?.indoor ?? false);
  const [minutes, setMinutes] = useState(() => (editing && "minutes" in editing ? String(editing.minutes) : ""));
  const [distance, setDistance] = useState(() => str(c?.distance));
  const [intensity, setIntensity] = useState<Intensity>(c?.intensity ?? "moderate");
  const [calories, setCalories] = useState(() => str(c?.calories, 0));
  const [avgHr, setAvgHr] = useState(() => str(c?.avgHr, 0));
  const [maxHr, setMaxHr] = useState(() => str(c?.maxHr, 0));
  const [elev, setElev] = useState(() => (c?.elevationM == null ? "" : str(elevUnit === "ft" ? c.elevationM * FT_PER_M : c.elevationM, 0)));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [sleep, setSleep] = useState(() => (editing?.kind === "checkin" ? str(editing.sleepHours, 1) : ""));
  const [soreness, setSoreness] = useState<number | null>(editing?.kind === "checkin" ? editing.soreness : null);
  const [recovery, setRecovery] = useState<number | null>(editing?.kind === "checkin" ? editing.recovery : null);

  const est = estimateCalories(type, intensity, num(minutes) ?? 0, s.bodyweight, s.unit);
  const save = () => {
    const at = new Date(when).getTime() || Date.now();
    const id = editing?.id ?? uid();
    if (kind === "cardio") {
      const m = num(minutes);
      if (!m) return toast("Enter a duration in minutes.");
      const hrA = num(avgHr);
      const hrM = num(maxHr);
      if ((hrA !== null && (hrA < 25 || hrA > 250)) || (hrM !== null && (hrM < 25 || hrM > 250))) return toast("Heart rate should be between 25 and 250 bpm.");
      if (hrA !== null && hrM !== null && hrM < hrA) return toast("Max heart rate is below the average.");
      const e = num(elev);
      saveActivity({
        id,
        kind: "cardio",
        at,
        type,
        minutes: m,
        distance: num(distance),
        distanceUnit: distUnit,
        intensity,
        // A typed value is a measurement; otherwise the MET estimate (null without body weight).
        calories: num(calories) ?? est,
        notes,
        indoor: type === "running" || type === "walking" || type === "cycling" ? indoor : undefined,
        avgHr: hrA === null ? null : Math.round(hrA),
        maxHr: hrM === null ? null : Math.round(hrM),
        elevationM: e === null ? null : Math.round(elevUnit === "ft" ? e / FT_PER_M : e),
      });
    } else if (kind === "sauna") {
      const m = num(minutes);
      if (!m) return toast("Enter a duration in minutes.");
      saveActivity({ id, kind: "sauna", at, minutes: m, notes });
    } else {
      if (num(sleep) === null && soreness === null && recovery === null) return toast("Fill in at least one field.");
      saveActivity({ id, kind: "checkin", at, sleepHours: num(sleep), soreness, recovery, notes });
    }
    toast(editing ? "Updated" : "Saved");
    onDone();
  };

  return (
    <div className="space-y-4 pb-4">
      {!editing && <Segmented
        label="Activity type"
        value={kind}
        onChange={setKind}
        options={[
          { value: "cardio", label: "Cardio" },
          { value: "sauna", label: "Sauna" },
          { value: "checkin", label: "Recovery" },
        ]}
      />}
      <Field label="When">
        <input type="datetime-local" className={inputCls} value={when} onChange={(e) => setWhen(e.target.value)} />
      </Field>
      {kind === "cardio" && (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cardio type">
            {CARDIO_TYPES.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={type === c.value}
                onClick={() => setType(c.value)}
                className={cx("min-h-11 rounded-full border px-4 text-[15px] font-medium", type === c.value ? "border-ink bg-ink text-on-ink" : "border-line text-ink-2")}
              >
                {c.label}
              </button>
            ))}
          </div>
          {(type === "running" || type === "walking" || type === "cycling") && (
            <Segmented
              label="Where"
              value={indoor ? "indoor" : "outdoor"}
              onChange={(v) => setIndoor(v === "indoor")}
              options={[
                { value: "outdoor", label: "Outdoor" },
                { value: "indoor", label: type === "cycling" ? "Indoor trainer" : "Treadmill" },
              ]}
            />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Minutes">
              <input className={inputCls} inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="30" aria-label="Minutes" />
            </Field>
            <Field label={`Distance (${distUnit})`}>
              <input className={inputCls} inputMode="decimal" value={distance} onChange={(e) => setDistance(e.target.value)} placeholder="Optional" />
            </Field>
          </div>
          <Field label="Intensity">
            <Segmented
              label="Intensity"
              value={intensity}
              onChange={setIntensity}
              options={[
                { value: "easy", label: "Easy" },
                { value: "moderate", label: "Moderate" },
                { value: "hard", label: "Hard" },
              ]}
            />
          </Field>
          <Field
            label="Calories"
            hint={
              est !== null
                ? `Estimated ${est} kcal from MET values and your body weight. Leave blank to use it, or enter your device's reading.`
                : "Add your body weight in Settings to get an estimate, or enter your device's reading."
            }
          >
            <input className={inputCls} inputMode="numeric" value={calories} onChange={(e) => setCalories(e.target.value)} placeholder={est !== null ? `${est}` : "Optional"} />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Avg HR">
              <input className={inputCls} inputMode="numeric" value={avgHr} onChange={(e) => setAvgHr(e.target.value)} placeholder="bpm" aria-label="Average heart rate" />
            </Field>
            <Field label="Max HR">
              <input className={inputCls} inputMode="numeric" value={maxHr} onChange={(e) => setMaxHr(e.target.value)} placeholder="bpm" aria-label="Max heart rate" />
            </Field>
            <Field label={`Climb (${elevUnit})`}>
              <input className={inputCls} inputMode="numeric" value={elev} onChange={(e) => setElev(e.target.value)} placeholder="—" aria-label="Elevation gain" />
            </Field>
          </div>
        </>
      )}
      {kind === "sauna" && (
        <>
          <Field label="Minutes">
            <input className={inputCls} inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="15" aria-label="Minutes" />
          </Field>
          <p className="text-[13px] leading-relaxed text-muted">Hydrate before and after. Leave the sauna if you feel dizzy or unwell.</p>
        </>
      )}
      {kind === "checkin" && (
        <>
          <Field label="Sleep last night (hours)">
            <input className={inputCls} inputMode="decimal" value={sleep} onChange={(e) => setSleep(e.target.value)} placeholder="7.5" aria-label="Sleep hours" />
          </Field>
          <Scale label="Muscle soreness" value={soreness} onChange={setSoreness} low="1 · none" high="5 · very sore" />
          <Scale label="Perceived recovery" value={recovery} onChange={setRecovery} low="1 · poor" high="5 · fully recovered" />
        </>
      )}
      <Field label="Notes">
        <textarea className={cx(inputCls, "min-h-20 py-3")} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      </Field>
      <Button variant="primary" size="lg" className="w-full" onClick={save}>
        Save
      </Button>
    </div>
  );
}
