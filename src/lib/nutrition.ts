import type { AppData, BurnEntry, CardioEntry, FoodEntry } from "./types";
import { addDays, startOfDay } from "./utils";

export interface DayCalories {
  day: number;
  eaten: number;
  protein: number;
  /** Manually entered burn (e.g. Apple Watch active calories). */
  burnManual: number;
  /** Calories saved on cardio logs. */
  burnCardio: number;
  burned: number;
  net: number;
  food: FoodEntry[];
  burns: BurnEntry[];
  cardio: CardioEntry[];
}

export function caloriesForDay(data: AppData, t: number): DayCalories {
  const day = startOfDay(t);
  const end = addDays(day, 1);
  const inDay = data.activities.filter((a) => a.at >= day && a.at < end);
  const food = inDay.filter((a): a is FoodEntry => a.kind === "food").sort((a, b) => a.at - b.at);
  const burns = inDay.filter((a): a is BurnEntry => a.kind === "burn").sort((a, b) => a.at - b.at);
  const cardio = inDay.filter((a): a is CardioEntry => a.kind === "cardio" && !!a.calories);
  const eaten = food.reduce((s, f) => s + f.calories, 0);
  const protein = food.reduce((s, f) => s + (f.protein ?? 0), 0);
  const burnManual = burns.reduce((s, b) => s + b.calories, 0);
  const burnCardio = cardio.reduce((s, c) => s + (c.calories ?? 0), 0);
  const burned = burnManual + burnCardio;
  return { day, eaten, protein, burnManual, burnCardio, burned, net: eaten - burned, food, burns, cardio };
}

export function hasCalorieData(data: AppData): boolean {
  return data.activities.some((a) => a.kind === "food" || a.kind === "burn" || (a.kind === "cardio" && !!a.calories));
}
