import { useState } from "react";
import type { Simulation } from "../types";
import { ordinal, pct } from "../data";

const VIEWS = [
  ["2026/27|live", "2026/27 live odds"],
  ["2025/26|preseason", "2025/26 pre-season odds"],
  ["2025/26|luck", "2025/26 luck check"],
  ["2024/25|luck", "2024/25 luck check"],
] as const;

export function Simulator({ sims }: { sims: Record<string, Simulation> }) {
  const [key, setKey] = useState<string>(VIEWS[0][0]);
  const sim = sims[key];
  return (
    <section>
      <h2>{sim.sims.toLocaleString()} simulated league phases</h2>
      <div className="controls">
        {VIEWS.map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={k === key} onClick={() => setKey(k)}>{label}</button>
        ))}
      </div>
      {sim.teams.map((t) => (
        <div className="simrow" key={t.team}>
          <span className="team">{t.team}</span>
          <span className="bar">
            <i className="top8" style={{ width: pct(t.p_top8, 1) }} />
            <i className="po" style={{ width: pct(t.p_playoff, 1) }} />
            <i className="out" style={{ width: pct(t.p_out, 1) }} />
          </span>
          <span className="n">{pct(t.p_top8)}</span>
          <span className="muted">{sim.mode === "live" ? `Proj. ${t.mean_pts} pts` : `Real ${ordinal(t.actual_rank)} · sim ${ordinal(t.rank_median)}`}</span>
        </div>
      ))}
    </section>
  );
}
