import type { PlayerCI, PlayerRatings, PosGroup, Range, RatedPlayer } from "../types";
import { href } from "../paths";

/** The groups players are rated in: line-up roles on Sportmonks, the four positions on FBref. */
export const groupList = (data: PlayerRatings): PosGroup[] =>
  data.roles ? (Object.keys(data.roles) as PosGroup[]) : ["GK", "DF", "MF", "FW"];
export const GROUP_PLURAL: Record<PosGroup, string> = {
  GK: "goalkeepers", DF: "defenders", MF: "midfielders", FW: "forwards",
  CB: "centre-backs", FB: "full-backs and wing-backs", CM: "central midfielders", AM: "attacking midfielders",
  ST: "strikers", W: "wingers",
};
export const GROUP_ONE: Record<PosGroup, string> = {
  GK: "goalkeeper", DF: "defender", MF: "midfielder", FW: "forward",
  CB: "centre-back", FB: "full-back or wing-back", CM: "central midfielder", AM: "attacking midfielder",
  ST: "striker", W: "winger",
};
/** Short role names for tight spots (table headers, phones), with the full name on hover (spec F1, round 2). */
export const GROUP_CODE: Record<PosGroup, string> = {
  GK: "GK", CB: "CB", FB: "FB", CM: "CM", AM: "AM", ST: "ST", W: "W", DF: "DF", MF: "MF", FW: "FW",
};
/** A stat's place among the role's rated players: "4 of 77" (spec B4, round 3). */
export const place = (rank: number | null | undefined, n: number | null | undefined) =>
  rank == null || !n ? "–" : `${rank} of ${n}`;
/** The role shown first: the one he rates best in (spec A8, round 1), else his main role. */
export const headlineOf = (p: RatedPlayer): PosGroup => p.headline ?? p.main;
/** Old links name FBref positions ("#ratings/MF") or the earlier roles (AW, ST): the role they mostly became. */
export const toGroup = (data: PlayerRatings, g: string | undefined): PosGroup | undefined => {
  const list = groupList(data);
  if (list.includes(g as PosGroup)) return g as PosGroup;
  // AM: its own role again since 16 Dec 2026 (folded into wingers 14-16 Dec); the fallback is for data built before.
  const old: Record<string, PosGroup> = { DF: "CB", MF: "CM", AW: "W", FW: "W", AM: "W" };
  return g && data.roles && old[g] ? old[g] : undefined;
};
/** A provisional or this-season entry, read as a rated player so the role list, jobs and stats work the same way. */
export function asRated(x: { id: string; player: string; minutes: number | null; main: PosGroup; alt?: PosGroup | null; headline?: PosGroup;
  role_share?: RatedPlayer["role_share"];
  clubs?: string[]; seasons?: RatedPlayer["seasons"]; per90: RatedPlayer["per90"]; groups: RatedPlayer["groups"]; ci: PlayerCI }): RatedPlayer {
  return { id: x.id, player: x.player, clubs: x.clubs ?? [], seasons: x.seasons ?? [], minutes: x.minutes, main: x.main, alt: x.alt ?? null,
    headline: x.headline ?? x.main, role_share: x.role_share ?? null, opp_elo: 0, per90: x.per90, groups: x.groups, big: null, ci: x.ci, extra: null };
}

/** Role ratings (Sportmonks): the rating is the weighted mean of the role's jobs, shown beside it. */
export const byJobs = (data: PlayerRatings, g: PosGroup) => data.weights[g]?.method === "components";
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a rate is measured per; every stat listed is a rate, not a per-90 count (possession lost is per 100 touches). */
const RATE_UNIT: Record<string, string> = {
  save_pct: "per shot on target", pass_pct: "of passes completed", duel_pct: "of duels", aerial_pct: "of aerial duels",
  back_pass_pct: "of passes", long_ball_pct: "of long balls", loss_per_touch: "per 100 touches", dribble_pct: "of dribbles",
  stop_pct: "of dribblers faced", shot_acc_pct: "of shots", conv_pct: "of shots", cross_pct: "of crosses", ft_pass_pct: "of passes",
};
/** Rates rather than per-90 counts. */
export const isRate = (key: string) => key in RATE_UNIT;
export const statUnit = (key: string) => RATE_UNIT[key] ?? "per 90";
/** A per-90 figure as shown: rates as a percentage, everything else to two decimals; a dash if missing. */
export function fmtStat(key: string, v: number | null | undefined) {
  if (v == null) return "–";
  return isRate(key) ? (key === "loss_per_touch" ? v.toFixed(1) : `${v.toFixed(1)}%`) : v.toFixed(2);
}
export const fmtPct = (v: number | null | undefined) => (v == null ? "–" : Math.round(v).toString());

/** Players whose main FBref position is the group: the population percentiles are measured against. */
export const population = (data: PlayerRatings, g: PosGroup) => data.players.filter((p) => p.main === g);
/** Below this many players a group's ratings move a lot with one player's figures: say so. */
export const SMALL_GROUP = 25;
/** Said wherever ratings in different roles appear together (the user's wording, 11 Dec 2026). */
export const SEPARATE_ROLES = "Each role's rating is worked out separately, against that role's own players: a rating in one role never affects his rating in another, and players listed in a second role are not part of the group the others are rated against.";

