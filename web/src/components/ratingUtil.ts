import type { PlayerRatings, PosGroup, Range, RatedPlayer } from "../types";
import { slug } from "../data";

export const GROUPS: PosGroup[] = ["GK", "DF", "MF", "FW"];
export const GROUP_PLURAL: Record<PosGroup, string> = { GK: "goalkeepers", DF: "defenders", MF: "midfielders", FW: "forwards" };
export const GROUP_ONE: Record<PosGroup, string> = { GK: "goalkeeper", DF: "defender", MF: "midfielder", FW: "forward" };
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A per-90 figure as shown: save % as a percentage, everything else to two decimals; a dash if missing. */
export function fmtStat(key: string, v: number | null | undefined) {
  if (v == null) return "–";
  return key === "save_pct" ? `${v.toFixed(1)}%` : v.toFixed(2);
}
export const fmtPct = (v: number | null | undefined) => (v == null ? "–" : Math.round(v).toString());

/** Players whose main FBref position is the group: the population percentiles are measured against. */
export const population = (data: PlayerRatings, g: PosGroup) => data.players.filter((p) => p.main === g);

/** The groups a player can be viewed in: his main position, then his second role if FBref lists one. */
export const groupsOf = (p: RatedPlayer): PosGroup[] => [p.main, ...(p.alt ? [p.alt] : [])];

/** "#compare/Pedri/Jude-Bellingham"; the two roles follow only when either is not the player's main one. */
export const compareHref = (a: string, b: string, roles?: [string, string]) =>
  `#compare/${slug(a)}/${slug(b)}${roles ? `/${roles[0]}/${roles[1]}` : ""}`;

/**
 * The plain verdict for two 90% ranges of the same figure: a clear edge only when they do not
 * overlap, otherwise too close to call. `behind` says what the ranges rest on (minutes or matches).
 */
export interface Verdict { text: string; edge: "a" | "b" | null }
export function verdict(
  a: { name: string; range: Range | undefined }, b: { name: string; range: Range | undefined },
  lowerIsBetter: boolean, behind: string,
): Verdict {
  const missing = [a, b].filter((s) => s.range == null).map((s) => s.name);
  if (missing.length) return { text: `No range for ${missing.join(" or ")} (${behind})`, edge: null };
  const [alo, ahi] = a.range!, [blo, bhi] = b.range!;
  const aHigher = alo > bhi, bHigher = blo > ahi;
  if (!aHigher && !bHigher) return { text: `Too close to call (${behind})`, edge: null };
  const edge = aHigher !== lowerIsBetter ? "a" : "b";
  return { text: `Clear edge to ${edge === "a" ? a.name : b.name} (${behind})`, edge };
}
export const fmtRange = (key: string, r: Range | undefined) => (r == null ? "–" : `${fmtStat(key, r[0])}–${fmtStat(key, r[1])}`);

/** "Overall rating not available: no passing data in our sources", for positions without one. */
export const noOverall = (data: PlayerRatings, g: PosGroup) =>
  data.no_overall?.[g] ? `Overall rating not available: ${data.no_overall[g]}` : null;

/** "Attacking output (non-penalty goals, shots)": a separate score with the stats it uses. */
export const scoreLabel = (data: PlayerRatings, g: PosGroup, s: string) => {
  const d = data.scores?.[g]?.[s];
  return d ? `${d.label} (${d.stats.map((k) => data.stats[k]?.label.toLowerCase() ?? k).join(", ")})` : s;
};

/** How each figure reads in a headline: [a big clear edge, a smaller clear edge]. */
const PHRASE: Record<string, [string, string]> = {
  np_goals: ["scores far more", "edges goals"], assists: ["assists far more", "edges assists"],
  shots: ["shoots far more", "edges shots"], shots_on_target: ["gets far more shots on target", "edges shots on target"],
  fouled: ["is fouled far more", "edges fouls drawn"], crosses: ["crosses far more", "edges crosses"],
  tackles_won: ["wins far more tackles", "edges tackles"], interceptions: ["makes far more interceptions", "edges interceptions"],
  fouls: ["commits far fewer fouls", "commits fewer fouls"], save_pct: ["saves a far higher share", "edges save %"],
  goals_against: ["concedes far fewer", "edges goals against"], clean_sheets: ["keeps far more clean sheets", "edges clean sheets"],
  attack: ["is far ahead on attacking output", "edges attacking output"], defence: ["is far ahead on defensive work", "edges defensive work"],
  rating: ["rates far higher overall", "edges the overall rating"],
};

/** One figure behind a headline: its verdict, and how far apart the two are (0-100, e.g. a percentile gap). */
export interface HeadlineItem { key: string; label: string; edge: "a" | "b" | null; gap: number }

/**
 * A headline from the clearest verdicts: the biggest clear edge first, then the other player's
 * biggest one if he has any, else the leader's next. "Far" only for a gap of 40+ points. It never
 * says "too close to call" beside numbers: with no clear edge it says so, without figures.
 */
export function clearestHeadline(a: string, b: string, items: HeadlineItem[], what = "any stat"): string {
  const clear = items.filter((i) => i.edge).sort((x, y) => y.gap - x.gap);
  if (!clear.length) return `${a} v ${b}: no clear edge on ${what}`;
  const say = (i: HeadlineItem) => {
    const p = PHRASE[i.key] ?? [`is far ahead on ${i.label.toLowerCase()}`, `edges ${i.label.toLowerCase()}`];
    return i.gap >= 40 ? p[0] : p[1];
  };
  const first = clear[0], name = (i: HeadlineItem) => (i.edge === "a" ? a : b);
  const other = clear.find((i) => i.edge !== first.edge);
  if (other) return `${name(first)} ${say(first)}; ${name(other)} ${say(other)}`;
  const next = clear[1];
  return next ? `${name(first)} ${say(first)} and ${say(next)}` : `${name(first)} ${say(first)}`;
}
