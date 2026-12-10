/**
 * Turns a plain-language workout description into structured entries, with
 * no network or AI service. Handles typed or dictated text such as:
 *   "Bench 135x8, 135x8, 145x6"         "squats 3 sets of 5 at 225"
 *   "lat pulldown 120 for 10, 10, 9"    "pull ups 3x10"
 *   "RDL 185 x 8 x 3"                    "ran 2 miles in 20 minutes"
 */

import type { CardioType, ExerciseDef, Settings } from "./types";

type Unit = Settings["unit"];

export interface ParsedSet {
  weight: number | null;
  reps: number;
}
export type ParsedItem =
  | { kind: "lift"; line: string; name: string; exercise: ExerciseDef | null; sets: ParsedSet[]; issue: string | null }
  | { kind: "cardio"; line: string; type: CardioType; minutes: number | null; distance: number | null; distanceUnit: "mi" | "km"; issue: string | null };

export interface ParseResult {
  items: ParsedItem[];
  yesterday: boolean;
}

// ---------- number words ----------
const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** "one hundred thirty five" → 135, "one thirty five" → 135, "twenty five" → 25, "a set" stays. */
export function wordsToDigits(text: string): string {
  const toks = text.split(/(\s+|-)/);
  const out: string[] = [];
  let i = 0;
  const word = (k: number) => (toks[k] ?? "").toLowerCase().replace(/[.,;:!?]+$/, "");
  const punct = (k: number) => (toks[k] ?? "").match(/[.,;:!?]+$/)?.[0] ?? "";
  const isNum = (w: string) => w in SMALL || w in TENS || w === "hundred";
  while (i < toks.length) {
    const w = word(i);
    if (!isNum(w) || w === "hundred") {
      out.push(toks[i]);
      i++;
      continue;
    }
    // Collect a run of number words separated by spaces/hyphens/"and".
    const run: string[] = [];
    let j = i;
    while (j < toks.length) {
      const t = word(j);
      if (isNum(t)) {
        run.push(t);
        if (punct(j)) {
          j++;
          break;
        }
      } else if (/^(\s+|-)$/.test(toks[j]) || (t === "and" && run[run.length - 1] === "hundred")) {
        /* separator */
      } else break;
      j++;
    }
    while (j > i && /^(\s+|-)$/.test(toks[j - 1])) j--;
    out.push(String(runValue(run)) + punct(j - 1));
    i = j;
  }
  return out.join("");
}

function pairValue(ws: string[]): number {
  // up to two words: "thirty five", "twelve"
  let v = 0;
  for (const w of ws) v += SMALL[w] ?? TENS[w] ?? 0;
  return v;
}
function runValue(run: string[]): number {
  const h = run.indexOf("hundred");
  if (h >= 0) return (h === 0 ? 1 : pairValue(run.slice(0, h))) * 100 + pairValue(run.slice(h + 1));
  // "one thirty five" / "two twenty five": single digit followed by 10–99
  if (run.length >= 2 && SMALL[run[0]] !== undefined && SMALL[run[0]] < 10 && (run[1] in TENS || (SMALL[run[1]] ?? 0) >= 10)) {
    return SMALL[run[0]] * 100 + pairValue(run.slice(1));
  }
  return pairValue(run);
}

