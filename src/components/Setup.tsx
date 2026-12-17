"use client";

import { ArrowLeft, Check, Dumbbell } from "lucide-react";
import { useMemo, useState } from "react";
import { ALL_EQUIPMENT, EQUIPMENT_LABEL, getExercise, HOME_EQUIPMENT } from "@/lib/exercises";
import { DEFAULT_DAYS, estimateCalories, programFromProfile } from "@/lib/plan";
import { defaultIncrements } from "@/lib/storage";
import { store } from "@/lib/store";
import { syncConfigured, useSync } from "@/lib/sync";
import { estimateMinutes } from "@/lib/training";
import type { AppData, DailyActivity, Equipment, Experience, GymProfile, Goal, Limitation, Profile, Settings } from "@/lib/types";
import { cx, DAY_NAMES, DAY_SHORT } from "@/lib/utils";
import { AuthSheet } from "./Account";
import { Button, Card, Chip, Field, inputCls, Segmented, Stepper, toast, Toggle } from "./ui";

type Step = "welcome" | "goals" | "body" | "health" | "history" | "schedule" | "equipment" | "nutrition" | "review";

const GOALS: { value: Goal; label: string; detail: string }[] = [
  { value: "muscle", label: "Build muscle", detail: "Add size and shape" },
  { value: "strength", label: "Get stronger", detail: "Lift heavier on the big lifts" },
  { value: "fat_loss", label: "Lose fat", detail: "Lean out while keeping muscle" },
  { value: "endurance", label: "Improve endurance", detail: "Run, ride or row further" },
  { value: "health", label: "General health", detail: "Feel better, move well, stay consistent" },
];

const LIMITS: { value: Limitation; label: string }[] = [
  { value: "shoulder", label: "Shoulder" },
  { value: "lower_back", label: "Lower back" },
  { value: "knee", label: "Knee" },
  { value: "hip", label: "Hip" },
  { value: "wrist_elbow", label: "Wrist or elbow" },
  { value: "neck", label: "Neck" },
];

const ACTIVITY: { value: DailyActivity; label: string; detail: string }[] = [
  { value: "sedentary", label: "Mostly sitting", detail: "Desk job, little walking" },
  { value: "light", label: "Lightly active", detail: "Some walking during the day" },
  { value: "active", label: "Active", detail: "On your feet most of the day" },
  { value: "very_active", label: "Very active", detail: "Physical job or lots of movement" },
];

const EXPERIENCE: { value: Experience; label: string; detail: string }[] = [
  { value: "new", label: "New to lifting", detail: "Never followed a program" },
  { value: "beginner", label: "Under a year", detail: "Know the basic lifts" },
  { value: "intermediate", label: "1–3 years", detail: "Train consistently" },
  { value: "advanced", label: "3+ years", detail: "Comfortable with heavy compound lifts" },
];

/** Lifts we ask about for first-time weight suggestions. */
const BASELINE_LIFTS = ["bench-press", "back-squat", "rdl", "overhead-press", "lat-pulldown"];

interface Draft {
  profile: Profile;
  unit: Settings["unit"];
  distanceUnit: Settings["distanceUnit"];
  bodyweight: number | null;
  gymProfile: GymProfile;
  equipment: Equipment[];
  calorieGoal: number | null;
  replaceProgram: boolean;
}

