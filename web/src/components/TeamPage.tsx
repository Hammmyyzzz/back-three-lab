import { useMemo, useState } from "react";
import type { AppData, Match, PlayerAdvanced, Stage, TeamSeason } from "../types";
import type { CoreData } from "../data";
import { NAT, clubName, fmtDate, fmtPos, num, oddsLine, ordinal, pct, playerHref, plural, safeUrl, stagePhrase, teamHref, upsetText } from "../data";
import { EloChart, Figure } from "./charts";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";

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
const SQUAD_COLUMNS: Column<PlayerAdvanced>[] = [
  { key: "player", label: "Player", value: (p) => p.player, className: "pin" },
  { key: "position", label: "Pos.", value: (p) => p.position ?? "" },
  { key: "minutes", label: "Minutes", value: (p) => p.minutes, numeric: true },
  { key: "goals", label: "Goals", value: (p) => p.goals ?? 0, numeric: true },
  { key: "assists", label: "Assists", value: (p) => p.assists ?? 0, numeric: true },
  { key: "shots", label: "Shots", value: (p) => p.shots ?? 0, numeric: true },
  { key: "tackles_won", label: "Tackles won", value: (p) => p.tackles_won ?? 0, numeric: true },
];

function MatchRow({ m, team }: { m: Match; team: string }) {
  const p = m.pre ? Math.round(m.pre.p_home * 100) : null;
  const up = upsetText(m);
  const other = (t: string) => (t === team ? <span>{t}</span> : <a href={teamHref(t)}>{t}</a>);
  return (
    <div className="mr">
      <div className="meta">{fmtDate(m.date)}<br />{m.stage === "League phase" ? m.round : m.stage}</div>
      <div className="h">{other(m.home)}</div>
      <div className="sc">{m.hg}–{m.ag}</div>
      <div className="a">{other(m.away)}</div>
      <div className="pc"><div className="pb"><i style={{ width: `${p ?? 0}%` }} /></div>
        <div className="pt">{m.pre ? oddsLine(m.home, m.away, m.pre.p_home, m.pre.p_draw, m.pre.p_away) : "No forecast"}{m.decided.startsWith("PEN") ? ` · pens ${m.decided.split(" ")[1]}` : m.decided === "AET" ? " · after extra time" : ""}</div>
        {up && <div className="up-tag">{up}</div>}</div>
      <div className="lk"><a href={safeUrl(m.highlights)} target="_blank" rel="noopener noreferrer">Highlights ↗</a></div>
    </div>
  );
}