/** The groups a player can be viewed in: his main position, then his second role if FBref lists one. */
export const groupsOf = (p: RatedPlayer): PosGroup[] => [p.main, ...(p.alt ? [p.alt] : [])];

/** "compare/pedri/jude-bellingham": the two players' ids; the two roles follow only when either is not the player's main one. */
export const compareHref = (a: string, b: string, roles?: [string, string]) =>
  href(`compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}${roles ? `/${roles[0]}/${roles[1]}` : ""}`);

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
/**
 * A verdict as a card line says it, lower case and without the sample. "Too close to call" only when the two are
 * near each other too (under 15 percentile points apart); a wider gap whose 90% ranges still overlap says so.
 */
export function cardVerdict(v: Verdict, gap: number) {
  const t = v.text.replace(/ \(.*\)$/, "");
  const plain = t.charAt(0).toLowerCase() + t.slice(1);
  if (v.edge || !plain.startsWith("too close")) return plain;
  return gap >= 40 ? "far apart, but the 90% ranges still overlap" : gap >= 15 ? "apart, but the 90% ranges still overlap" : plain;
}
export const fmtRange = (key: string, r: Range | undefined) => (r == null ? "–" : `${fmtStat(key, r[0])}–${fmtStat(key, r[1])}`);

/** The card's source line: who the player stats are from, and a preview mark that cannot be missed. */
export const cardSource = (data: PlayerRatings) => ({
  kicker: data.preview ? "PREVIEW, not published · " : "",
  date: ` · Data: ${data.source}`,
});

/** "Overall rating not available: no passing data in our sources", for positions without one. */
export const noOverall = (data: PlayerRatings, g: PosGroup) =>
  data.no_overall?.[g] ? `Overall rating not available: ${data.no_overall[g]}` : null;

/** "Shooting (non-penalty goals, shots)": a separate score with the stats it uses. */
export const scoreLabel = (data: PlayerRatings, g: PosGroup, s: string) => {
  const d = data.scores?.[g]?.[s];
  if (!d) return s;
  const all = d.stats.length === data.features[g].length && d.stats.every((k) => data.features[g].includes(k));
  return all ? `${d.label} (all ${d.stats.length} rated stats, equally weighted)`
    : `${d.label} (${d.stats.map((k) => data.stats[k]?.label.toLowerCase() ?? k).join(", ")})`;
};
/** Scores shown beside an overall rating (Sportmonks midfielders: the all-round score), not in place of one. */
export const sideScores = (data: PlayerRatings, g: PosGroup) => (data.no_overall?.[g] ? [] : Object.keys(data.scores?.[g] ?? {}));
/** "Defending (counts double)": a job's name with its weight in the role rating. */
export const jobLabel = (data: PlayerRatings, g: PosGroup, s: string) => {
  const d = data.scores?.[g]?.[s], w = data.weights[g]?.components;
  if (!d) return s;
  const n = w ? Object.values(w) : [];
  // A flexible pair (attacking midfielders' creating and scoring): the player's stronger one counts double.
  if (data.weights[g]?.flex?.includes(s)) return `${d.label} (double if his stronger)`;
  return `${d.label}${w && n.length && w[s] > Math.min(...n) + 1e-9 ? " (counts double)" : ""}`;
};

