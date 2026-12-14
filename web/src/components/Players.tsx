import { useMemo, useState } from "react";
import type { AppData, PlayerAdvanced, Position, Season } from "../types";
import { clubName, fmtDate, num, playerHref } from "../data";
import { DataCredit } from "./DataCredit";
import { HeroNum, Info, Kit, PageHead } from "./ui";

/** Spec round 4, C1-C6: one stat picker (UEFA's goals and assists first, then FBref's stats), This season first,
 *  top 20 with "Show 50", per 90 at 270+ minutes (UEFA's goals and assists over UEFA's minutes), tied players share a place ("=3"), fewer matches first. */
type View = Season | "all";
type AdvKey = "shots" | "shots_on_target" | "tackles_won" | "interceptions" | "crosses" | "fouled" | "fouls" | "offsides"
  | "yellow" | "red" | "saves" | "clean_sheets" | "save_pct" | "minutes";
type Stat = "goals" | "assists" | "ga" | AdvKey;

const SEASONS: Season[] = ["2024/25", "2025/26", "2026/27"];
const VIEWS: [View, string][] = [["2026/27", "This season"], ["2025/26", "2025/26"], ["2024/25", "2024/25"], ["all", "All seasons"]];
const UEFA_STATS: Record<"goals" | "assists" | "ga", string> = { goals: "Goals", assists: "Assists", ga: "Goals + assists" };
const ADV: Record<AdvKey, string> = {
  shots: "Shots", shots_on_target: "Shots on target", tackles_won: "Tackles won", interceptions: "Interceptions",
  crosses: "Crosses", fouled: "Fouls won", fouls: "Fouls committed", offsides: "Offsides", yellow: "Yellow cards",
  red: "Red cards", saves: "Saves", clean_sheets: "Clean sheets", save_pct: "Save %", minutes: "Minutes",
};
/** Neither has a per-90 form: minutes are the base, save % is already a rate. */
const NO_RATE: Stat[] = ["minutes", "save_pct"];
const PER90_MIN = 270;
const SAVE_PCT_MIN = 450;   // save % stays at 450: a rate over few shots swings too far

type PosKey = "All" | "FW" | "MF" | "DF" | "GK";
const POSITIONS: [PosKey, string][] = [["All", "All"], ["FW", "Forwards"], ["MF", "Midfielders"], ["DF", "Defenders"], ["GK", "Keepers"]];
const UEFA_POS: Record<Position, PosKey> = { Forward: "FW", Midfielder: "MF", Defender: "DF", Goalkeeper: "GK" };

/** One player's season(s) summed (FBref; the season in progress from UEFA's feed): counts add up, save % is worked
 *  out again from saves and shots faced. */
interface Line {
  id: string; player: string; club: string; position: string | null; minutes: number; games: number;
  vals: Partial<Record<Stat, number | null>>;
}
const isUefa = (s: Stat): s is "goals" | "assists" | "ga" => s in UEFA_STATS;

/** Not in UEFA's feed (tackles won: UEFA's count is another definition), so left out of any view with a UEFA season. */
const UEFA_LACKS: AdvKey[] = ["tackles_won", "interceptions"];
/** Shots on target faced: FBref's figure, else (UEFA) saves plus goals conceded, as FBref's save % works it out. */
const faced = (r: PlayerAdvanced) => r.shots_on_target_against ?? (r.saves != null && r.goals_against != null ? r.saves + r.goals_against : null);

function fbrefLines(adv: PlayerAdvanced[], seasons: Season[]): Line[] {
  const by = new Map<string, { rows: PlayerAdvanced[] }>();
  for (const p of adv) if (seasons.includes(p.season)) (by.get(p.id) ?? by.set(p.id, { rows: [] }).get(p.id)!).rows.push(p);
  const lacks = adv.some((p) => seasons.includes(p.season) && p.source === "UEFA") ? UEFA_LACKS : [];
  return [...by.entries()].map(([id, { rows }]) => {
    const latest = rows.slice().sort((a, b) => b.season.localeCompare(a.season))[0];
    const sum = (k: keyof PlayerAdvanced) => {
      const vs = rows.map((r) => r[k]).filter((v): v is number => typeof v === "number");
      return vs.length ? vs.reduce((x, y) => x + y, 0) : null;
    };
    const vals: Line["vals"] = {};
    for (const k of Object.keys(ADV) as AdvKey[]) if (k !== "save_pct") vals[k] = lacks.includes(k) ? null : sum(k);
    vals.goals = sum("goals"); vals.assists = sum("assists");
    vals.ga = vals.goals == null && vals.assists == null ? null : (vals.goals ?? 0) + (vals.assists ?? 0);
    const sv = sum("saves"), fs = rows.map(faced).filter((v): v is number => v != null), sot = fs.length ? fs.reduce((x, y) => x + y, 0) : null;
    vals.save_pct = rows.length === 1 ? latest.save_pct : sv != null && sot ? (100 * sv) / sot : null;
    return { id, player: latest.player, club: clubName(latest.team), position: latest.position, minutes: sum("minutes") ?? 0, games: sum("games") ?? 0, vals };
  });
}

