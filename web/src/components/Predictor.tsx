import { useMemo, useState } from "react";
import type { Predictor as Model } from "../types";
import { pct, predict } from "../data";

export function Predictor({ model }: { model: Model }) {
  const clubs = useMemo(() => Object.keys(model.teams).sort((a, b) => model.teams[b].elo - model.teams[a].elo), [model]);
  const [home, setHome] = useState("Arsenal");
  const [away, setAway] = useState("Real Madrid");
  const [venue, setVenue] = useState<"home" | "away" | "neutral">("home");
  const p = predict(model, home, away, venue);
  const top = p.grid
    .flatMap((row, i) => row.map((v, j) => ({ score: `${i}–${j}`, v })))
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);

  return (
    <section>
      <h2>Match predictor</h2>
      <div className="controls">
        <select value={home} onChange={(e) => setHome(e.target.value)} aria-label="Home club">
          {clubs.map((c) => <option key={c}>{c}</option>)}
        </select>
        <span className="vs">v</span>
        <select value={away} onChange={(e) => setAway(e.target.value)} aria-label="Away club">
          {clubs.map((c) => <option key={c}>{c}</option>)}
        </select>
        {([["home", `At ${home}`], ["away", `At ${away}`], ["neutral", "Neutral"]] as const).map(([v, label]) => (
          <button key={v} className="chip" aria-pressed={venue === v} onClick={() => setVenue(v)}>{label}</button>
        ))}
      </div>
      <div className="wdl">
        <div className="h" style={{ width: pct(p.win, 1) }}>{pct(p.win)}</div>
        <div className="d" style={{ width: pct(p.draw, 1) }}>{pct(p.draw)}</div>
        <div className="a" style={{ width: pct(p.loss, 1) }}>{pct(p.loss)}</div>
      </div>
      <p className="muted">
        Expected goals {p.xgHome.toFixed(2)} – {p.xgAway.toFixed(2)}. Most likely: {top.map((t) => `${t.score} (${pct(t.v)})`).join(", ")}.
      </p>
    </section>
  );
}