// ---------- normalising ----------
function normalize(line: string): string {
  let s = " " + wordsToDigits(line.toLowerCase()) + " ";
  s = s.replace(/[×*]/g, " x ").replace(/@/g, " at ");
  s = s.replace(/(\d),(\d{3})\b/g, "$1$2"); // 1,000
  s = s.replace(/\b(pounds?|lbs?\.?|#)(?=\s|$|,)/g, " lb ").replace(/\b(kilos?|kgs?|kilograms?)\b/g, " kg ");
  s = s.replace(/\b(repetitions?|reps?)\b/g, " reps ").replace(/\b(sets?|rounds?)\b/g, " sets ");
  s = s.replace(/(\d)\s*(?:x|by|times)\s*(\d)/g, "$1 x $2").replace(/(\d)\s*(?:x|by|times)\s*(\d)/g, "$1 x $2");
  s = s.replace(/(\d)(lb|kg)\b/g, "$1 $2");
  return s.replace(/\s+/g, " ");
}

// ---------- exercise matching ----------
const FILLER = new Set("i did do then and also next after that some my a an the of on with at for plus finally first did some went".split(" "));
const QUALIFIERS = new Set("barbell dumbbell cable machine smith seated standing incline decline single arm one lying close grip ez bar".split(" "));
const EXPAND: [RegExp, string][] = [
  [/\brdls?\b/g, "romanian deadlift"],
  [/\bohp\b/g, "overhead shoulder press"],
  [/\bmilitary press\b/g, "overhead shoulder press"],
  [/\bdb\b/g, "dumbbell"],
  [/\bbb\b/g, "barbell"],
  [/\bskull ?crushers?\b/g, "skull crusher"],
  [/\bflyes\b/g, "fly"],
  [/\bflies\b/g, "fly"],
  [/\bbulgarians?\b/g, "bulgarian split squat"],
  [/\blaterals\b/g, "lateral raise"],
  [/\bhamstring curls?\b/g, "leg curl"],
  [/\b(?:bicep|biceps) curls?\b/g, "curl"],
];

function tokens(s: string): string[] {
  let t = " " + s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ") + " ";
  t = t.replace(/\b(pull|push|chin) (ups?|downs?)\b/g, "$1$2").replace(/\b(pull|push) (down)s?\b/g, "$1$2");
  return t
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && /(ches|shes|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
}

function expand(name: string): string {
  let s = " " + name.toLowerCase() + " ";
  for (const [re, rep] of EXPAND) s = s.replace(re, rep);
  return s;
}

export function matchExercise(rawName: string, exercises: ExerciseDef[], prefer: Set<string>): ExerciseDef | null {
  const input = tokens(expand(rawName)).filter((w) => !FILLER.has(w));
  if (!input.length) return null;
  let best: { ex: ExerciseDef; score: number } | null = null;
  for (const ex of exercises) {
    const et = tokens(ex.name.replace(/\(.*?\)/g, "")).filter((w) => !FILLER.has(w) && w !== "or" && w !== "assisted");
    const set = new Set(et);
    const matched = input.filter((w) => set.has(w));
    if (!matched.some((w) => !QUALIFIERS.has(w))) continue;
    const extra = et.filter((w) => !input.includes(w)).length;
    const unmatched = input.length - matched.length;
    const score = matched.length - 0.3 * extra - 0.25 * unmatched + (prefer.has(ex.id) ? 0.4 : 0) + (ex.custom ? 0.1 : 0);
    if (score > 0.3 && (!best || score > best.score)) best = { ex, score };
  }
  return best?.ex ?? null;
}

// ---------- splitting ----------
export function splitLines(text: string): string[] {
  const t = wordsToDigits(text)
    .replace(/\r/g, "")
    .replace(/[;\n]+/g, "\n")
    .replace(/\.\s+(?=[A-Za-z])/g, "\n")
    .replace(/,?\s*\b(?:and then|then|after that|next|followed by)\b\s*/gi, "\n")
    // a comma followed by a word (not "and"/"x") that leads to a number starts a new exercise
    .replace(/,\s*(?=(?!and\b|x\b|at\b|for\b)[a-z][a-z\- ]*?\d)/gi, "\n")
    .replace(/\s+and\s+(?=(?!x\b|at\b|for\b)[a-z][a-z\- ]*?\d)/gi, "\n");
  return t
    .split("\n")
    .map((l) => l.trim().replace(/^(?:and|also|plus|i did|did)\s+/i, ""))
    .filter((l) => /[a-z]/i.test(l));
}

// ---------- sets ----------
const NUM = String.raw`(\d+(?:\.\d+)?)`;

export function parseSets(norm: string, unit: Unit): { sets: ParsedSet[]; issue: string | null } {
  let s = norm;
  const bodyweight = /\b(bodyweight|body weight|bw)\b/.test(s);
  let unitFactor = 1;
  if (unit === "lb" && /\bkg\b/.test(s)) unitFactor = 2.20462;
  if (unit === "kg" && /\blb\b/.test(s)) unitFactor = 1 / 2.20462;
  const step = unit === "kg" ? 0.5 : 1;
  const w = (x: number | null) => (x === null || bodyweight ? null : Math.round((x * unitFactor) / step) * step);
  const rep = (n: number, weight: number | null, reps: number) => Array.from({ length: Math.min(n, 20) }, () => ({ weight: w(weight), reps }));

  // A: W x R x S  (225 x 5 x 3) — or S x R x W when the last number is the big one
  const m = s.match(new RegExp(`${NUM} x (\\d+) x ${NUM}`));
  if (m) {
    const [a, b, c] = [+m[1], +m[2], +m[3]];
    if (c <= 10 && a > c) return { sets: rep(c, a, b), issue: null };
    return { sets: rep(a, c, b), issue: null };
  }

  // Tagged numbers
  const setsN = s.match(/(\d+) sets\b/);
  const repsAfterSetsOf = s.match(/sets of (\d+)/);
  const repsTag = s.match(/(\d+) reps\b/);
  const weightTag = s.match(new RegExp(`${NUM} (?:lb|kg)\\b`)) ?? s.match(new RegExp(`\\b(?:at|with|using) ${NUM}\\b`));
  let weight = weightTag ? +weightTag[1] : null;

  // B: list of weight x reps pairs: "135x8, 145x6" or "135 for 8, 145 for 6"
  const pairs = [...s.matchAll(new RegExp(`${NUM} (?:x|for) (\\d+)(?! sets)`, "g"))];
  if (pairs.length >= 1) {
    const first = pairs[0];
    const a = +first[1];
    const b = +first[2];
    // "3x8 at 135" / "135 3x8" — sets x reps with a separate weight
    if (pairs.length === 1 && a <= 10 && (weight !== null || bodyweight || a <= 6)) {
      if (weight === null) {
        const rest = s.replace(first[0], " ");
        const lone = rest.match(new RegExp(`(?:^|\\s)${NUM}(?=\\s|$)`));
        if (lone) weight = +lone[1];
      }
      if (weight !== null || bodyweight) return { sets: rep(a, weight, b), issue: null };
      return { sets: rep(a, null, b), issue: null };
    }
    // "135 for 8, 8, 7" — one weight, several rep counts
    const forList = s.match(new RegExp(`${NUM} (?:lb |kg )?(?:x|for) ((?:\\d+(?:\\s*(?:,|and)\\s*|\\s+))+\\d+|\\d+)`));
    if (pairs.length === 1 && forList) {
      const reps = forList[2].match(/\d+/g)!.map(Number);
      if (setsN && reps.length === 1) return { sets: rep(+setsN[1], +forList[1], reps[0]), issue: null };
      return { sets: reps.map((r) => ({ weight: w(+forList[1]), reps: r })), issue: null };
    }
    const out: ParsedSet[] = pairs.map((p) => ({ weight: w(+p[1]), reps: +p[2] }));
    if (setsN && out.length === 1) return { sets: rep(+setsN[1], +pairs[0][1], +pairs[0][2]), issue: null };
    return { sets: out, issue: null };
  }

  // C: "3 sets of 8 at 135", "135 lb 3 sets 8 reps", "3 sets 10 reps"
  if (setsN) {
    const r = repsAfterSetsOf ? +repsAfterSetsOf[1] : repsTag ? +repsTag[1] : null;
    if (weight === null && !bodyweight) {
      s = s.replace(setsN[0], " ").replace(repsAfterSetsOf?.[0] ?? "\u0000", " ").replace(repsTag?.[0] ?? "\u0000", " ");
      const lone = s.match(new RegExp(`(?:^|\\s)${NUM}(?=\\s|$)`));
      if (lone) weight = +lone[1];
    }
    if (r === null) return { sets: [], issue: "How many reps?" };
    return { sets: rep(+setsN[1], weight, r), issue: null };
  }

  // D: "10 reps" / "8 reps at 135"
  if (repsTag) return { sets: rep(1, weight, +repsTag[1]), issue: null };

  // E: bare list "10, 10, 9" (bodyweight)
  const nums = s.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length >= 2 && nums.every((n) => n <= 50)) return { sets: nums.map((r) => ({ weight: null, reps: r })), issue: null };
  if (nums.length === 1) return { sets: [], issue: "Add reps, e.g. 3x8 or 135x8." };
  return { sets: [], issue: "Couldn't find sets and reps." };
}

// ---------- cardio ----------
const CARDIO: [RegExp, CardioType][] = [
  [/\b(ran|run|running|jog|jogged|jogging|treadmill)\b/, "running"],
  [/\b(bike|biked|biking|cycle|cycled|cycling|spin|peloton)\b/, "cycling"],
  [/\b(stair ?master|stairs|stair climber|stepmill)\b/, "stairmaster"],
  [/\b(walk|walked|walking|hike|hiked)\b/, "walking"],
  [/\b(rowing|rower|erg|rowed)\b/, "rowing"],
];

function parseCardio(line: string, norm: string): ParsedItem | null {
  const hit = CARDIO.find(([re]) => re.test(norm));
  if (!hit) return null;
  const hours = norm.match(new RegExp(`${NUM} (?:hours?|hrs?|h)\\b`));
  const mins = norm.match(new RegExp(`${NUM} ?(?:minutes?|mins?|m)\\b(?! ?i)`));
  const minutes = (hours ? +hours[1] * 60 : 0) + (mins ? +mins[1] : 0) || null;
  const dist = norm.match(new RegExp(`${NUM} ?(miles?|mi|kilometers?|km|k)\\b`));
  return {
    kind: "cardio",
    line,
    type: hit[1],
    minutes: minutes ? Math.round(minutes) : null,
    distance: dist ? +dist[1] : null,
    distanceUnit: dist && /^(k|km|kilometers?)$/.test(dist[2]) ? "km" : "mi",
    issue: minutes ? null : "How many minutes?",
  };
}

// ---------- main ----------
export function parseWorkoutText(text: string, exercises: ExerciseDef[], prefer: string[], unit: Unit): ParseResult {
  const yesterday = /\byesterday\b/i.test(text);
  const preferSet = new Set(prefer);
  const items: ParsedItem[] = [];
  for (const raw of splitLines(text.replace(/\b(yesterday|today|this (?:morning|evening|afternoon)|tonight)\b/gi, " "))) {
    const norm = normalize(raw);
    const cardio = parseCardio(raw, norm);
    if (cardio) {
      items.push(cardio);
      continue;
    }
    const firstNum = norm.search(/\d/);
    const strip = (t: string) => t.replace(/\d+(?:\.\d+)?/g, " ").replace(/\b(sets|reps|lb|kg|x|at|for|of|with|on|the|in|and)\b/g, " ").replace(/[,.]/g, " ").trim();
    // Name usually comes first ("bench 3x8"); otherwise use the words around the numbers ("3 sets of 8 on bench").
    const name = strip(firstNum < 0 ? norm : norm.slice(0, firstNum)) || strip(norm);
    if (!name) continue;
    const exercise = matchExercise(name, exercises, preferSet);
    const { sets, issue } = firstNum < 0 ? { sets: [], issue: "Add sets and reps, e.g. 3x8 at 135." } : parseSets(norm.slice(firstNum - 1), unit);
    items.push({
      kind: "lift",
      line: raw,
      name: name.replace(/\s+/g, " "),
      exercise,
      sets,
      issue: issue ?? (exercise ? null : "Exercise not recognised"),
    });
  }
  return { items, yesterday };
}
