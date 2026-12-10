"use client";

import { Flame, Plus, Trash2, Utensils } from "lucide-react";
import { useState } from "react";
import { caloriesForDay } from "@/lib/nutrition";
import { store } from "@/lib/store";
import type { AppData, MealType } from "@/lib/types";
import { cx, fmtNum, uid } from "@/lib/utils";
import { Button, Card, Confirm, Field, inputCls, Segmented, Sheet, toast } from "./ui";

const MEALS: { value: MealType; label: string }[] = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
];

export const MEAL_LABEL: Record<MealType, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack", other: "Food" };

function guessMeal(t: number): MealType {
  const h = new Date(t).getHours();
  if (h < 11) return "breakfast";
  if (h < 15) return "lunch";
  if (h >= 17 && h < 22) return "dinner";
  return "snack";
}

function nowLocalInput(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function num(s: string): number | null {
  if (s.trim() === "") return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export type CalorieKind = "food" | "burn";

export function CaloriesCard({ data, now }: { data: AppData; now: number }) {
  const [add, setAdd] = useState<CalorieKind | null>(null);
  const [details, setDetails] = useState(false);
  const c = caloriesForDay(data, now);
  const goal = data.settings.calorieGoal;
  const pct = goal ? Math.min(1, c.eaten / goal) : 0;

  return (
    <Card className="p-4" data-testid="calories-card">
      <button type="button" onClick={() => setDetails(true)} className="block w-full text-left" aria-label="Today's calories details">
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["Eaten", c.eaten, "calories-eaten"],
              ["Burned", c.burned, "calories-burned"],
              ["Net", c.net, "calories-net"],
            ] as const
          ).map(([k, v, id]) => (
            <div key={k} className="min-w-0">
              <p className="text-[12px] text-muted">{k}</p>
              <p className="tnum truncate text-[22px] font-bold" data-testid={id}>
                {k === "Net" && v > 0 ? "+" : ""}
                {fmtNum(v)}
              </p>
            </div>
          ))}
        </div>
        {goal ? (
          <div className="mt-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-field" aria-hidden="true">
              <div className="h-full rounded-full bg-ink" style={{ width: `${pct * 100}%` }} />
            </div>
            <p className="tnum mt-1.5 text-[13px] text-muted">
              {c.eaten <= goal ? `${fmtNum(goal - c.eaten)} kcal left of ${fmtNum(goal)}` : `${fmtNum(c.eaten - goal)} kcal over your ${fmtNum(goal)} goal`}
            </p>
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-muted">kcal today · set a daily goal in Settings</p>
        )}
      </button>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button size="sm" onClick={() => setAdd("food")}>
          <Utensils size={16} /> Add eaten
        </Button>
        <Button size="sm" onClick={() => setAdd("burn")}>
          <Flame size={16} /> Add burned
        </Button>
      </div>
      <CalorieSheet data={data} kind={add} onClose={() => setAdd(null)} />
      <DaySheet data={data} now={now} open={details} onClose={() => setDetails(false)} />
    </Card>
  );
}

export function CalorieSheet({ data, kind, onClose }: { data: AppData; kind: CalorieKind | null; onClose: () => void }) {
  return (
    <Sheet open={!!kind} onClose={onClose} title={kind === "burn" ? "Calories burned" : "Calories eaten"}>
      {kind && <CalorieForm data={data} initial={kind} onDone={onClose} />}
    </Sheet>
  );
}

function CalorieForm({ data, initial, onDone }: { data: AppData; initial: CalorieKind; onDone: () => void }) {
  const [kind, setKind] = useState<CalorieKind>(initial);
  const [when, setWhen] = useState(nowLocalInput);
  const [cal, setCal] = useState("");
  const [protein, setProtein] = useState("");
  const [meal, setMeal] = useState<MealType>(() => guessMeal(Date.now()));
  const [source, setSource] = useState("Apple Watch");
  const [notes, setNotes] = useState("");
  const whenMs = new Date(when).getTime();
  const cardioToday = Number.isFinite(whenMs) ? caloriesForDay(data, whenMs).burnCardio : 0;

  const save = () => {
    const c = num(cal);
    if (!c) return toast("Enter the calories.");
    const at = new Date(when).getTime() || Date.now();
    if (kind === "food") {
      store.update((d) => ({ ...d, activities: [...d.activities, { id: uid(), kind: "food", at, calories: Math.round(c), meal, protein: num(protein), notes }] }), true);
    } else {
      store.update((d) => ({ ...d, activities: [...d.activities, { id: uid(), kind: "burn", at, calories: Math.round(c), source: source.trim() || "Manual", notes }] }), true);
    }
    toast(`${Math.round(c)} kcal ${kind === "food" ? "eaten" : "burned"} saved`);
    onDone();
  };

  return (
    <div className="space-y-4 pb-3">
      <Segmented
        label="Entry type"
        value={kind}
        onChange={setKind}
        options={[
          { value: "food", label: "Eaten" },
          { value: "burn", label: "Burned" },
        ]}
      />
      <Field label="Calories (kcal)">
        <input
          className={cx(inputCls, "tnum text-[22px] font-bold")}
          inputMode="numeric"
          pattern="[0-9]*"
          value={cal}
          onChange={(e) => setCal(e.target.value.replace(/[^0-9]/g, ""))}
          placeholder={kind === "food" ? "650" : "540"}
          aria-label="Calories"
          autoFocus
        />
      </Field>
      {kind === "food" ? (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Meal">
            {MEALS.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={meal === m.value}
                onClick={() => setMeal(m.value)}
                className={cx("min-h-11 rounded-full border px-4 text-[15px] font-medium", meal === m.value ? "border-ink bg-ink text-on-ink" : "border-line text-ink-2")}
              >
                {m.label}
              </button>
            ))}
          </div>
          <Field label="Protein (g) — optional">
            <input className={inputCls} inputMode="numeric" value={protein} onChange={(e) => setProtein(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Optional" aria-label="Protein grams" />
          </Field>
        </>
      ) : (
        <>
          <Field label="Source">
            <input className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Apple Watch" />
          </Field>
          <p className="text-[13px] leading-relaxed text-muted">
            Tip: on your iPhone, the Fitness app shows the Watch&apos;s Active Calories (the Move ring). Enter that total once a day.
            {cardioToday > 0 &&
              ` You already have ${fmtNum(cardioToday)} kcal on cardio logs for this day, and those count toward Burned too — don't add them twice.`}
          </p>
        </>
      )}
      <Field label="When">
        <input type="datetime-local" className={inputCls} value={when} onChange={(e) => setWhen(e.target.value)} />
      </Field>
      <Field label="Note">
        <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={kind === "food" ? "e.g. Chicken rice bowl" : "Optional"} />
      </Field>
      <Button variant="primary" size="lg" className="w-full" onClick={save}>
        Save
      </Button>
    </div>
  );
}