/** `players` arrives a moment after the rest of the data; until then the squad section waits. */
export function TeamPage({ data, players, team }: { data: CoreData; players?: AppData["players"]; team: string }) {
  const club = data.all_teams.find((t) => t.team === team);
  const seasons = useMemo(() => data.teams.filter((t) => t.team === team), [data.teams, team]);
  const seasonSort = useSort(seasons, SEASON_COLUMNS, "season");
  const squad = useMemo(() => (players?.advanced ?? []).filter((p) => p.season === "2026/27" && clubName(p.team) === team), [players, team]);
  const through = players?.coverage.stats[team];
  const squadSort = useSort(squad, SQUAD_COLUMNS, "minutes");
  const [allResults, setAllResults] = useState(false);

  if (!club) {
    return <section><h1>No club called “{team}”</h1><p className="lede"><a href="#teams">Back to the team leaderboard</a></p></section>;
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
          <p className="crumb"><a href="#teams">Teams</a> / {country}</p>
          <p className="kicker">Scouting report</p>
          <h1>{team}</h1>
        </div>
        <div className="headline-stat">
          <b>{num(club.elo_now)}</b>
          <span>Elo rating now, {ordinal(eloRank)} of the {data.all_teams.length} clubs that have played in the new format</span>
        </div>
      </div>

      <div className="summary">
        <p>
          {team} have played {plural(club.played, "Champions League match", "Champions League matches")} in the new format over {plural(club.seasons, "season")}:
          {" "}{club.won} won, {club.drawn} drawn, {club.lost} lost, scoring {club.gf} and conceding {club.ga}. That is {club.ppg.toFixed(2)} points per match.
        </p>
        {atk && def && (
          <p>
            Their {club.gf_pg.toFixed(2)} goals per match ranks {ordinal(atk)} of the {pool.length} clubs with eight or more matches;
            conceding {club.ga_pg.toFixed(2)} per match ranks {ordinal(def)}.
          </p>
        )}
        <p>
          {club.titles > 0
            ? `They have won the title ${club.titles === 1 ? "once" : `${club.titles} times`}.`
            : club.best === "In progress" ? "2026/27 is their first season in the new format."
            : `Their best run so far ended in the ${stagePhrase(club.best)}.`}
        </p>
        {live && live.rank_now != null && (
          <p>
            In 2026/27 they are {ordinal(live.rank_now)} with {plural(live.pts_now ?? 0, "point")} from {plural(live.played ?? 0, "match", "matches")}.
            {" "}In 10,000 simulations of the remaining fixtures they finish in the top eight {pct(live.p_top8)} of the time,
            reach the play-offs {pct(live.p_playoff)} and go out {pct(live.p_out)}.
          </p>
        )}
      </div>
      {squad.length > 0 && players && <DataCredit source={players.coverage.stats_source} />}
      <Share card={card} />

      <section>
        <div className="figs">
          <div className="fig"><b>{club.played}</b><span>matches: {club.won} won, {club.drawn} drawn, {club.lost} lost</span></div>
          <div className="fig"><b>{club.ppg.toFixed(2)}</b><span>points per match</span></div>
          <div className="fig"><b>{club.gf_pg.toFixed(2)}–{club.ga_pg.toFixed(2)}</b><span>goals for and against per match</span></div>
          {live
            ? <div className="fig"><b className="accent">{pct(live.p_top8)}</b><span>chance of a 2026/27 top-eight finish, projected {live.mean_pts} points</span></div>
            : <div className="fig"><b>{club.best}</b><span>best finish in the new format</span></div>}
        </div>
      </section>

      <section>
        <h2 className="section-rule">Rating through the new format</h2>
        <Figure caption={`${team} highlighted against every other club. Elo rating after each match, starting from 1500; wins against stronger sides and bigger margins move it more.`}>
          <EloChart history={data.elo_history} team={team} seasonStarts={data.season_starts} total={data.match_dates.length} />
        </Figure>
      </section>

      <section>
        <h2 className="section-rule">Season by season</h2>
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
        <p className="note">League pos. is the league-phase position (so far, for 2026/27). Index is the 0–100 performance index; SoS is the average end-of-season Elo of the league-phase opponents.</p>
      </section>

      {fixtures.length > 0 && (
        <section>
          <h2 className="section-rule">Fixtures to come</h2>
          {fixtures.map((u) => (
            <div className="mr" key={u.date + u.home}>
              <div className="meta">{fmtDate(u.date)}<br />{u.round}</div>
              <div className="h">{u.home === team ? u.home : <a href={teamHref(u.home)}>{u.home}</a>}</div>
              <div className="sc mute-sc" title="The model's most likely score, not a result"><small>likely</small>{u.likely.replace("-", "–")}</div>
              <div className="a">{u.away === team ? u.away : <a href={teamHref(u.away)}>{u.away}</a>}</div>
              <div className="pc"><div className="pb"><i style={{ width: pct(u.p_home) }} /></div>
                <div className="pt">{oddsLine(u.home, u.away, u.p_home, u.p_draw, u.p_away)}</div></div>
              <div className="lk pt" title="Goals the model expects each side to score; not shot-based xG">Expected goals {u.xg_home.toFixed(1)}–{u.xg_away.toFixed(1)}</div>
            </div>
          ))}
          <p className="note">Forecasts, not results: the model's most likely score (in grey), each club's chance of winning and the
            chance of a draw, and the goals it expects each side to score (from the goals model, not shot-based xG).</p>
        </section>
      )}

      {squad.length > 0 && (
        <section>
          <h2 className="section-rule">Squad in 2026/27</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={SQUAD_COLUMNS} {...squadSort} /></tr></thead>
              <tbody>
                {squadSort.sorted.map((p) => (
                  <tr key={p.id}>
                    <td className="team pin"><a href={playerHref(p.id)}>{p.player}</a></td>
                    <td>{fmtPos(p.position)}</td>
                    <td className="n">{num(p.minutes)}</td><td className="n">{p.goals ?? "–"}</td><td className="n">{p.assists ?? "–"}</td>
                    <td className="n">{p.shots ?? "–"}</td><td className="n">{p.tackles_won ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">Champions League only, from {players!.coverage.stats_source}
            {through ? `, through Matchday ${through.matchday} (${fmtDate(through.date)}); later matches are not in these figures yet` : ""}.
            {" "}Positions are {players!.coverage.stats_source}'s, in FBref's codes (FW forward, MF midfielder, DF defender, GK goalkeeper).</p>
        </section>
      )}

      <section>
        <h2 className="section-rule">Results</h2>
        {(allResults ? results : results.slice(0, 10)).map((m) => <MatchRow key={m.date + m.home + m.away} m={m} team={team} />)}
        {results.length > 10 && (
          <button className="chip more" onClick={() => setAllResults(!allResults)}>
            {allResults ? "Show the latest 10" : `Show all ${results.length} results`}
          </button>
        )}
      </section>
    </>
  );
}