interface Row { id: string; player: string; club: string; value: number; tie: number; place: string; title?: string }

/** Ranked with ties sharing a place ("=3"); among equals, fewer matches first (they got there quicker). */
function rank(list: Omit<Row, "place">[]): Row[] {
  const sorted = list.slice().sort((a, b) => b.value - a.value || a.tie - b.tie || a.player.localeCompare(b.player));
  const count = new Map<number, number>();
  for (const r of sorted) count.set(r.value, (count.get(r.value) ?? 0) + 1);
  const first = new Map<number, number>();
  sorted.forEach((r, i) => { if (!first.has(r.value)) first.set(r.value, i + 1); });
  return sorted.map((r) => ({ ...r, place: `${count.get(r.value)! > 1 ? "=" : ""}${first.get(r.value)}` }));
}

export function Players({ players }: { players: AppData["players"] }) {
  const [view, setView] = useState<View>("2026/27");
  const [stat, setStat] = useState<Stat>("goals");
  const [per90, setPer90] = useState(false);
  const [pos, setPos] = useState<PosKey>("All");
  const [many, setMany] = useState(false);
  const adv = players.advanced ?? [];
  const lines = useMemo(() => fbrefLines(adv, view === "all" ? SEASONS : [view]), [adv, view]);
  // Only the FBref stats with a figure in the chosen season(s).
  const advKeys = useMemo(() => (Object.keys(ADV) as AdvKey[]).filter((k) => lines.some((l) => l.vals[k] != null)), [lines]);
  const k: Stat = isUefa(stat) || advKeys.includes(stat) ? stat : "goals";
  const rate = per90 && !NO_RATE.includes(k);
  // Goals and assists come from UEFA, per 90 too (UEFA's minutes, so count and minutes cover the same matches);
  // FBref's lag a matchday behind for some clubs this season.
  const fromFbref = !isUefa(k);

  const sc = players.coverage.scoring;
  const throughText = sc.date ? `Matchday ${sc.matchday} (${fmtDate(sc.date)})` : "the latest matchday";
  const md = [...new Set(Object.values(players.coverage.stats).map((c) => c.matchday))].sort((x, y) => x - y);
  const live = players.coverage.season, liveSrc = players.coverage.stats_source;
  const has = (v: View) => v === live || v === "all";
  const fbrefThrough = has(view) && md.length
    ? `${liveSrc === "UEFA" ? "UEFA's" : `${liveSrc}'s`} ${live} figures run to Matchday ${md.join(" or ")}${md.length > 1 ? ", depending on the club" : ""}.` : "";
  // The source of the figures on show: the season in progress may come from UEFA's feed, earlier ones from FBref.
  const src: "FBref" | "Sportmonks" | "UEFA" = view === live ? liveSrc : "FBref";
  const both = view === "all" && liveSrc !== "FBref";
  const SRC_TEXT = { FBref: "FBref, via the soccerdata package", Sportmonks: "Sportmonks' match statistics", UEFA: "UEFA's official match statistics" };

  let rows: Row[];
  if (fromFbref) {
    const val = (l: Line) => {
      const v = l.vals[k];
      if (v == null) return null;
      return rate ? Math.round((100 * v) / (l.minutes / 90)) / 100 : k === "save_pct" ? Math.round(v * 10) / 10 : v;
    };
    rows = rank(lines
      .filter((l) => l.vals[k] != null && (pos === "All" || (l.position ?? "").startsWith(pos))
        && (!rate || l.minutes >= PER90_MIN) && (k !== "save_pct" || l.minutes >= SAVE_PCT_MIN))
      .map((l) => ({ id: l.id, player: l.player, club: l.club, value: val(l)!, tie: rate ? l.minutes : l.games, title: `${num(l.minutes)} minutes` })));
  } else {
    const val = (g: number | null, a: number | null) => (k === "ga" ? (g ?? 0) + (a ?? 0) : k === "goals" ? g ?? 0 : a ?? 0);
    const list = view === "all"
      ? players.all.map((p) => ({ id: p.id, player: p.player, club: p.club, position: p.position, matches: p.matches, minutes: p.minutes, value: val(p.goals, p.assists),
          title: Object.entries(p.by_season).map(([s, v]) => `${s}: ${v?.g ?? "–"} g, ${v?.a ?? "–"} a`).join(" · ") }))
      : (players[view] as { id: string; player: string; club: string; position: Position; goals: number | null; assists: number | null; matches?: number; apps?: number; minutes: number }[])
          .map((p) => ({ id: p.id, player: p.player, club: p.club, position: p.position, matches: p.matches ?? p.apps ?? 0, minutes: p.minutes, value: val(p.goals, p.assists),
            title: `${p.matches ?? p.apps ?? 0} matches` }));
    rows = rank(list.filter((p) => p.value > 0 && (pos === "All" || (p.position && UEFA_POS[p.position] === pos)) && (!rate || p.minutes >= PER90_MIN))
      .map((p) => rate
        ? { id: p.id, player: p.player, club: p.club, value: Math.round((100 * p.value) / (p.minutes / 90)) / 100, tie: p.minutes, title: `${num(p.minutes)} minutes` }
        : { id: p.id, player: p.player, club: p.club, value: p.value, tie: p.matches, title: p.title }));
  }
  const shown = rows.slice(0, many ? 50 : 20);

  const label = isUefa(k) ? UEFA_STATS[k] : ADV[k];
  const fmt = (v: number) => (rate ? v.toFixed(2) : k === "save_pct" ? `${v.toFixed(1)}%` : num(v));
  const seasonText = view === "all" ? "all seasons" : view === "2026/27" ? "2026/27 so far" : view;
  const title = `${label}${rate ? " per 90" : ""}, ${seasonText}`;
  const lead = shown[0];
  const lede = !lead ? "No players in this group."
    : rate ? `${lead.player} leads, over ${lead.title}.`
    : isUefa(k) && view !== "all" ? `${lead.player} leads, in ${lead.tie} matches.` : `${lead.player} leads.`;
  const note = fromFbref
    ? `${both ? `${SRC_TEXT.FBref} for earlier seasons; ${SRC_TEXT[liveSrc]} for ${live}` : SRC_TEXT[src]}.${liveSrc === "UEFA" && has(view) ? " UEFA's feed has no interceptions, and counts tackles won another way, so neither is listed." : ""}${rate ? ` Per 90 needs ${PER90_MIN}+ minutes.` : ""}${k === "save_pct" ? ` Save % needs ${SAVE_PCT_MIN}+ minutes.` : ""} ${fbrefThrough}`.trim()
    : `UEFA's official figures, every player with a goal or an assist${view === "2026/27" || view === "all" ? `, through ${throughText}` : ""}.${rate ? ` Per 90 uses UEFA's official minutes and needs ${PER90_MIN}+ of them.` : ""} Positions are UEFA's${view === "all" ? ", from his latest season" : ""}. Tied players share a place, ${rate ? "fewer minutes" : "fewer matches"} first.`;
  const max = Math.max(...shown.map((r) => r.value), rate ? 0.01 : 1);

  const pickView = (v: View) => { setView(v); setMany(false); };

  return (
    <section>
      <PageHead num={lead && <HeroNum value={fmt(lead.value)} label={lead.player} />}>
        <h1>{title}</h1>
        <p className="lede head-row">{lede}<Info label="About these figures">{note}</Info></p>
      </PageHead>
      {fromFbref && <DataCredit source={src} also={both ? liveSrc : null} />}
      <div className="controls">
        {VIEWS.map(([v, l]) => <button key={v} className="chip" aria-pressed={v === view} onClick={() => pickView(v)}>{l}</button>)}
      </div>
      <div className="controls">
        <select value={k} onChange={(e) => { setStat(e.target.value as Stat); setMany(false); }} aria-label="Stat">
          {(Object.keys(UEFA_STATS) as Stat[]).map((s) => <option key={s} value={s}>{UEFA_STATS[s as keyof typeof UEFA_STATS]}</option>)}
          {advKeys.length > 0 && <optgroup label="More stats (FBref)">
            {advKeys.map((s) => <option key={s} value={s}>{ADV[s]}</option>)}
          </optgroup>}
        </select>
        {(k === "assists" || k === "ga") && !rate && <Info label="About assists">UEFA's official count; other sites may differ by one or two.</Info>}
        <button className="chip" aria-pressed={rate} disabled={NO_RATE.includes(k)} onClick={() => setPer90(!per90)}>Per 90</button>
        <span className="sep" />
        {POSITIONS.map(([v, l]) => <button key={v} className="chip" aria-pressed={v === pos} onClick={() => setPos(v)}>{l}</button>)}
      </div>
      <div className="swap" key={`${view}|${pos}|${k}|${rate}`}>
        <div className="bars" role="list">
          <div className="bars-axis" aria-hidden="true"><span>Player, club</span><span>0</span><span>{label}</span></div>
          {shown.map((r) => (
            <div className={`br ${r.value === lead?.value ? "lead" : ""}`} key={r.club + r.id} title={r.title} role="listitem">
              <div className="lab"><span className="pl-place">{r.place}</span><a href={playerHref(r.id)}>{r.player}</a> <small><Kit team={r.club} />{r.club}</small></div>
              <div className="tr"><i style={{ width: `${((100 * r.value) / max).toFixed(1)}%` }} /></div>
              <div className="v">{fmt(r.value)}</div>
            </div>
          ))}
        </div>
      </div>
      {rows.length > 20 && (
        <button className="chip more" onClick={() => setMany(!many)}>{many ? "Show 20" : "Show 50"}</button>
      )}
      <p className="note">{fromFbref ? `${src}.${rate ? ` Per 90 needs ${PER90_MIN}+ minutes.` : ""}` : `UEFA, official${view === "2026/27" || view === "all" ? `, through ${throughText}` : ""}.${rate ? ` Per 90 needs ${PER90_MIN}+ minutes.` : ""}`}</p>
    </section>
  );
}
