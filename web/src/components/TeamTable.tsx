import { useMemo, useState } from "react";
import type { Season, Stage, TeamSeason } from "../types";
import { SortHeaders, useSort, type Column } from "./sortable";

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
  { key: "reached", label: "Reached", value: (t) => ROUND[t.reached] ?? 0, numeric: true },
];

export function TeamTable({ teams, onSelect }: { teams: TeamSeason[]; onSelect: (t: TeamSeason) => void }) {
  const [season, setSeason] = useState<Season>("2025/26");
  const rows = useMemo(() => teams.filter((t) => t.season === season), [teams, season]);
  const sort = useSort(rows, COLUMNS, "performance_index");

  return (
    <section>
      <h2>Team leaderboard, {season}</h2>
      <div className="controls">
        {(["2026/27", "2025/26", "2024/25"] as Season[]).map((s) => (
          <button key={s} className="chip" aria-pressed={s === season} onClick={() => setSeason(s)}>{s}</button>
        ))}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr><th className="n" scope="col">#</th><SortHeaders columns={COLUMNS} {...sort} /></tr>
          </thead>
          <tbody>
            {sort.sorted.map((t, i) => (
              <tr key={t.team} onClick={() => onSelect(t)} className="click">
                <td className="n">{i + 1}</td>
                <td className="team pin">{t.team}</td>
                <td className="n">{t.performance_index.toFixed(1)}</td>
                <td className="n">{t.league_pts}</td>
                <td className="n">{signed(t.pts_vs_expected)}</td>
                <td className="n">{t.gf_pg.toFixed(2)}</td>
                <td className="n">{t.ga_pg.toFixed(2)}</td>
                <td className="n">{t.sos}</td>
                <td className="n"><span className={`pill ${t.reached === "Winners" ? "win" : ""}`}>{t.reached}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Click a column to sort; click again to reverse. Click a club for its details.</p>
    </section>
  );
}
