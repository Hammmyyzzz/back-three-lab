import { TeamStyle } from "./TeamStyle";
import { useMemo, useState } from "react";
import type { AppData, PlayerRatings, PosGroup, Stage, TeamSeason } from "../types";
import type { CoreData } from "../data";
import { NAT, clubName, fmtDate, num, numOr, ordinal, pct, playerHref, plural, stagePhrase } from "../data";
import { FixtureRow, ResultRow } from "./MatchRow";
import { Info, Kit, Rk } from "./ui";
import { GROUP_CODE, GROUP_ONE, cap, headlineOf } from "./ratingUtil";
import { EloChart, Figure } from "./charts";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";
import { href } from "../paths";

const ROUND: Record<Stage, number> = {
  "In progress": 0, "League phase": 1, "Knockout play-offs": 2, "Round of 16": 3,
  "Quarter-finals": 4, "Semi-finals": 5, "Final": 6, "Winners": 7,
};
const SEASON_COLUMNS: Column<TeamSeason>[] = [
  { key: "season", label: "Season", value: (t) => t.season, className: "pin" },
  { key: "played", label: "P", value: (t) => t.played, numeric: true },
  { key: "won", label: "W", value: (t) => t.won, numeric: true },
  { key: "drawn", label: "D", value: (t) => t.drawn, numeric: true },
  { key: "lost", label: "L", value: (t) => t.lost, numeric: true },
  { key: "gf", label: "GF", value: (t) => t.gf, numeric: true },
  { key: "ga", label: "GA", value: (t) => t.ga, numeric: true, ascending: true },
  { key: "league_pts", label: "League pts", value: (t) => t.league_pts, numeric: true },
  { key: "league_rank", label: "League pos.", value: (t) => t.league_rank, numeric: true, ascending: true },
  { key: "reached", label: "Reached", value: (t) => ROUND[t.reached] ?? 0, numeric: true, className: "txt" },
  { key: "performance_index", label: "Index", value: (t) => t.performance_index, numeric: true },
  { key: "sos", label: "SoS", value: (t) => t.sos, numeric: true },
];
/** One squad row (spec round 4, D5): FBref minutes, UEFA's official goals and assists, the headline role's rating. */
interface SquadRow {
  id: string; player: string; minutes: number | null; goals: number; assists: number;
  role: PosGroup | null; rating: number | null;
}
const SQUAD_COLUMNS: Column<SquadRow>[] = [
  { key: "player", label: "Player", value: (p) => p.player, className: "pin" },
  { key: "role", label: "Role", value: (p) => (p.role ? GROUP_ONE[p.role] : "~") },
  { key: "rating", label: "Rating", value: (p) => p.rating ?? -1, numeric: true },
  { key: "minutes", label: "Minutes", value: (p) => p.minutes ?? -1, numeric: true },
  { key: "goals", label: "Goals", value: (p) => p.goals, numeric: true },
  { key: "assists", label: "Assists", value: (p) => p.assists, numeric: true },
];

