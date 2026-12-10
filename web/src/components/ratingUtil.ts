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
