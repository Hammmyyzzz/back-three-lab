import { useMemo, useState } from "react";
import type { Season, Stage, TeamSeason } from "../types";
import { num, teamHref } from "../data";
import { useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { Club, HeroNum, Info, PageHead, Rk } from "./ui";
import { RatingRace } from "./RatingRace";
import { navigate } from "../paths";

// How far a club got, so "Reached" sorts by round rather than alphabetically.
const ROUND: Record<Stage, number> = {
  "In progress": 0, "League phase": 1, "Knockout play-offs": 2, "Round of 16": 3,
  "Quarter-finals": 4, "Semi-finals": 5, "Final": 6, "Winners": 7,
};
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
const signedInt = (v: number) => `${v > 0 ? "+" : ""}${v}`;
const LIVE: Season = "2026/27";

/** A column with its plain name (wide screens) and short code (phones, full name on hover); `more` columns are one
 *  tap away on a phone (spec round 4, D2-D3). */
type Col = Column<TeamSeason> & { short: string; more?: boolean };
const COLUMNS: Col[] = [
  { key: "team", label: "Team", short: "Team", value: (t) => t.team, className: "pin" },
  { key: "league_pts", label: "Points", short: "Pts", value: (t) => t.league_pts, numeric: true },
  { key: "performance_index", label: "Index", short: "Index", value: (t) => t.performance_index, numeric: true },
  { key: "league_gd", label: "Goal difference", short: "GD", value: (t) => t.league_gd, numeric: true },
  { key: "pts_vs_expected", label: "Points vs expected", short: "vs xPts", value: (t) => t.pts_vs_expected, numeric: true, more: true },
  { key: "gf_pg", label: "Goals for per game", short: "GF/g", value: (t) => t.gf_pg, numeric: true, more: true },
  { key: "ga_pg", label: "Goals against per game", short: "GA/g", value: (t) => t.ga_pg, numeric: true, ascending: true, more: true },
  { key: "sos", label: "Schedule strength", short: "SoS", value: (t) => t.sos, numeric: true, more: true },
  { key: "reached", label: "Reached", short: "Reached", value: (t) => ROUND[t.reached] ?? 0, numeric: true, className: "txt", more: true },
];
// The league position, for ordering the season in progress like the table (UEFA's tiebreaks: analyze.py league_rank).
const RANK: Col = { key: "league_rank", label: "Position", short: "Pos", value: (t) => t.league_rank, numeric: true, ascending: true };

function Table({ rows, live }: { rows: TeamSeason[]; live: boolean }) {
  const [all, setAll] = useState(false);
  const sort = useSort(rows, [RANK, ...COLUMNS], live ? "league_rank" : "performance_index");
  const more = (c: Col) => (c.more ? " tt-more" : "");
  return (
    <>
      <button type="button" className="chip tt-toggle" aria-pressed={all} onClick={() => setAll(!all)}>{all ? "Fewer columns" : "More columns"}</button>
      <Scroll>
        <table className={`tt${all ? " tt-all" : ""}`}>
          <thead>
            <tr>
              <th className="n" scope="col" aria-sort={sort.sortKey === "league_rank" ? sort.dir : "none"}>
                {live
                  ? <button type="button" className="sort" onClick={() => sort.toggle("league_rank")}><abbr title="League position">#</abbr></button>
                  : "#"}
              </th>
              {COLUMNS.map((c) => {
                const on = c.key === sort.sortKey;
                return (
                  <th key={c.key} scope="col" className={`${c.numeric ? "n" : ""} ${c.className ?? ""}${more(c)}`.trim()} aria-sort={on ? sort.dir : "none"}>
                    <button type="button" className="sort" onClick={() => sort.toggle(c.key)} aria-label={c.label}>
                      <span className="tt-long">{c.label}</span>
                      <abbr className="tt-short" title={c.label}>{c.short}</abbr>
                      <span className="arrow" aria-hidden="true">{on ? (sort.dir === "ascending" ? " ↑" : " ↓") : ""}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sort.sorted.map((t, i) => (
              <tr key={t.team} onClick={() => navigate(teamHref(t.team))} className="click">
                <td className="n">{live ? t.league_rank : i + 1}</td>
                <td className="team pin" onClick={(e) => e.stopPropagation()}><Club team={t.team} /></td>
                <td className="n">{t.league_pts}</td>
                <td className="n"><Rk v={t.performance_index}>{t.performance_index.toFixed(1)}</Rk></td>
                <td className="n">{signedInt(t.league_gd)}</td>
                <td className="n tt-more">{signed(t.pts_vs_expected)}</td>
                <td className="n tt-more">{t.gf_pg.toFixed(2)}</td>
                <td className="n tt-more">{t.ga_pg.toFixed(2)}</td>
                <td className="n tt-more">{num(t.sos)}</td>
                <td className="tt-more"><span className={`pill ${t.reached === "Winners" ? "win" : ""}`}>{t.reached}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </>
  );
}

export function TeamTable({ teams, elo }: {
  teams: TeamSeason[];
  elo?: { history: Record<string, [number, number][]>; dates: string[]; seasonStarts: Record<Season, number> };
}) {
  const [season, setSeason] = useState<Season>(LIVE);
  const rows = useMemo(() => teams.filter((t) => t.season === season), [teams, season]);
  const live = season === LIVE;
  const best = rows.slice().sort((x, y) => y.performance_index - x.performance_index)[0];

  return (
    <section>
      <PageHead num={best && <HeroNum value={best.performance_index.toFixed(1)} label={`${best.team}, top index`} />}>
      <h1>Teams, {season}{live ? " so far" : ""}</h1>
      <p className="lede head-row">{live ? "The league table, with each club's performance index." : "Ranked by performance index."}
        <Info label="About the table">{live
          ? "Ordered as the league phase stands: points, then UEFA's tiebreaks (goal difference, goals, away goals, wins, away wins, then opponents' results). "
          : ""}The performance index weights percentile ranks for goals scored a game (30%), goals conceded (30%), win rate (25%) and end-of-season Elo (15%; the latest Elo for 2026/27, which is still being played). Tap a club for its report; sort any column.</Info>
      </p>
      </PageHead>
      <div className="controls">
        {(["2026/27", "2025/26", "2024/25"] as Season[]).map((s) => (
          <button key={s} className="chip" aria-pressed={s === season} onClick={() => setSeason(s)}>{s}</button>
        ))}
      </div>
      <Table key={season} rows={rows} live={live} />
      <p className="note head-row"><span>Index 0–100. Points and goal difference are the league phase's.</span>
        <Info label="Column notes">Index: performance index. Points: league-phase points. Goal difference: league phase. Points vs expected: points above or below what the club’s league-phase goals for and against would normally earn (a linear regression on the completed seasons, held between 0 and 3 points a game, since no club can earn fewer or more). Goals for and against per game: every match. Schedule strength: average end-of-season Elo of the league-phase opponents. Select a column heading to sort; select it again to reverse.</Info></p>
    {elo && <RatingRace history={elo.history} dates={elo.dates} seasonStarts={elo.seasonStarts} />}
    </section>
  );
}
