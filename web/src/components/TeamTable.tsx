import { useMemo, useState } from "react";
import type { Season, Stage, TeamSeason } from "../types";
import { num, teamHref } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { Club, HeroNum, Info, PageHead, Rk } from "./ui";

// How far a club got, so "Reached" sorts by round rather than alphabetically.
const ROUND: Record<Stage, number> = {
  "In progress": 0, "League phase": 1, "Knockout play-offs": 2, "Round of 16": 3,
  "Quarter-finals": 4, "Semi-finals": 5, "Final": 6, "Winners": 7,
};
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;

const COLUMNS: Column<TeamSeason>[] = [
  { key: "team", label: "Team", value: (t) => t.team, className: "pin" },
  { key: "performance_index", label: "Index", value: (t) => t.performance_index, numeric: true },
  { key: "league_pts", label: "Pts", value: (t) => t.league_pts, numeric: true },
  { key: "pts_vs_expected", label: "vs xPts", value: (t) => t.pts_vs_expected, numeric: true },
  { key: "gf_pg", label: "GF/g", value: (t) => t.gf_pg, numeric: true },
  { key: "ga_pg", label: "GA/g", value: (t) => t.ga_pg, numeric: true, ascending: true },
  { key: "sos", label: "SoS", value: (t) => t.sos, numeric: true },
  { key: "reached", label: "Reached", value: (t) => ROUND[t.reached] ?? 0, numeric: true, className: "txt" },
];

export function TeamTable({ teams }: { teams: TeamSeason[] }) {
  const [season, setSeason] = useState<Season>("2026/27");
  const rows = useMemo(() => teams.filter((t) => t.season === season), [teams, season]);
  const sort = useSort(rows, COLUMNS, "performance_index");

  return (
    <section>
      <PageHead num={sort.sorted[0] && <HeroNum value={rows.slice().sort((x, y) => y.performance_index - x.performance_index)[0].performance_index.toFixed(1)}
        label={`${rows.slice().sort((x, y) => y.performance_index - x.performance_index)[0].team}, top index`} />}>
      <h1>Teams, {season}{season === "2026/27" ? " so far" : ""}</h1>
      <p className="lede head-row">Ranked by performance index. Tap a club for its report.
        <Info label="About the index">The performance index weights percentile ranks for goals scored a game (30%), goals conceded (30%), win rate (25%) and end-of-season Elo (15%; the latest Elo for 2026/27, which is still being played). Sort any column.</Info>
      </p>
      </PageHead>
      <div className="controls">
        {(["2026/27", "2025/26", "2024/25"] as Season[]).map((s) => (
          <button key={s} className="chip" aria-pressed={s === season} onClick={() => setSeason(s)}>{s}</button>
        ))}
      </div>
      <Scroll>
        <table>
          <thead>
            <tr><th className="n" scope="col">#</th><SortHeaders columns={COLUMNS} {...sort} /></tr>
          </thead>
          <tbody>
            {sort.sorted.map((t, i) => (
              <tr key={t.team} onClick={() => { location.hash = teamHref(t.team); }} className="click">
                <td className="n">{i + 1}</td>
                <td className="team pin" onClick={(e) => e.stopPropagation()}><Club team={t.team} /></td>
                <td className="n"><Rk v={t.performance_index}>{t.performance_index.toFixed(1)}</Rk></td>
                <td className="n">{t.league_pts}</td>
                <td className="n">{signed(t.pts_vs_expected)}</td>
                <td className="n">{t.gf_pg.toFixed(2)}</td>
                <td className="n">{t.ga_pg.toFixed(2)}</td>
                <td className="n">{num(t.sos)}</td>
                <td><span className={`pill ${t.reached === "Winners" ? "win" : ""}`}>{t.reached}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="note head-row"><span>Index 0–100 · vs xPts: points above expected · SoS: opponents' average Elo.</span>
        <Info label="Column notes">Index: performance index. Pts: league-phase points. vs xPts: points above or below what the club’s league-phase goals for and against would normally earn (a linear regression on the completed seasons). GF/g and GA/g: goals for and against a game. SoS: average end-of-season Elo of the league-phase opponents. Select a column heading to sort; select it again to reverse.</Info></p>
    </section>
  );
}
