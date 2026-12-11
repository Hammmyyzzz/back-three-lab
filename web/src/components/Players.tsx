import { useMemo, useState } from "react";
import type { AppData, PlayerAdvanced, Player2425, Position, Season } from "../types";
import { fmtDate } from "../data";
import { Bars, type BarItem } from "./Bars";
import { DataCredit } from "./DataCredit";
import { HeroNum, Info, PageHead } from "./ui";

type View = "adv" | "all" | Season;
type AdvKey = keyof Omit<PlayerAdvanced, "season" | "team" | "player" | "position">;

const POSITIONS: [Position | "All", string][] = [["All", "All"], ["Forward", "Forwards"], ["Midfielder", "Midfielders"], ["Defender", "Defenders"]];
const ADV_POSITIONS: [string, string][] = [["All", "All"], ["FW", "Forwards"], ["MF", "Midfielders"], ["DF", "Defenders"], ["GK", "Keepers"]];
const ADV: Partial<Record<AdvKey, string>> = {
  goals: "Goals", assists: "Assists", shots: "Shots", shots_on_target: "Shots on target", tackles_won: "Tackles won",
  interceptions: "Interceptions", yellow: "Yellow cards", red: "Red cards", fouls: "Fouls committed",
  saves: "Saves", clean_sheets: "Clean sheets", save_pct: "Save %", minutes: "Minutes",
};
const PM_2425: Record<string, [string, (p: Player2425) => number]> = {
  ga: ["Goals + assists", (p) => p.goals + p.assists],
  goals: ["Goals", (p) => p.goals],
  assists: ["Assists", (p) => p.assists],
  npg: ["Non-penalty goals", (p) => p.goals - p.penalties],
  gpa: ["Goals per appearance", (p) => +(p.goals / p.apps).toFixed(2)],
  gapa: ["G+A per appearance", (p) => +((p.goals + p.assists) / p.apps).toFixed(2)],
};
const SIMPLE = { goals: "Goals", assists: "Assists", ga: "Goals + assists" } as const;
type Simple = keyof typeof SIMPLE;
const plural = (pos: string) => (pos === "All" ? "" : ` · ${pos}s`);

