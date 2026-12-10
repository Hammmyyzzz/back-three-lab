/**
 * The knockout bracket's structure (UEFA's rules, as pipeline/bracket_rules.py) for "Make your own bracket"
 * and the projected tree. Slot ids and the draw encoding match pipeline/bracket.py.
 *
 * Path k (1-4) is a top-8 pair with the play-off ties that feed it: 1 = positions 1/2 with 15/16 v 17/18,
 * 2 = 3/4 with 13/14 v 19/20, 3 = 5/6 with 11/12 v 21/22, 4 = 7/8 with 9/10 v 23/24. Half 0 holds league
 * position 1. In each half path 1 meets path 4 and path 2 meets path 3 in the quarter-finals; the 1/2 and 3/4
 * slots hold the better seeding position and host the second leg, as do seeded clubs in the play-offs and
 * top-8 clubs in the round of 16.
 */
import type { Bracket, KnockoutLeg, KnockoutRound } from "./types";

export const PATHS = [1, 2, 3, 4] as const;
type Path = (typeof PATHS)[number];
const TOP: Record<Path, [number, number]> = { 1: [1, 2], 2: [3, 4], 3: [5, 6], 4: [7, 8] };
const PO_SEEDED: Record<Path, [number, number]> = { 1: [15, 16], 2: [13, 14], 3: [11, 12], 4: [9, 10] };
const PO_UNSEEDED: Record<Path, [number, number]> = { 1: [17, 18], 2: [19, 20], 3: [21, 22], 4: [23, 24] };
export const QF_PATHS: [Path, Path][] = [[1, 4], [2, 3]];
/** Paths in the order they sit down a half of the tree, so quarter-final opponents are neighbours. */
export const TREE_ORDER: Path[] = [1, 4, 2, 3];

/** Draw outcome: for each path, bits (top, seeded, unseeded) = 1 if the pair's second club is in half 0. */
export type Draw = Record<Path, [number, number, number]>;
export const DRAW_COUNT = 2048;

export function decodeDraw(n: number): Draw {
  const b = (i: number) => (n >> i) & 1;
  return { 1: [0, b(0), b(1)], 2: [b(2), b(3), b(4)], 3: [b(5), b(6), b(7)], 4: [b(8), b(9), b(10)] };
}

/** League positions in each half and path: [top-8 club, seeded play-off club, unseeded play-off club]. */
export function slotPositions(draw: Draw): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {};
  for (const k of PATHS) {
    const pairs = [TOP[k], PO_SEEDED[k], PO_UNSEEDED[k]];
    for (const h of [0, 1]) {
      out[`${h}${k}`] = pairs.map((pair, i) => {
        const inHalf0 = draw[k][i] ? pair[1] : pair[0];
        const other = draw[k][i] ? pair[0] : pair[1];
        return h === 0 ? inHalf0 : other;
      }) as [number, number, number];
    }
  }
  return out;
}

export interface TieDef {
  id: string;
  round: KnockoutRound;
  half: 0 | 1 | null;
  /** Where each side comes from: a league position, or the winner of an earlier tie. b hosts the second leg. */
  a: { pos: number } | { from: string };
  b: { pos: number } | { from: string };
}

/** Every tie, in the order used for share links: play-offs, round of 16, quarter-finals, semi-finals, final. */
export function tieDefs(draw: Draw): TieDef[] {
  const sp = slotPositions(draw), out: TieDef[] = [];
  for (const h of [0, 1] as const) for (const k of PATHS)
    out.push({ id: `po${h}${k}`, round: "Playoffs", half: h, a: { pos: sp[`${h}${k}`][2] }, b: { pos: sp[`${h}${k}`][1] } });
  for (const h of [0, 1] as const) for (const k of PATHS)
    out.push({ id: `r16${h}${k}`, round: "Round of 16", half: h, a: { from: `po${h}${k}` }, b: { pos: sp[`${h}${k}`][0] } });
  for (const h of [0, 1] as const) QF_PATHS.forEach(([k1, k2], j) =>
    out.push({ id: `qf${h}${j}`, round: "Quarterfinals", half: h, a: { from: `r16${h}${k2}` }, b: { from: `r16${h}${k1}` } }));
  for (const h of [0, 1] as const)
    out.push({ id: `sf${h}`, round: "Semifinals", half: h, a: { from: `qf${h}1` }, b: { from: `qf${h}0` } });
  out.push({ id: "final", round: "Final", half: null, a: { from: "sf0" }, b: { from: "sf1" } });
  return out;
}

/** Winners of real ties already decided: "round|clubA|clubB" (sorted) -> winner. */
export function decidedTies(legs: KnockoutLeg[]): Map<string, string> {
  const byTie = new Map<string, KnockoutLeg[]>();
  for (const l of legs) if (l.status === "played") {
    const key = `${l.round}|${[l.home, l.away].sort().join("|")}`;
    byTie.set(key, [...(byTie.get(key) ?? []), l]);
  }
  const out = new Map<string, string>();
  const winner = (l: KnockoutLeg, h: number, a: number) => {
    if (h !== a) return h > a ? l.home : l.away;
    const m = /^PEN (\d+)-(\d+)$/.exec(l.decided);
    return m ? (Number(m[1]) > Number(m[2]) ? l.home : l.away) : null;
  };
  for (const [key, ls] of byTie) {
    if (key.startsWith("Final|")) {
      const w = winner(ls[0], ls[0].home_goals!, ls[0].away_goals!);
      if (w) out.set(key, w);
      continue;
    }
    const l1 = ls.find((l) => l.leg === 1), l2 = ls.find((l) => l.leg === 2);
    if (!l1 || !l2) continue;
    const w = winner(l2, l2.home_goals! + l1.away_goals!, l2.away_goals! + l1.home_goals!);
    if (w) out.set(key, w);
  }
  return out;
}

