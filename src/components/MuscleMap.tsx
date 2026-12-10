import { MUSCLE_LABEL } from "@/lib/exercises";
import type { Muscle } from "@/lib/types";
import { cx } from "@/lib/utils";

/**
 * Anatomical front/back figures made of muscle regions (original drawing).
 * Primary muscles are solid, secondary at half strength, the rest a soft tone.
 * Shapes are drawn for the figure's right side (viewer's left, x < 100) and mirrored.
 */

type Shape = { d: string; m?: Muscle; mirror?: boolean };

const ell = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;
const tile = (x: number, y: number, w: number, h: number, r = 3) =>
  `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;

const SHARED: Shape[] = [
  { d: ell(100, 34, 21, 27) }, // head
  { d: "M89 56H111L113 84H87Z" }, // neck
  { d: ell(57, 186, 9, 6), mirror: true }, // elbow
  { d: "M51 189C41 199 36 226 38 258L49 260C53 236 59 214 63 195C59 188 55 187 51 189Z", m: "forearms", mirror: true },
  { d: "M38 263C34 277 36 292 43 299C50 293 52 277 50 263Z", mirror: true }, // hand
  { d: ell(79, 364, 11, 10), mirror: true }, // knee
];

const FRONT: Shape[] = [
  ...SHARED,
  { d: "M89 72C83 80 72 86 60 90L73 95C81 91 87 87 92 83Z", m: "traps", mirror: true },
  { d: "M45 101C38 109 38 124 42 135L47 127C45 117 47 107 53 97Z", m: "side-delts", mirror: true },
  { d: "M59 92C48 96 44 110 46 127C51 121 59 117 67 115C69 105 67 97 59 92Z", m: "front-delts", mirror: true },
  { d: "M98 93L73 95C65 101 63 113 67 124C73 136 86 140 98 136Z", m: "chest", mirror: true },
  { d: "M47 132C42 148 42 166 46 182L50 181C48 163 50 147 55 134Z", m: "triceps", mirror: true },
  { d: "M62 128C51 136 49 156 52 180C56 186 64 184 66 176C68 156 68 140 62 128Z", m: "biceps", mirror: true },
  { d: tile(88, 142, 10.5, 21), m: "abs", mirror: true },
  { d: tile(88, 166, 10.5, 21), m: "abs", mirror: true },
  { d: tile(88, 190, 10.5, 21), m: "abs", mirror: true },
  { d: "M88 214H98.5V236C94 236 90 233 88 229Z", m: "abs", mirror: true },
  { d: "M85 142L72 140C70 160 72 190 76 214C79 223 84 229 85 230Z", m: "obliques", mirror: true },
  { d: "M85 235C79 240 73 246 69 252L82 262H98V240Z", m: "hip-flexors", mirror: true },
  { d: "M68 255C60 281 60 320 66 350C73 359 83 359 89 352C93 330 92 290 84 264Z", m: "quads", mirror: true },
  { d: "M87 266C94 290 96 320 93 346L98.5 340V264Z", m: "adductors", mirror: true },
  { d: "M68 377C62 397 64 420 71 436H79C78 414 81 392 85 378Z", m: "calves", mirror: true },
  { d: "M87 378C89 400 89 420 84 436H90C94 412 94 392 91 376Z", mirror: true }, // shin
  { d: "M70 440C66 446 70 452 80 452H92C94 446 92 440 88 440Z", mirror: true }, // foot
];

const BACK: Shape[] = [
  ...SHARED,
  { d: "M100 62C94 73 82 84 61 92C73 98 85 108 91 122L100 152Z", m: "traps", mirror: true },
  { d: "M45 101C38 109 38 124 42 135L47 127C45 117 47 107 53 97Z", m: "side-delts", mirror: true },
  { d: "M59 92C48 96 44 110 46 127C53 120 61 114 70 110C68 102 65 96 59 92Z", m: "rear-delts", mirror: true },
  { d: "M71 112C65 120 65 131 70 140C80 142 89 138 95 134L91 123C86 115 79 111 71 112Z", m: "upper-back", mirror: true },
  { d: "M66 141C62 162 68 190 80 212C87 219 92 219 96 216L97 160L95 140C87 146 76 146 66 141Z", m: "lats", mirror: true },
  { d: "M98.5 160L97 216C92 222 88 226 86 230C91 234 96 235 98.5 235Z", m: "lower-back", mirror: true },
  { d: "M49 128C41 144 41 164 46 182C52 186 62 184 66 176C68 156 66 140 63 128Z", m: "triceps", mirror: true },
  { d: "M98.5 238C85 235 71 242 67 257C65 274 72 288 86 290C94 290 98.5 286 98.5 280Z", m: "glutes", mirror: true },
  { d: "M68 292C62 312 64 336 70 354C77 358 85 358 91 353C95 330 95 307 91 293Z", m: "hamstrings", mirror: true },
  { d: "M92 294C96 312 98 330 96.5 346H98.5V292Z", m: "adductors", mirror: true },
  { d: "M68 374C60 391 62 410 70 424C77 428 84 424 88 412C92 396 90 381 86 374Z", m: "calves", mirror: true },
  { d: "M75 425H86L88 439H77Z", mirror: true }, // achilles
  { d: ell(81, 446, 9, 6), mirror: true }, // heel
];

function Figure({ shapes, level, className, label }: { shapes: Shape[]; level: (m?: Muscle) => 0 | 1 | 2; className?: string; label?: string }) {
  const fill = (s: Shape) => {
    if (!s.m) return "color-mix(in srgb, var(--ink) 9%, var(--line))";
    const l = level(s.m);
    return l === 2 ? "var(--ink)" : l === 1 ? "color-mix(in srgb, var(--ink) 52%, var(--line))" : "color-mix(in srgb, var(--ink) 20%, var(--line))";
  };
  const one = (s: Shape, key: string, mirrored: boolean) => (
    <path
      key={key}
      d={s.d}
      fill={fill(s)}
      stroke="var(--card)"
      strokeWidth={1.4}
      strokeLinejoin="round"
      transform={mirrored ? "translate(200 0) scale(-1 1)" : undefined}
      data-muscle={s.m}
      data-level={s.m ? level(s.m) : undefined}
    />
  );
  return (
    <svg viewBox="30 4 140 452" className={className} aria-hidden="true" data-view={label}>
      {shapes.flatMap((s, i) => [one(s, `${i}`, false), ...(s.mirror ? [one(s, `${i}m`, true)] : [])])}
    </svg>
  );
}

export function MuscleMap({
  primary,
  secondary = [],
  size = "lg",
  className,
}: {
  primary: Muscle[];
  secondary?: Muscle[];
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const p = new Set(primary);
  const s = new Set(secondary.filter((m) => !p.has(m)));
  const level = (m?: Muscle): 0 | 1 | 2 => (!m ? 0 : p.has(m) ? 2 : s.has(m) ? 1 : 0);
  const label =
    `Muscles worked: ${primary.map((m) => MUSCLE_LABEL[m]).join(", ") || "none listed"}` +
    (s.size ? `. Also works: ${[...s].map((m) => MUSCLE_LABEL[m]).join(", ")}` : "");
  const h = size === "sm" ? "h-14" : size === "md" ? "h-36" : "h-64";

  if (size === "sm") {
    // One figure: the side that shows more of the primary muscles.
    const score = (shapes: Shape[]) => new Set(shapes.filter((x) => x.m && p.has(x.m)).map((x) => x.m)).size;
    const back = score(BACK) > score(FRONT);
    return (
      <span role="img" aria-label={label} className={cx("flex shrink-0 items-center", className)} data-testid="muscle-map">
        <Figure shapes={back ? BACK : FRONT} level={level} className={h} label={back ? "back" : "front"} />
      </span>
    );
  }
  return (
    <figure role="img" aria-label={label} className={cx("flex flex-col items-center", className)} data-testid="muscle-map">
      <div className="flex items-end justify-center gap-6">
        <div className="flex flex-col items-center gap-1">
          <Figure shapes={FRONT} level={level} className={h} label="front" />
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Front</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <Figure shapes={BACK} level={level} className={h} label="back" />
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Back</span>
        </div>
      </div>
      {size === "lg" && (
        <figcaption className="mt-3 flex items-center gap-4 text-[12px] text-muted" aria-hidden="true">
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-full bg-ink" /> Primary
          </span>
          {s.size > 0 && (
            <span className="flex items-center gap-1.5">
              <span className="size-3 rounded-full" style={{ background: "color-mix(in srgb, var(--ink) 52%, var(--line))" }} /> Secondary
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