function num(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function SetupFlow({ data, mode, onExit }: { data: AppData; mode: "new" | "edit"; onExit: () => void }) {
  const steps: Step[] = mode === "new" ? ["welcome", "goals", "body", "health", "history", "schedule", "equipment", "nutrition", "review"] : ["goals", "body", "health", "history", "schedule", "equipment", "nutrition", "review"];
  const [i, setI] = useState(0);
  const step = steps[i];
  const s = data.settings;
  const [d, setD] = useState<Draft>(() => ({
    profile: structuredClone(data.profile),
    unit: s.unit,
    distanceUnit: s.distanceUnit,
    bodyweight: s.bodyweight,
    gymProfile: s.gymProfile,
    equipment: [...s.equipment],
    calorieGoal: s.calorieGoal,
    // A brand-new user gets the plan built for them; anyone with a program they've been using keeps it unless they ask.
    replaceProgram: mode === "new" && data.sessions.length === 0,
  }));
  const p = d.profile;
  const setP = (patch: Partial<Profile>) => setD((x) => ({ ...x, profile: { ...x.profile, ...patch } }));
  const [authOpen, setAuthOpen] = useState<null | "in" | "up">(null);
  const sync = useSync();

  const settingsAfter: Settings = { ...s, unit: d.unit, distanceUnit: d.distanceUnit, bodyweight: d.bodyweight, gymProfile: d.gymProfile, equipment: d.equipment, calorieGoal: d.calorieGoal };
  const plan = useMemo(() => programFromProfile(p, settingsAfter), [p, settingsAfter.equipment, settingsAfter.unit]); // eslint-disable-line react-hooks/exhaustive-deps
  const calories = estimateCalories(p, d.bodyweight, d.unit);

  const next = () => {
    setI((n) => Math.min(steps.length - 1, n + 1));
    window.scrollTo({ top: 0 });
  };
  const back = () => {
    if (i === 0) return onExit();
    setI((n) => n - 1);
    window.scrollTo({ top: 0 });
  };

  const skip = () => {
    store.update((x) => ({ ...x, profile: { ...x.profile, skippedAt: Date.now() } }), true);
    toast("Setup skipped. You can finish it any time in Settings → Goals & profile.");
    onExit();
  };

  const finish = () => {
    const now = Date.now();
    store.update(
      (x) => ({
        ...x,
        profile: { ...p, daysPerWeek: p.trainingDays.length, completedAt: now, skippedAt: null },
        // A unit change also resets the load increments (5/10 lb ↔ 2.5/5 kg), as Settings does.
        settings: { ...x.settings, ...settingsAfter, ...(d.unit !== x.settings.unit ? { ...defaultIncrements(d.unit), barWeight: null } : {}) },
        program: d.replaceProgram ? plan : x.program,
      }),
      true,
    );
    toast(d.replaceProgram ? "Your plan is ready. It's on the Program tab." : "Profile saved.");
    onExit();
  };

  const canContinue = step !== "goals" || p.goals.length > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pb-[calc(env(safe-area-inset-bottom)+24px)] pt-[calc(env(safe-area-inset-top)+12px)]" data-testid="setup">
      {step !== "welcome" && (
        <div className="flex items-center gap-2">
          <button type="button" onClick={back} className="inline-flex size-11 items-center justify-center rounded-full text-ink-2 active:bg-field" aria-label="Back">
            <ArrowLeft size={22} />
          </button>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-field" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={i + 1}>
            <div className="h-full rounded-full bg-ink transition-[width]" style={{ width: `${((i + 1) / steps.length) * 100}%` }} />
          </div>
          {mode === "new" ? (
            <button type="button" onClick={skip} className="min-h-11 px-2 text-[14px] font-semibold text-muted">
              Skip
            </button>
          ) : (
            <button type="button" onClick={onExit} className="min-h-11 px-2 text-[14px] font-semibold text-muted">
              Cancel
            </button>
          )}
        </div>
      )}

      <div className="flex-1 pt-4">
        {step === "welcome" && (
          <section className="flex min-h-[70dvh] flex-col justify-center gap-5">
            <Dumbbell size={36} aria-hidden="true" />
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-[0.18em] text-muted">Onyx</p>
              <h1 className="mt-1 text-[32px] font-bold leading-tight tracking-tight">Let&apos;s set up your training</h1>
              <p className="mt-3 text-[16px] leading-relaxed text-ink-2">
                A few questions about your goals, your body, your schedule and your training so far. Onyx builds a weekly plan from your answers. Takes about two minutes;
                everything except your goal is optional.
              </p>
            </div>
            <div className="grid gap-2">
              <Button variant="primary" size="lg" onClick={next}>
                Get started
              </Button>
              {syncConfigured && !sync.email && (
                <Button size="lg" onClick={() => setAuthOpen("in")} disabled={!sync.ready}>
                  I already have an account
                </Button>
              )}
              <Button variant="ghost" onClick={skip}>
                Skip for now
              </Button>
            </div>
            {sync.email && <p className="text-[14px] text-muted">Signed in as {sync.email}. If you&apos;ve used Onyx before, your data is syncing and this screen will close by itself.</p>}
          </section>
        )}

        {step === "goals" && (
          <Section title="What are your goals?" lead="Pick one or more. The first one you pick is your main goal and shapes your plan.">
            <div className="grid gap-2">
              {GOALS.map((g) => {
                const at = p.goals.indexOf(g.value);
                return (
                  <OptionCard
                    key={g.value}
                    selected={at >= 0}
                    label={g.label}
                    detail={g.detail}
                    badge={at === 0 ? "Main goal" : undefined}
                    onClick={() => setP({ goals: at >= 0 ? p.goals.filter((x) => x !== g.value) : [...p.goals, g.value] })}
                  />
                );
              })}
            </div>
            {(p.goals.includes("fat_loss") || p.goals.includes("muscle")) && (
              <Field label={`Goal weight (${d.unit}), optional`}>
                <input className={inputCls} inputMode="decimal" value={p.targetWeight ?? ""} onChange={(e) => setP({ targetWeight: num(e.target.value) })} placeholder="e.g. 175" />
              </Field>
            )}
          </Section>
        )}

        {step === "body" && (
          <Section title="About you" lead="Used to estimate your calories and to label your stats. All optional, and private to you and your account.">
            <Field label="Name, optional">
              <input className={inputCls} value={p.name ?? ""} onChange={(e) => setP({ name: e.target.value.slice(0, 60) || null })} autoComplete="given-name" />
            </Field>
            {data.sessions.length > 0 ? (
              <p className="text-[13px] text-muted">Units: {d.unit}. Change them in Settings so your logged weights are converted too.</p>
            ) : (
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">Units</span>
              <Segmented
                label="Units"
                value={d.unit}
                onChange={(u) => setD((x) => ({ ...x, unit: u, distanceUnit: u === "kg" ? "km" : "mi" }))}
                options={[
                  { value: "lb", label: "lb · mi · ft" },
                  { value: "kg", label: "kg · km · cm" },
                ]}
              />
            </div>
            )}
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">Sex (for calorie estimates)</span>
              <Segmented
                label="Sex"
                value={p.sex ?? "unset"}
                onChange={(v) => setP({ sex: v === "unset" ? null : v })}
                options={[
                  { value: "female", label: "Female" },
                  { value: "male", label: "Male" },
                  { value: "other", label: "Other" },
                  { value: "unset", label: "Skip" },
                ]}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Birth year">
                <input className={inputCls} inputMode="numeric" value={p.birthYear ?? ""} onChange={(e) => setP({ birthYear: num(e.target.value) })} placeholder="1995" />
              </Field>
              <Field label={`Weight (${d.unit})`}>
                <input className={inputCls} inputMode="decimal" value={d.bodyweight ?? ""} onChange={(e) => setD((x) => ({ ...x, bodyweight: num(e.target.value) }))} />
              </Field>
            </div>
            <HeightInput cm={p.heightCm} unit={d.unit} onChange={(heightCm) => setP({ heightCm })} />
          </Section>
        )}

        {step === "health" && (
          <Section title="Health and injuries" lead="Anything that hurts or that you need to be careful with? Onyx leaves out exercises that load those areas. You can add any of them back.">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Areas to go easy on">
              {LIMITS.map((l) => (
                <Chip key={l.value} active={p.limitations.includes(l.value)} onClick={() => setP({ limitations: p.limitations.includes(l.value) ? p.limitations.filter((x) => x !== l.value) : [...p.limitations, l.value] })}>
                  {l.label}
                </Chip>
              ))}
            </div>
            <Field label="Anything else, optional" hint="Conditions, surgeries, or what your doctor or physio told you. Kept with your data for your reference.">
              <textarea className={cx(inputCls, "min-h-24 py-3")} value={p.limitationNotes} maxLength={500} onChange={(e) => setP({ limitationNotes: e.target.value })} />
            </Field>
            <div className="grid gap-2">
              <span className="text-[13px] font-medium text-ink-2">Outside of workouts, how active is your day?</span>
              {ACTIVITY.map((a) => (
                <OptionCard key={a.value} selected={p.dailyActivity === a.value} label={a.label} detail={a.detail} onClick={() => setP({ dailyActivity: p.dailyActivity === a.value ? null : a.value })} />
              ))}
            </div>
            <p className="rounded-2xl bg-field p-3 text-[13px] leading-snug text-ink-2">
              Onyx isn&apos;t medical advice. If you have a heart condition, are pregnant, or are recovering from an injury or surgery, check with a doctor or physio before starting a
              new program.
            </p>
          </Section>
        )}

        {step === "history" && (
          <Section title="Your training so far" lead="So the first weeks start at the right level.">
            <div className="grid gap-2">
              {EXPERIENCE.map((e) => (
                <OptionCard key={e.value} selected={p.experience === e.value} label={e.label} detail={e.detail} onClick={() => setP({ experience: e.value })} />
              ))}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15px]">Workouts per week lately</span>
              <Stepper label="workouts per week lately" value={p.recentDaysPerWeek ?? 0} min={0} max={7} onChange={(v) => setP({ recentDaysPerWeek: v })} />
            </div>
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">Cardio lately</span>
              <Segmented
                label="Cardio lately"
                value={p.recentCardio ?? "none"}
                onChange={(v) => setP({ recentCardio: v })}
                options={[
                  { value: "none", label: "None" },
                  { value: "some", label: "1–2× a week" },
                  { value: "regular", label: "3+ a week" },
                ]}
              />
            </div>
            <details className="rounded-2xl border border-line/60 p-3" open={Object.keys(p.baselines).length > 0}>
              <summary className="min-h-11 cursor-pointer content-center text-[15px] font-semibold">Recent lifts, optional</summary>
              <p className="mb-3 text-[13px] text-muted">A recent set you did with good form. Onyx uses it to suggest your first working weights.</p>
              <div className="grid gap-3">
                {BASELINE_LIFTS.map((id) => (
                  <BaselineRow key={id} id={id} unit={d.unit} value={p.baselines[id]} onChange={(v) => {
                    const b = { ...p.baselines };
                    if (v) b[id] = v;
                    else delete b[id];
                    setP({ baselines: b });
                  }} />
                ))}
              </div>
            </details>
            <p className="text-[13px] text-muted">Have workouts in Apple Health? After setup, import them from Settings → Connections &amp; imports.</p>
          </Section>
        )}

        {step === "schedule" && (
          <Section title="How much do you want to train?" lead="Pick the days that fit your week. The other days become recovery days.">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15px]">Strength days per week</span>
              <Stepper
                label="strength days per week"
                value={p.trainingDays.length}
                min={1}
                max={7}
                onChange={(v) => setP({ trainingDays: DEFAULT_DAYS[v], daysPerWeek: v })}
              />
            </div>
            <div className="grid grid-cols-7 gap-1" role="group" aria-label="Training days">
              {DAY_SHORT.map((label, wd) => {
                const on = p.trainingDays.includes(wd);
                return (
                  <button
                    key={wd}
                    type="button"
                    aria-pressed={on}
                    aria-label={DAY_NAMES[wd]}
                    onClick={() => {
                      const days = on ? p.trainingDays.filter((x) => x !== wd) : [...p.trainingDays, wd].sort((a, b) => a - b);
                      if (days.length) setP({ trainingDays: days, daysPerWeek: days.length });
                    }}
                    className={cx("min-h-12 rounded-xl text-[13px] font-semibold", on ? "bg-ink text-on-ink" : "bg-field text-ink-2")}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="grid gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">Time per session</span>
              <Segmented
                label="Time per session"
                value={String(p.sessionMinutes)}
                onChange={(v) => setP({ sessionMinutes: Number(v) })}
                options={["30", "45", "60", "75", "90"].map((m) => ({ value: m, label: `${m}m` }))}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15px]">Cardio sessions per week</span>
              <Stepper label="cardio sessions per week" value={p.cardioPerWeek} min={0} max={7} onChange={(v) => setP({ cardioPerWeek: v })} />
            </div>
          </Section>
        )}

        {step === "equipment" && (
          <Section title="Where do you train?" lead="Onyx only picks exercises you have the equipment for.">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["commercial", "Full gym"],
                  ["home", "Home gym"],
                  ["custom", "Custom"],
                ] as [GymProfile, string][]
              ).map(([g, label]) => (
                <Chip
                  key={g}
                  active={d.gymProfile === g}
                  onClick={() => setD((x) => ({ ...x, gymProfile: g, equipment: g === "commercial" ? [...ALL_EQUIPMENT] : g === "home" ? [...HOME_EQUIPMENT] : x.equipment }))}
                >
                  {label}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Equipment">
              {ALL_EQUIPMENT.map((e) => (
                <Chip
                  key={e}
                  active={d.equipment.includes(e)}
                  onClick={() => setD((x) => ({ ...x, gymProfile: "custom", equipment: x.equipment.includes(e) ? x.equipment.filter((y) => y !== e) : [...x.equipment, e] }))}
                >
                  {EQUIPMENT_LABEL[e]}
                </Chip>
              ))}
            </div>
          </Section>
        )}

        {step === "nutrition" && (
          <Section title="Daily calories" lead="Optional. Onyx can track food against a daily target.">
            {calories ? (
              <Card className="p-4">
                <p className="text-[13px] text-muted">Estimated maintenance</p>
                <p className="tnum text-[22px] font-bold">{calories.maintenance.toLocaleString()} kcal</p>
                <p className="mt-2 text-[13px] text-muted">Suggested for your goal</p>
                <p className="tnum text-[28px] font-bold" data-testid="calorie-suggestion">
                  {calories.target.toLocaleString()} kcal
                </p>
                <p className="mt-2 text-[13px] leading-snug text-ink-2">
                  Protein: about {calories.proteinG[0]}–{calories.proteinG[1]} g a day. An estimate from your age, height, weight, sex and activity (Mifflin–St Jeor); adjust it
                  after a few weeks based on how your weight changes.
                </p>
                <Toggle
                  label={`Use ${calories.target.toLocaleString()} kcal as my daily goal`}
                  checked={d.calorieGoal === calories.target}
                  onChange={(on) => setD((x) => ({ ...x, calorieGoal: on ? calories.target : null }))}
                />
              </Card>
            ) : (
              <p className="rounded-2xl bg-field p-3 text-[14px] leading-snug text-ink-2">
                Add your sex, birth year, height, weight and how active your day is to get an estimate. Or set your own target below.
              </p>
            )}
            <Field label="Daily calorie goal (kcal), optional">
              <input className={inputCls} inputMode="numeric" value={d.calorieGoal ?? ""} onChange={(e) => setD((x) => ({ ...x, calorieGoal: num(e.target.value) }))} placeholder="No goal" />
            </Field>
          </Section>
        )}

        {step === "review" && (
          <Section title="Your plan" lead={`${p.trainingDays.length} strength day${p.trainingDays.length === 1 ? "" : "s"} a week, about ${p.sessionMinutes} minutes each${p.cardioPerWeek ? `, plus ${p.cardioPerWeek} cardio session${p.cardioPerWeek === 1 ? "" : "s"}` : ""}.`}>
            <ul className="grid gap-2" data-testid="plan-preview">
              {plan.days.map((day) => (
                <li key={day.weekday} className={cx("rounded-2xl border border-line/60 p-3", day.kind === "recovery" && "opacity-70")}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[15px] font-semibold">
                      {DAY_SHORT[day.weekday]} · {day.name}
                    </span>
                    {day.kind === "workout" && <span className="tnum text-[13px] text-muted">~{estimateMinutes(day, false)} min</span>}
                  </div>
                  <p className="mt-0.5 text-[13px] text-muted">{day.kind === "workout" ? day.exercises.map((e) => getExercise(e.exerciseId).name).join(" · ") : day.focus}</p>
                </li>
              ))}
            </ul>
            {(mode === "edit" || data.sessions.length > 0) && (
              <Toggle
                label="Replace my current program with this plan"
                description="Off: your current program stays as it is and only your profile is saved."
                checked={d.replaceProgram}
                onChange={(v) => setD((x) => ({ ...x, replaceProgram: v }))}
              />
            )}
            {p.limitations.length > 0 && (
              <p className="text-[13px] text-muted">Left out because of {p.limitations.map((l) => LIMITS.find((x) => x.value === l)!.label.toLowerCase()).join(", ")}: exercises that load those areas.</p>
            )}
            {syncConfigured && !sync.email && (
              <Card className="p-4">
                <p className="text-[15px] font-semibold">Back up to an account</p>
                <p className="mt-0.5 text-[13px] leading-snug text-muted">Optional. Sync your plan and workouts across devices and link ChatGPT or Claude so you can log workouts by chatting.</p>
                <Button className="mt-3 w-full" onClick={() => setAuthOpen("up")} disabled={!sync.ready}>
                  Create account
                </Button>
              </Card>
            )}
          </Section>
        )}
      </div>

      {step !== "welcome" && (
        <div className="sticky bottom-0 -mx-5 bg-bg/90 px-5 pb-2 pt-3 backdrop-blur">
          {step === "review" ? (
            <Button variant="primary" size="lg" className="w-full" onClick={finish}>
              <Check size={20} /> {d.replaceProgram ? "Start with this plan" : "Save profile"}
            </Button>
          ) : (
            <Button variant="primary" size="lg" className="w-full" onClick={next} disabled={!canContinue}>
              Continue
            </Button>
          )}
        </div>
      )}
      {authOpen && <AuthSheet open onClose={() => setAuthOpen(null)} initialMode={authOpen} />}
    </main>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-5">
      <div>
        <h1 className="text-[28px] font-bold leading-tight tracking-tight">{title}</h1>
        {lead && <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

function OptionCard({ selected, label, detail, badge, onClick }: { selected: boolean; label: string; detail?: string; badge?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx("flex min-h-14 items-center gap-3 rounded-2xl border px-4 py-3 text-left transition", selected ? "border-ink bg-field" : "border-line/60")}
    >
      <span className={cx("flex size-6 shrink-0 items-center justify-center rounded-full border", selected ? "border-ink bg-ink text-on-ink" : "border-line")}>
        {selected && <Check size={14} aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold">{label}</span>
        {detail && <span className="block text-[13px] text-muted">{detail}</span>}
      </span>
      {badge && <span className="shrink-0 rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-on-ink">{badge}</span>}
    </button>
  );
}

function HeightInput({ cm, unit, onChange }: { cm: number | null; unit: Settings["unit"]; onChange: (cm: number | null) => void }) {
  if (unit === "kg") {
    return (
      <Field label="Height (cm)">
        <input className={inputCls} inputMode="numeric" value={cm ?? ""} onChange={(e) => onChange(num(e.target.value))} placeholder="175" />
      </Field>
    );
  }
  return <FeetInches cm={cm} onChange={onChange} />;
}

function FeetInches({ cm, onChange }: { cm: number | null; onChange: (cm: number | null) => void }) {
  // Keep what was typed: converting cm back each keystroke would turn 5 ft (152 cm) into 4 ft 12 in.
  const [parts, setParts] = useState(() => {
    if (!cm) return { ft: null as number | null, inch: null as number | null };
    const totalIn = Math.round(cm / 2.54);
    return { ft: Math.floor(totalIn / 12), inch: totalIn % 12 };
  });
  const { ft, inch } = parts;
  const set = (f: number | null, i: number | null) => {
    setParts({ ft: f, inch: i });
    onChange(f === null && i === null ? null : Math.round(((f ?? 0) * 12 + (i ?? 0)) * 2.54));
  };
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Height (ft)">
        <input className={inputCls} inputMode="numeric" value={ft ?? ""} onChange={(e) => set(num(e.target.value), inch)} placeholder="5" />
      </Field>
      <Field label="Height (in)">
        <input className={inputCls} inputMode="numeric" value={inch ?? ""} onChange={(e) => set(ft, num(e.target.value))} placeholder="10" />
      </Field>
    </div>
  );
}

function BaselineRow({ id, unit, value, onChange }: { id: string; unit: string; value?: { weight: number; reps: number }; onChange: (v: { weight: number; reps: number } | null) => void }) {
  const [w, setW] = useState(value ? String(value.weight) : "");
  const [r, setR] = useState(value ? String(value.reps) : "");
  const commit = (ws: string, rs: string) => {
    const wn = num(ws);
    const rn = num(rs);
    onChange(wn && rn && wn > 0 && rn > 0 && rn <= 30 ? { weight: wn, reps: Math.round(rn) } : null);
  };
  const name = getExercise(id).name;
  return (
    <div className="grid grid-cols-[1fr_88px_72px] items-end gap-2">
      <span className="pb-3 text-[14px]">{name}</span>
      <Field label={unit}>
        <input aria-label={`${name} weight`} className={inputCls} inputMode="decimal" value={w} onChange={(e) => (setW(e.target.value), commit(e.target.value, r))} />
      </Field>
      <Field label="reps">
        <input aria-label={`${name} reps`} className={inputCls} inputMode="numeric" value={r} onChange={(e) => (setR(e.target.value), commit(w, e.target.value))} />
      </Field>
    </div>
  );
}
