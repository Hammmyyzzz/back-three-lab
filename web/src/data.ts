import type { AppData, Predictor } from "./types";

export async function loadData(): Promise<AppData> {
  const res = await fetch("./app_data.json");
  if (!res.ok) throw new Error(`Could not load data (${res.status})`);
  return res.json() as Promise<AppData>;
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));
const poisson = (lambda: number, k: number) => (Math.exp(-lambda) * lambda ** k) / factorial(k);

export interface Prediction {
  xgHome: number; xgAway: number;
  win: number; draw: number; loss: number;
  grid: number[][]; // grid[homeGoals][awayGoals], 0..5
}

/** Same goals model as pipeline/predictor.py, with the Dixon-Coles low-score adjustment. */
export function predict(model: Predictor, home: string, away: string, venue: "home" | "away" | "neutral" = "home"): Prediction {
  const lam = (a: string, b: string, atHome: number) => {
    const A = model.teams[a], B = model.teams[b], c = model.coef;
    return Math.exp(model.intercept + A.att + B.def + c.home * atHome + (c.elo ?? 0) * (A.elo - B.elo) / 100 + (c.country ?? 0) * (A.country - B.country));
  };
  return fromGoals(lam(home, away, venue === "home" ? 1 : 0), lam(away, home, venue === "away" ? 1 : 0), model.rho);
}

/** Result probabilities for two expected-goals figures (Poisson + Dixon-Coles).
 *  Also used for the availability adjustment, which only rescales xgHome and xgAway. */
export function fromGoals(xgHome: number, xgAway: number, rho: number): Prediction {
  const raw: number[][] = [];
  let total = 0;
  for (let i = 0; i <= 10; i++) {
    raw[i] = [];
    for (let j = 0; j <= 10; j++) {
      let p = poisson(xgHome, i) * poisson(xgAway, j);
      if (i === 0 && j === 0) p *= 1 - xgHome * xgAway * rho;
      else if (i === 0 && j === 1) p *= 1 + xgHome * rho;
      else if (i === 1 && j === 0) p *= 1 + xgAway * rho;
      else if (i === 1 && j === 1) p *= 1 - rho;
      raw[i][j] = p; total += p;
    }
  }
  let win = 0, draw = 0, loss = 0;
  const grid: number[][] = [];
  raw.forEach((row, i) => row.forEach((v, j) => {
    const p = v / total;
    if (i > j) win += p; else if (i === j) draw += p; else loss += p;
    if (i <= 5 && j <= 5) (grid[i] ??= [])[j] = p;
  }));
  return { xgHome, xgAway, win, draw, loss, grid };
}

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;
export const ordinal = (n: number) =>
  n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
/** "2026-12-09" -> "9 Dec 2026", read as a calendar date (no time-zone shift). */
export const fmtDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