export interface Tie extends TieDef {
  clubA: string | null;
  clubB: string | null;
  /** Model chance that clubA goes through (null until both clubs are known). */
  pA: number | null;
  winner: string | null;
  /** True when the real tie has been played and decided: the pick is the real winner. */
  locked: boolean;
}

/** The chance that x goes through against y (y at home in the second leg), or wins the final. */
export function tieChance(b: Bracket, round: KnockoutRound, x: string, y: string): number | null {
  const i = b.ties.clubs.indexOf(x), j = b.ties.clubs.indexOf(y);
  if (i < 0 || j < 0) return null;
  return (round === "Final" ? b.ties.final : b.ties.two_legs)[i][j];
}

/** The whole bracket for a league table, a draw and a set of picks (tie id -> winner). Picks that no longer fit
 *  (the club is not in that tie) are dropped; decided real ties use the real winner. */
export function buildTies(b: Bracket, table: string[], draw: Draw, picks: Record<string, string>): Tie[] {
  const decided = decidedTies(b.legs);
  const done: Record<string, Tie> = {};
  const club = (side: TieDef["a"]) => ("pos" in side ? table[side.pos - 1] ?? null : done[side.from]?.winner ?? null);
  return tieDefs(draw).map((d) => {
    const clubA = club(d.a), clubB = club(d.b);
    const both = clubA !== null && clubB !== null;
    const real = both ? decided.get(`${d.round}|${[clubA, clubB].sort().join("|")}`) : undefined;
    const pick = picks[d.id];
    const winner = real ?? (both && (pick === clubA || pick === clubB) ? pick : null);
    const pA = both ? tieChance(b, d.round, clubA!, clubB!) : null;
    const t: Tie = { ...d, clubA, clubB, pA, winner, locked: real !== undefined };
    done[d.id] = t;
    return t;
  });
}

/** The chance of the picked winner of a tie (1 for a decided real tie). */
export const pickChance = (t: Tie): number | null =>
  t.locked ? 1 : t.winner === null || t.pA === null ? null : t.winner === t.clubA ? t.pA : 1 - t.pA;

// ---------- share links: "#bracket/mine/<code>" ----------
// code = "1" + 24 club letters (index in ties.clubs, base 36) + the draw (3 base-36 digits) + the picks
// (one trit per tie, 0 none, 1 side a, 2 side b; three trits per base-36 digit).
const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";

export function encodeBracket(b: Bracket, table: string[], drawN: number, ties: Tie[]): string {
  const clubs = table.map((c) => B36[b.ties.clubs.indexOf(c)]).join("");
  const draw = drawN.toString(36).padStart(3, "0");
  const trits = ties.map((t) => (t.winner === null ? 0 : t.winner === t.clubA ? 1 : 2));
  let picks = "";
  for (let i = 0; i < trits.length; i += 3)
    picks += B36[(trits[i] ?? 0) * 9 + (trits[i + 1] ?? 0) * 3 + (trits[i + 2] ?? 0)];
  return `1${clubs}${draw}${picks}`;
}

export function decodeBracket(b: Bracket, code: string): { table: string[]; drawN: number; picks: Record<string, string> } | null {
  if (!/^1[0-9a-z]{24}[0-9a-z]{3}[0-9a-z]{8}$/.test(code)) return null;
  const table = [...code.slice(1, 25)].map((ch) => b.ties.clubs[B36.indexOf(ch)]);
  if (table.some((c) => c === undefined) || new Set(table).size !== 24) return null;
  const drawN = parseInt(code.slice(25, 28), 36);
  if (!(drawN >= 0 && drawN < DRAW_COUNT)) return null;
  const trits: number[] = [];
  for (const ch of code.slice(28)) {
    const v = B36.indexOf(ch);
    if (v > 26) return null;
    trits.push(Math.floor(v / 9), Math.floor(v / 3) % 3, v % 3);
  }
  // Resolve picks tie by tie, since later ties' clubs depend on earlier picks.
  const draw = decodeDraw(drawN), picks: Record<string, string> = {};
  tieDefs(draw).forEach((d, i) => {
    const ties = buildTies(b, table, draw, picks);
    const t = ties[i];
    if (trits[i] === 1 && t.clubA) picks[d.id] = t.clubA;
    if (trits[i] === 2 && t.clubB) picks[d.id] = t.clubB;
  });
  return { table, drawN, picks };
}

/** A small chance as "1 in 4,300"; larger ones as a percentage. */
export function oneIn(p: number): string {
  if (p >= 0.1) return `${Math.round(p * 100)}%`;
  if (p <= 0) return "none";
  const x = 1 / p;
  const sig = (v: number) => Number(v.toPrecision(2));
  if (x >= 1e9) return `1 in ${sig(x / 1e9).toLocaleString("en-GB")} billion`;
  if (x >= 1e6) return `1 in ${sig(x / 1e6).toLocaleString("en-GB")} million`;
  return `1 in ${sig(x).toLocaleString("en-GB")}`;
}

export const ROUND_LABEL: Record<KnockoutRound, string> = {
  Playoffs: "Knockout play-offs", "Round of 16": "Round of 16", Quarterfinals: "Quarter-finals",
  Semifinals: "Semi-finals", Final: "Final",
};