function Chips<T extends string>({ items, value, onPick }: { items: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <>{items.map(([v, l]) => <button key={v} className="chip" aria-pressed={v === value} onClick={() => onPick(v)}>{l}</button>)}</>;
}

export function Players({ players }: { players: AppData["players"] }) {
  const [view, setView] = useState<View>("all");
  const [pos, setPos] = useState("All");
  const [metric, setMetric] = useState("goals");
  const [per90, setPer90] = useState(false);
  const [advSeason, setAdvSeason] = useState<Season>("2026/27");
  const adv = players.advanced;

  // Only offer advanced stats that have at least one value in the chosen season.
  const advKeys = useMemo(
    () => (Object.keys(ADV) as AdvKey[]).filter((k) => adv?.some((p) => p.season === advSeason && p[k] != null)),
    [adv, advSeason],
  );

  const pickView = (v: View) => {
    setView(v); setPos("All");
    setMetric(v === "2024/25" ? "ga" : v === "adv" ? "tackles_won" : "goals");
  };

  let title = "", lede = "", note = "", items: BarItem[] = [];
  if (view === "adv" && adv) {
    const k = (advKeys.includes(metric as AdvKey) ? metric : advKeys[0]) as AdvKey;
    const rate = per90 && k !== "save_pct" && k !== "minutes";
    const val = (p: PlayerAdvanced) => (rate ? +(((p[k] as number) || 0) / (p.minutes / 90)).toFixed(2) : ((p[k] as number) ?? 0));
    const list = adv
      .filter((p) => p.season === advSeason && p[k] != null && (pos === "All" || (p.position ?? "").startsWith(pos))
        && (!rate || p.minutes >= 270) && (k !== "save_pct" || p.minutes >= 450))
      .sort((a, b) => val(b) - val(a)).slice(0, 20);
    title = `${ADV[k]}${rate ? " per 90" : ""}, ${advSeason}`;
    lede = list.length ? `${list[0].player} leads.` : "No players in this group.";
    items = list.map((p) => ({ key: p.team + p.id, id: p.id, player: p.player, club: p.team, value: val(p) }));
    {
      const md = [...new Set(Object.values(players.coverage.stats).map((c) => c.matchday))].sort((x, y) => x - y);
      const src = players.coverage.stats_source;
      note = `Advanced stats from ${src === "FBref" ? "FBref via the soccerdata package" : "Sportmonks' match statistics"}. Per-90 figures need at least 270 minutes; save % needs 450.${advSeason === players.coverage.season && md.length ? ` ${src}’s ${advSeason} totals run through Matchday ${md.join(" or ")}, depending on the club.` : ""}`;
    }
  } else if (view === "2024/25") {
    const [lab, f] = PM_2425[metric] ?? PM_2425.ga;
    let list = players["2024/25"].filter((p) => pos === "All" || p.position === pos);
    if (metric.endsWith("pa")) list = list.filter((p) => p.apps >= 6);
    list = list.sort((a, b) => f(b) - f(a) || b.goals - a.goals).slice(0, 20);
    title = `${lab}, 2024/25${plural(pos)}`;
    lede = list.length ? `${list[0].player} leads.` : "No players in this group.";
    items = list.map((p) => ({ key: p.id, id: p.id, player: p.player, club: p.club, value: f(p) }));
    note = "Covers the 50 players with three or more goals. Per-appearance stats need at least six appearances.";
  } else if (view === "2025/26") {
    const k = metric === "assists" ? "assists" : "goals";
    const list = players["2025/26"].filter((p) => p[k] != null && (pos === "All" || p.position === pos))
      .sort((a, b) => (b[k] ?? 0) - (a[k] ?? 0) || a.matches - b.matches).slice(0, 20);
    title = `${SIMPLE[k]}, 2025/26${plural(pos)}`;
    lede = list.length ? `${list[0].player} leads, in ${list[0].matches} matches.` : "No players in this group.";
    items = list.map((p) => ({ key: p.id, id: p.id, player: p.player, club: p.club, value: p[k] ?? 0 }));
    note = "From ESPN’s season leaderboards (the top 50 scorers and top 50 assisters; players level at the bottom of each list are only partly listed); the top seven scorers match UEFA’s official list.";
  } else if (view === "2026/27") {
    const k: Simple = metric in SIMPLE ? (metric as Simple) : "goals";
    const val = (p: { goals: number | null; assists: number | null }) => (k === "ga" ? (p.goals ?? 0) + (p.assists ?? 0) : p[k] ?? 0);
    const list = players["2026/27"].filter((p) => k === "ga" || p[k] != null)
      .sort((a, b) => val(b) - val(a) || a.matches - b.matches).slice(0, 20);
    title = `${SIMPLE[k]}, 2026/27 so far`;
    lede = list.length ? `${list[0].player} leads, in ${list[0].matches} matches.` : "No players yet.";
    items = list.map((p) => ({ key: p.id, id: p.id, player: p.player, club: p.club, value: val(p) }));
    note = `ESPN’s 2026/27 leaderboards through Matchday ${players.coverage.leaderboards.matchday} (${fmtDate(players.coverage.leaderboards.date)}): the top 50 scorers and top assisters, with players level at the bottom of each list only partly listed.`;
  } else {
    const k: Simple = metric in SIMPLE ? (metric as Simple) : "goals";
    const val = (p: { goals: number; assists: number }) => (k === "ga" ? p.goals + p.assists : p[k]);
    const list = players.all.filter((p) => pos === "All" || p.position === pos)
      .sort((a, b) => val(b) - val(a) || b.goals - a.goals).slice(0, 20);
    title = `${SIMPLE[k]}, new format${plural(pos)}`;
    lede = list.length ? `All three seasons. ${list[0].player} leads.` : "No players in this group.";
    items = list.map((p) => ({
      key: p.id, id: p.id, player: p.player, club: p.club, value: val(p),
      title: Object.entries(p.by_season).map(([s, v]) => `${s}: ${v?.g ?? "–"} g, ${v?.a ?? "–"} a`).join(" · "),
    }));
    note = `Sums each season’s published leaderboards: 2024/25 (the top 50 scorers), 2025/26 (the top 50 scorers and assisters) and 2026/27 through Matchday ${players.coverage.leaderboards.matchday}. A season where a player fell below the cut adds nothing, so totals are “at least”. Positions come from the 2024/25 and 2025/26 lists.`;
  }

  const views: [View, string][] = [
    ...(adv ? [["adv", "Advanced stats"] as [View, string]] : []),
    ["all", "All seasons"], ["2026/27", "2026/27"], ["2025/26", "2025/26"], ["2024/25", "2024/25"],
  ];
  const simpleChips = (keys: Simple[]) => <Chips items={keys.map((k) => [k, SIMPLE[k]] as [string, string])} value={metric} onPick={setMetric} />;

  return (
    <section>
      <PageHead num={items[0] && <HeroNum value={items[0].value.toLocaleString("en-GB")} label={items[0].player} />}>
      <h1>{title}</h1>
      <p className="lede head-row">{lede}<Info label="About these figures">{note}</Info></p>
      </PageHead>
      {view === "adv" && adv && <DataCredit source={players.coverage.stats_source} />}
      <div className="controls">
        <Chips items={views} value={view} onPick={pickView} />
        {view !== "2026/27" && <span className="sep" />}
        {view === "adv" ? (
          <>
            <Chips items={ADV_POSITIONS} value={pos} onPick={setPos} />
            <select value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Stat">
              {advKeys.map((k) => <option key={k} value={k}>{ADV[k]}</option>)}
            </select>
            <button className="chip" aria-pressed={per90} onClick={() => setPer90(!per90)}>Per 90</button>
            <select value={advSeason} onChange={(e) => setAdvSeason(e.target.value as Season)} aria-label="Season">
              {(["2026/27", "2025/26", "2024/25"] as Season[]).map((s) => <option key={s}>{s}</option>)}
            </select>
          </>
        ) : view !== "2026/27" && <Chips items={POSITIONS} value={pos as Position | "All"} onPick={setPos} />}
        {view === "2024/25" && (
          <select value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Stat">
            {Object.entries(PM_2425).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        {view === "2025/26" && <><span className="sep" />{simpleChips(["goals", "assists"])}</>}
        {view === "2026/27" && <><span className="sep" />{simpleChips(["goals", "assists", "ga"])}</>}
        {view === "all" && <><span className="sep" />{simpleChips(["goals", "assists", "ga"])}</>}
      </div>
      <div className="swap" key={`${view}|${pos}|${metric}|${per90}|${advSeason}`}><Bars items={items} metric={title.split(",")[0]} /></div>
      <p className="note">{view === "adv" ? `${players.coverage.stats_source}. Per 90 needs 270+ minutes.`
        : view === "all" ? `Summed season leaderboards, 2026/27 to Matchday ${players.coverage.leaderboards.matchday}: totals are “at least”.`
        : view === "2026/27" ? `ESPN, to Matchday ${players.coverage.leaderboards.matchday} (${fmtDate(players.coverage.leaderboards.date)}).`
        : view === "2025/26" ? "ESPN season leaderboards." : "MyFootballFacts, the top 50 scorers."}</p>
    </section>
  );
}