/** How each figure reads in a headline: [a big clear edge, a smaller clear edge]. */
const PHRASE: Record<string, [string, string]> = {
  np_goals: ["scores far more", "edges goals"], assists: ["assists far more", "edges assists"],
  shots: ["shoots far more", "edges shots"], shots_on_target: ["gets far more shots on target", "edges shots on target"],
  fouled: ["is fouled far more", "edges fouls drawn"], crosses: ["crosses far more", "edges crosses"],
  tackles_won: ["wins far more tackles", "edges tackles"], interceptions: ["makes far more interceptions", "edges interceptions"],
  fouls: ["commits far fewer fouls", "commits fewer fouls"], save_pct: ["saves a far higher share", "edges save %"],
  goals_against: ["concedes far fewer", "edges goals against"], clean_sheets: ["keeps far more clean sheets", "edges clean sheets"],
  attack: ["is far ahead on shooting", "edges shooting"], defence: ["is far ahead on defensive work", "edges defensive work"],
  rating: ["rates far higher on the statistical rating", "edges the statistical rating"],
  key_passes: ["creates far more chances", "creates more chances"], passes: ["passes far more", "edges passes"],
  pass_pct: ["passes far more accurately", "edges pass accuracy"],
  final_third_passes: ["passes far more in the final third", "edges final-third passes"],
  dribbles: ["completes far more dribbles", "edges dribbles"], duels_won: ["wins far more duels", "edges duels"],
  aerials_won: ["wins far more in the air", "edges aerial duels"], clearances: ["makes far more clearances", "edges clearances"],
  recoveries: ["recovers the ball far more", "edges ball recoveries"],
  touches: ["is on the ball far more", "edges touches"], long_balls_won: ["lands far more long balls", "edges long balls"],
  blocks: ["blocks far more", "edges blocks"], accurate_crosses: ["lands far more crosses", "edges accurate crosses"],
  dispossessed: ["loses the ball far less", "loses the ball less"], duels_lost: ["loses far fewer duels", "loses fewer duels"],
  duel_pct: ["wins a far higher share of duels", "edges duels won %"],
  aerial_pct: ["wins a far higher share in the air", "edges aerial duels won %"],
  dribbled_past: ["is dribbled past far less", "is dribbled past less"],
  // A role rating's jobs (Sportmonks).
  scoring: ["is far ahead on scoring", "edges scoring"], creating: ["creates far more", "edges creating"],
  passing: ["is far ahead on passing", "edges passing"], carrying: ["carries the ball far better", "edges carrying"],
  defending: ["is far ahead on defending", "edges defending"], duels: ["wins far more of his duels", "edges duels"],
  box: ["is far ahead in the box", "edges box defending"], link: ["is far ahead on link play", "edges link play"],
  target: ["is far ahead as a target man", "edges target play"],
  shot_stopping: ["is far ahead on shot stopping", "edges shot stopping"],
  distribution: ["distributes far better", "edges distribution"],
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
  if (!next) return `${name(first)} ${say(first)}`;
  // "edges passes and final-third passes", not "edges passes and edges final-third passes"
  const [s1, s2] = [say(first), say(next)];
  return s1.startsWith("edges ") && s2.startsWith("edges ") ? `${name(first)} ${s1} and ${s2.slice(6)}` : `${name(first)} ${s1} and ${s2}`;
}

/** A rating or score as a plain number out of 100: "93" (the user's call, 11 Dec 2026: a rating, not "93rd"). */
export const pctOrd = (v: number) => String(Math.round(v));
/** One end of a 90% range, as a number out of 100. */
export const rangeEnd = (v: number) => String(Math.round(v));
/** "likely between 81 and 96": a rating's 90% range. */
export const likely = (r: NonNullable<Range>) => `likely between ${rangeEnd(r[0])} and ${rangeEnd(r[1])}`;
/** What "likely" means, for the tooltip beside it. */
export const likelyTip = (_matches: number | null | undefined, source: string) =>
  `The 90% range: the player's ${source} figures resampled match by match 2,000 times; 90% of the results fall in it. See Methods.`;

/** Composite scores and the stats shown beside them as percentiles, for one player in one group. */
export interface ScoreItem { key: string; name: string; stats: string | null; value: number | null; range: Range | null | undefined }
/**
 * What a player is summed up by in a group. Where there is no overall rating (FBref midfielders): Shooting,
 * assists per 90 as a stat of its own, and Defensive work. Elsewhere the statistical rating, named with its stats.
 */
export function scoreItems(data: PlayerRatings, p: RatedPlayer, g: PosGroup): ScoreItem[] {
  const r = p.groups[g];
  const statsOf = (ks: string[]) => ks.map((k) => data.stats[k]?.label.toLowerCase() ?? k).join(", ");
  if (noOverall(data, g)) {
    const subs = Object.entries(data.scores?.[g] ?? {}).map(([s, d]): ScoreItem => ({
      key: s, name: d.label, stats: statsOf(d.stats), value: r?.scores?.[s] ?? null, range: p.ci?.scores?.[g]?.[s],
    }));
    const assists: ScoreItem[] = data.features[g].includes("assists")
      ? [{ key: "assists", name: "Assists per 90", stats: null, value: r?.pct.assists ?? null, range: p.ci?.pct[g]?.assists }] : [];
    // Shooting, then assists, then the defensive score.
    return [...subs.slice(0, 1), ...assists, ...subs.slice(1)];
  }
  return [{ key: "rating", name: byJobs(data, g) ? "Rating" : "Statistical rating", stats: byJobs(data, g) ? null : statsOf(data.features[g]),
    value: r?.rating ?? null, range: p.ci?.rating[g] }];
}
/** The note under a midfielder's scores where passing is missing from the data. */
export const CREATIVE_NOTE = "Creative play (passing, chances created) isn't measured in our current data, so these scores undersell playmakers.";
/** "Defensive work: too close to call (ranges overlap)", the same overlap rule as the stat rows. */
export function scoreVerdict(name: string, a: { name: string; range: Range | undefined }, b: { name: string; range: Range | undefined }) {
  const v = verdict(a, b, false, "");
  const text = v.edge ? `clear edge to ${v.edge === "a" ? a.name : b.name} (ranges don't overlap)`
    : v.text.startsWith("No range") ? v.text.replace(/ \(\)$/, "").replace(/^No/, "no") : "too close to call (ranges overlap)";
  return { text: `${name}: ${text}`, edge: v.edge, v };
}
