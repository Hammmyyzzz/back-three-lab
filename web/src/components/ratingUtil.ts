import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";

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

export const compareHref = (a: string, b: string) => `#compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;