/** `players` arrives a moment after the rest of the data; until then the squad section waits. */
export function TeamPage({ data, players, team }: { data: CoreData; players?: AppData["players"]; team: string }) {
  const club = data.all_teams.find((t) => t.team === team);
  const seasons = useMemo(() => data.teams.filter((t) => t.team === team), [data.teams, team]);
  const seasonSort = useSort(seasons, SEASON_COLUMNS, "season");
  // The ratings come with the player stats (the full data); until then the Role and Rating columns stay blank.
  const ratings = (data as Partial<AppData>).player_ratings as PlayerRatings | undefined;
  const squad = useMemo((): SquadRow[] => {
    if (!players) return [];
    const uefa = new Map(players["2026/27"].map((p) => [p.id, p]));
    const rated = new Map((ratings?.players ?? []).map((p) => [p.id, p]));
    const row = (id: string, player: string, minutes: number | null): SquadRow => {
      const r = rated.get(id), u = uefa.get(id), g = r ? headlineOf(r) : null;
      return { id, player, minutes, goals: u?.goals ?? 0, assists: u?.assists ?? 0, role: g, rating: g ? r!.groups[g]?.rating ?? null : null };
    };
    const rows = (players.advanced ?? []).filter((p) => p.season === "2026/27" && clubName(p.team) === team).map((p) => row(p.id, p.player, p.minutes));
    // A scorer with no stats row yet (UEFA's feed and the results can be a few hours apart).
    const seen = new Set(rows.map((r) => r.id));
    for (const u of players["2026/27"]) if (u.club === team && !seen.has(u.id)) rows.push(row(u.id, u.player, null));
    return rows;
  }, [players, ratings, team]);
  const through = players?.coverage.stats[team];
  const squadSort = useSort(squad, SQUAD_COLUMNS, "minutes");
  const [allResults, setAllResults] = useState(false);

  if (!club) {
    return <section><h1>No club called “{team}”</h1><p className="lede"><a href={href("teams")}>Back to the team leaderboard</a></p></section>;
  }

  // Ranks among clubs with enough matches to compare fairly.
  const pool = data.all_teams.filter((t) => t.played >= 8);
  const rankOf = (key: "gf_pg" | "ga_pg" | "ppg", low = false) =>
    club.played >= 8 ? 1 + pool.filter((t) => (low ? t[key] < club[key] : t[key] > club[key])).length : null;
  const eloRank = 1 + data.all_teams.filter((t) => t.elo_now > club.elo_now).length;
  const live = data.simulation["2026/27|live"]?.teams.find((t) => t.team === team);
  const fixtures = data.upcoming.filter((u) => u.home === team || u.away === team);
  const results = data.matches.filter((m) => m.home === team || m.away === team).slice().reverse();
  const country = NAT[club.country] ?? club.country;
  const atk = rankOf("gf_pg"), def = rankOf("ga_pg", true);

  // The card: where the club stands as the headline, then Elo, record, goals per match (with the 90%
  // ranges from team_ranges) and the 2026/27 top-eight chance or best finish.
  const tr = data.team_ranges.teams[team];
  const card = (): CardSpec => ({
    kicker: `Scouting report · ${country}`,
    headline: live && live.rank_now != null
      ? `${team}: ${ordinal(live.rank_now)} in 2026/27, top eight in ${pct(live.p_top8)} of 10,000 simulations`
      : `${team}: ${ordinal(eloRank)} of ${data.all_teams.length} clubs by Elo in the new format`,
    stats: [
      { value: num(club.elo_now), label: `Elo now, ${ordinal(eloRank)} of ${data.all_teams.length} clubs` },
      { value: `${club.won}-${club.drawn}-${club.lost}`, label: `won, drawn, lost; ${club.ppg.toFixed(2)} points per match` },
      { value: [{ text: club.gf_pg.toFixed(2), tone: "a" }, { text: "–", tone: "mute" }, { text: club.ga_pg.toFixed(2), tone: "b" }],
        label: tr ? `goals for and against per match; 90% ranges ${tr.gf.range[0].toFixed(2)}–${tr.gf.range[1].toFixed(2)} and ${tr.ga.range[0].toFixed(2)}–${tr.ga.range[1].toFixed(2)}` : "goals for and against per match" },
      live ? { value: [{ text: pct(live.p_top8), tone: "a" }], label: `chance of a 2026/27 top-eight finish, projected ${live.mean_pts} points` }
        : { value: club.best, label: "best finish in the new format" },
    ],
    sample: `${plural(club.played, "match", "matches")} over ${plural(club.seasons, "season")}, ${data.teams.filter((t) => t.team === team).map((t) => t.season).sort()[0] ?? ""} on`,
    date: `data to ${fmtDate(data.generated)}`,
    file: team,
  });

  return (
    <>
      <div className="report-head">
        <div>
          <p className="crumb"><a href={href("teams")}>Teams</a> / {country}</p>
          <h1><Kit team={team} />{team}</h1>
        </div>
        <div className="headline-stat">
          <b>{num(club.elo_now)}</b>
          <span>Elo now · {ordinal(eloRank)} of {data.all_teams.length}
            <Info label="About Elo" end>Elo rating now, {ordinal(eloRank)} of the {data.all_teams.length} clubs that have played in the new format. Starts at 1500; wins against stronger sides and bigger margins move it more.</Info></span>
        </div>
      </div>

      <div className="summary">
        <p>
          {plural(club.seasons, "season")} in the new format.{" "}
          {club.titles > 0
            ? `Won the title ${club.titles === 1 ? "once" : `${club.titles} times`}.`
            : club.best === "In progress" ? "2026/27 is their first."
            : `Best run: ${stagePhrase(club.best)}.`}
          {atk && def && <> Attack {ordinal(atk)}, defence {ordinal(def)} of {pool.length}.
            <Info label="About the ranks">Goals per match ({club.gf_pg.toFixed(2)} scored, {club.ga_pg.toFixed(2)} conceded) ranked among the {pool.length} clubs with eight or more matches.</Info></>}
        </p>
        {live && live.rank_now != null && (
          <p className="head-row">
            <span>2026/27: <b>{ordinal(live.rank_now)}</b>, {plural(live.pts_now ?? 0, "pt")} from {live.played ?? 0} · play-off {pct(live.p_playoff)} · out {pct(live.p_out)}</span>
            <Info label="About the odds">Share of 10,000 simulations of the remaining fixtures: top eight {pct(live.p_top8)}, play-offs {pct(live.p_playoff)}, out {pct(live.p_out)}.</Info>
          </p>
        )}
      </div>
      {squad.length > 0 && players && (ratings?.source === "Sportmonks"
        ? <DataCredit source="Sportmonks" minutes={players.coverage.stats_source} />
        : <DataCredit source={players.coverage.stats_source} />)}
      <Share card={card} />

      <section>
        <div className="figs">
          <div className="fig"><b>{club.played}</b><span>Matches · {club.won}-{club.drawn}-{club.lost}, goals {club.gf}–{club.ga}</span></div>
          <div className="fig"><b>{club.ppg.toFixed(2)}</b><span>Points a game</span></div>
          <div className="fig"><b>{club.gf_pg.toFixed(2)}–{club.ga_pg.toFixed(2)}</b><span>Goals for–against a game</span></div>
          {live
            ? <div className="fig"><b className="accent">{pct(live.p_top8)}</b><span>Top-8 chance · proj. {live.mean_pts} pts</span></div>
            : <div className="fig"><b>{club.best}</b><span>Best finish</span></div>}
        </div>
      </section>

      <TeamStyle style={data.team_style} team={team} />

      {fixtures.length > 0 && (
        <section>
          <h2 className="section-rule head-row">Fixtures
            <Info label="About forecasts">Forecasts, not results: the model's most likely score (dashed), each club's chance of winning and the
              chance of a draw, and the goals it expects each side to score (from the goals model, not shot-based xG).</Info></h2>
          {fixtures.map((u) => <FixtureRow key={u.date + u.home} u={u} self={team} />)}
        </section>
      )}

      <section>
        <h2 className="section-rule">Results</h2>
        {(allResults ? results : results.slice(0, 10)).map((m) => <ResultRow key={m.date + m.home + m.away} m={m} self={team} />)}
        {results.length > 10 && (
          <button className="chip more" onClick={() => setAllResults(!allResults)}>
            {allResults ? "Show the latest 10" : `Show all ${results.length} results`}
          </button>
        )}
      </section>

      {squad.length > 0 && (
        <section>
          <h2 className="section-rule">Squad 2026/27</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={SQUAD_COLUMNS} {...squadSort} /></tr></thead>
              <tbody>
                {squadSort.sorted.map((p) => (
                  <tr key={p.id}>
                    <td className="team pin"><a href={playerHref(p.id)}>{p.player}</a></td>
                    <td>{p.role ? <><span className="tt-long">{cap(GROUP_ONE[p.role])}</span><abbr className="tt-short" title={cap(GROUP_ONE[p.role])}>{GROUP_CODE[p.role]}</abbr></> : ""}</td>
                    <td className="n">{p.rating == null ? "–" : <Rk v={p.rating}>{Math.round(p.rating)}</Rk>}</td>
                    <td className="n">{numOr(p.minutes)}</td><td className="n">{p.goals}</td><td className="n">{p.assists}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note head-row"><span>Minutes: {players!.coverage.stats_source}{through ? `, to Matchday ${through.matchday} (${fmtDate(through.date)})` : ""}. Goals and assists: UEFA's official figures.</span>
            <Info label="About the squad figures">Champions League only. Minutes are {players!.coverage.stats_source}'s
              {through ? `, through Matchday ${through.matchday} (${fmtDate(through.date)}); later matches are not in them yet` : ""}; a dash means no {players!.coverage.stats_source} row yet.
              {" "}Goals and assists are UEFA's official figures, through Matchday {players!.coverage.scoring.matchday}.
              {" "}Role and rating: the role he rates best in and his rating there, out of 100, over all new-format seasons
              ({num(ratings?.min_minutes ?? 900)}+ minutes); blank if he isn't rated. A dash in Rating means no figure.</Info></p>
        </section>
      )}

      <section>
        <h2 className="section-rule head-row">Season by season
          <Info label="About the columns">League pos. is the league-phase position (so far, for 2026/27). Index is the 0–100 performance index; SoS is the average end-of-season Elo of the league-phase opponents.</Info></h2>
        <Scroll>
          <table>
            <thead><tr><SortHeaders columns={SEASON_COLUMNS} {...seasonSort} /></tr></thead>
            <tbody>
              {seasonSort.sorted.map((s) => (
                <tr key={s.season}>
                  <td className="team pin">{s.season}</td>
                  <td className="n">{s.played}</td><td className="n">{s.won}</td><td className="n">{s.drawn}</td><td className="n">{s.lost}</td>
                  <td className="n">{s.gf}</td><td className="n">{s.ga}</td>
                  <td className="n">{s.league_pts}</td><td className="n">{s.league_rank}</td>
                  <td><span className={`pill ${s.reached === "Winners" ? "win" : ""}`}>{s.reached}</span></td>
                  <td className="n">{s.performance_index.toFixed(1)}</td><td className="n">{num(s.sos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      </section>

      <section>
        <h2 className="section-rule">Elo rating</h2>
        <Figure caption={`${team} in yellow, every other club in grey. Elo after each match, from 1500.`}>
          <EloChart history={data.elo_history} team={team} seasonStarts={data.season_starts} total={data.match_dates.length} />
        </Figure>
      </section>
    </>
  );
}
