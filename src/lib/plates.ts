/** Standard gym plates, heaviest first. */
export const PLATES = { lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25] } as const;
export const BARS = { lb: [45, 35, 15], kg: [20, 15, 10] } as const;

export interface PlateLoad {
  /** Plates for one side, heaviest first. */
  perSide: number[];
  /** Total the bar would weigh with these plates. */
  achieved: number;
  /** Target minus achieved (0 when exact; >0 when the plates can't make it). */
  remainder: number;
}

/** Plates per side for a barbell total, greedy from the heaviest plate. */
export function platesPerSide(total: number, bar: number, unit: "lb" | "kg"): PlateLoad {
  const perSide: number[] = [];
  let side = Math.max(0, (total - bar) / 2);
  for (const p of PLATES[unit]) {
    while (side + 1e-9 >= p) {
      perSide.push(p);
      side -= p;
    }
  }
  const achieved = bar + 2 * perSide.reduce((a, b) => a + b, 0);
  return { perSide, achieved, remainder: Math.max(0, Math.round((total - achieved) * 100) / 100) };
}