function DaySheet({ data, now, open, onClose }: { data: AppData; now: number; open: boolean; onClose: () => void }) {
  const c = caloriesForDay(data, now);
  const [del, setDel] = useState<string | null>(null);
  const [add, setAdd] = useState<CalorieKind | null>(null);
  const row = "flex min-h-14 items-center gap-3 border-b border-line/60 py-2";
  return (
    <>
      <Sheet open={open} onClose={onClose} title="Today's calories" full>
        <div className="pb-4">
          <div className="grid grid-cols-3 gap-2">
            {[
              ["Eaten", c.eaten],
              ["Burned", c.burned],
              ["Net", c.net],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-2xl bg-field p-3">
                <p className="text-[12px] text-muted">{k}</p>
                <p className="tnum text-[19px] font-bold">{fmtNum(v as number)}</p>
              </div>
            ))}
          </div>
          {c.protein > 0 && <p className="tnum mt-2 text-[14px] text-ink-2">Protein: {fmtNum(c.protein)} g</p>}

          <h3 className="mb-1 mt-6 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Eaten</h3>
          {c.food.length === 0 && <p className="py-2 text-[15px] text-muted">Nothing logged yet.</p>}
          {c.food.map((f) => (
            <div key={f.id} className={row}>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">{MEAL_LABEL[f.meal]}</p>
                <p className="truncate text-[13px] text-muted">
                  {new Date(f.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                  {f.protein ? ` · ${f.protein} g protein` : ""}
                  {f.notes ? ` · ${f.notes}` : ""}
                </p>
              </div>
              <span className="tnum text-[16px] font-bold">{fmtNum(f.calories)}</span>
              <button type="button" aria-label={`Delete ${MEAL_LABEL[f.meal]} entry`} onClick={() => setDel(f.id)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
                <Trash2 size={18} />
              </button>
            </div>
          ))}

          <h3 className="mb-1 mt-6 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Burned</h3>
          {c.burns.length === 0 && c.cardio.length === 0 && <p className="py-2 text-[15px] text-muted">Nothing logged yet.</p>}
          {c.burns.map((b) => (
            <div key={b.id} className={row}>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">{b.source}</p>
                <p className="truncate text-[13px] text-muted">
                  {new Date(b.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                  {b.notes ? ` · ${b.notes}` : ""}
                </p>
              </div>
              <span className="tnum text-[16px] font-bold">{fmtNum(b.calories)}</span>
              <button type="button" aria-label={`Delete ${b.source} entry`} onClick={() => setDel(b.id)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
                <Trash2 size={18} />
              </button>
            </div>
          ))}
          {c.cardio.map((x) => (
            <div key={x.id} className={row}>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">Cardio · {x.type === "stairmaster" ? "StairMaster" : x.type[0].toUpperCase() + x.type.slice(1)}</p>
                <p className="text-[13px] text-muted">{x.minutes} min · from your cardio log</p>
              </div>
              <span className="tnum pr-11 text-[16px] font-bold">{fmtNum(x.calories ?? 0)}</span>
            </div>
          ))}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button size="sm" onClick={() => setAdd("food")}>
              <Plus size={16} /> Eaten
            </Button>
            <Button size="sm" onClick={() => setAdd("burn")}>
              <Plus size={16} /> Burned
            </Button>
          </div>
        </div>
      </Sheet>
      <CalorieSheet data={data} kind={add} onClose={() => setAdd(null)} />
      <Confirm
        open={!!del}
        title="Delete entry?"
        message="This calorie entry will be permanently removed."
        confirmLabel="Delete"
        danger
        onCancel={() => setDel(null)}
        onConfirm={() => {
          store.update((d) => ({ ...d, activities: d.activities.filter((a) => a.id !== del) }), true);
          setDel(null);
          toast("Entry deleted");
        }}
      />
    </>
  );
}
