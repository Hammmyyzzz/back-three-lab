import { useMemo, useState } from "react";
import type { Season, TeamSeason } from "../types";

type SortKey = "performance_index" | "gf_pg" | "ga_pg" | "league_pts" | "sos" | "pts_vs_expected";
const COLUMNS: { key: SortKey; label: string; ascending?: boolean }[] = [
  { key: "performance_index", label: "Index" },
  { key: "league_pts", label: "Pts" },
  { key: "pts_vs_expected", label: "vs xPts" },
  { key: "gf_pg", label: "GF/g" },
  { key: "ga_pg", label: "GA/g", ascending: true },
  { key: "sos", label: "SoS" },
];

export function TeamTable({ teams, onSelect }: { teams: TeamSeason[]; onSelect: (t: TeamSeason) => void }) {
  const [season, setSeason] = useState<Season>("2025/26");
  const [sort, setSort] = useState<SortKey>("performance_index");
  const col = COLUMNS.find((c) => c.key === sort)!;

  const rows = useMemo(
    () =>
      teams
        .filter((t) => t.season === season)
        .sort((a, b) => (col.ascending ? a[sort] - b[sort] : b[sort] - a[sort])),
    [teams, season, sort, col.ascending],
  );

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
            <tr>
              <th>#</th><th>Team</th>
              {COLUMNS.map((c) => (
                <th key={c.key} className="n" aria-sort={c.key === sort ? "descending" : "none"} onClick={() => setSort(c.key)}>
                  {c.label}{c.key === sort ? " ↓" : ""}
                </th>
              ))}
              <th>Reached</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => (
              <tr key={t.team} onClick={() => onSelect(t)} className="click">
                <td className="n">{i + 1}</td>
                <td className="team">{t.team}</td>
                <td className="n">{t.performance_index.toFixed(1)}</td>
                <td className="n">{t.league_pts}</td>
                <td className="n">{t.pts_vs_expected > 0 ? "+" : ""}{t.pts_vs_expected.toFixed(1)}</td>
                <td className="n">{t.gf_pg.toFixed(2)}</td>
                <td className="n">{t.ga_pg.toFixed(2)}</td>
                <td className="n">{t.sos}</td>
                <td><span className={`pill ${t.reached === "Winners" ? "win" : ""}`}>{t.reached}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
