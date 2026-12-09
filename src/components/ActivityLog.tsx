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
  { value: "other", label: "Other" },
];

function num(s: string): number | null {
  if (s.trim() === "") return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function addActivity(a: Activity) {
  store.update((d) => ({ ...d, activities: [...d.activities, a] }), true);
}

function nowLocalInput(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function ActivitySheet({ data, kind, onClose }: { data: AppData; kind: ActivityKind | null; onClose: () => void }) {
  return (
    <Sheet open={!!kind} onClose={onClose} title="Log activity" full>
      {kind && <ActivityForm data={data} initial={kind} onDone={onClose} />}
    </Sheet>
  );
}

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

function ActivityForm({ data, initial, onDone }: { data: AppData; initial: ActivityKind; onDone: () => void }) {
  const [kind, setKind] = useState<ActivityKind>(initial);
  const [when, setWhen] = useState(nowLocalInput);
  const [type, setType] = useState<CardioType>("running");
  const [minutes, setMinutes] = useState("");
  const [distance, setDistance] = useState("");
  const [intensity, setIntensity] = useState<Intensity>("moderate");
  const [calories, setCalories] = useState("");
  const [notes, setNotes] = useState("");
  const [sleep, setSleep] = useState("");
  const [soreness, setSoreness] = useState<number | null>(null);
  const [recovery, setRecovery] = useState<number | null>(null);

  const s = data.settings;
  const distUnit = s.unit === "kg" ? "km" : "mi";
  const est = estimateCalories(type, intensity, num(minutes) ?? 0, s.bodyweight, s.unit);
  const save = () => {
    const at = new Date(when).getTime() || Date.now();
    if (kind === "cardio") {
      const m = num(minutes);
      if (!m) return toast("Enter a duration in minutes.");
      addActivity({ id: uid(), kind: "cardio", at, type, minutes: m, distance: num(distance), distanceUnit: distUnit, intensity, calories: num(calories) ?? est, notes });
    } else if (kind === "sauna") {
      const m = num(minutes);
      if (!m) return toast("Enter a duration in minutes.");
      addActivity({ id: uid(), kind: "sauna", at, minutes: m, notes });
    } else {
      if (num(sleep) === null && soreness === null && recovery === null) return toast("Fill in at least one field.");
      addActivity({ id: uid(), kind: "checkin", at, sleepHours: num(sleep), soreness, recovery, notes });
    }
    toast("Saved");
    onDone();
  };

  return (
    <div className="space-y-4 pb-4">
      <Segmented
        label="Activity type"
        value={kind}
        onChange={setKind}
        options={[
          { value: "cardio", label: "Cardio" },
          { value: "sauna", label: "Sauna" },
          { value: "checkin", label: "Recovery" },
        ]}
      />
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
