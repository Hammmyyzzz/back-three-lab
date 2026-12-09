import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Availability, AvailabilityPlayer, Predictor as Model } from "../types";
import { fromGoals, pct, predict } from "../data";

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function PlayerLink({ p }: { p: AvailabilityPlayer }) {
  return <a href={p.source_url} target="_blank" rel="noopener noreferrer" title={`${p.status}, checked ${p.date_checked}`}>{p.player}</a>;
}

/** "A, B and C" with each name linked to its source. */
function Names({ players }: { players: AvailabilityPlayer[] }) {
  return <>{players.map((p, i) => (
    <span key={p.player}>{i > 0 && (i === players.length - 1 ? " and " : ", ")}<PlayerLink p={p} /></span>
  ))}</>;
}

/**
 * Labels under the win/draw/loss bar: home at the left edge, away at the right edge, and
 * "Draw" centred under the draw segment. If that would touch either neighbour it slides
 * aside, and if there is no room on the line at all it drops to a line of its own.
 */
function WdlLabels({ home, away, drawCentre }: { home: string; away: string; drawCentre: number }) {
  const box = useRef<HTMLDivElement>(null), h = useRef<HTMLSpanElement>(null), d = useRef<HTMLSpanElement>(null), a = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; below: boolean } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      if (!box.current || !h.current || !d.current || !a.current) return;
      const W = box.current.clientWidth, gap = 10;
      const lo = h.current.offsetWidth + gap, hi = W - a.current.offsetWidth - gap, dw = d.current.offsetWidth;
      const centre = drawCentre * W;
      if (hi - lo >= dw) setPos({ left: Math.min(Math.max(centre - dw / 2, lo), hi - dw), below: false });
      else setPos({ left: Math.min(Math.max(centre - dw / 2, 0), W - dw), below: true });
    };
    place();
    const ro = new ResizeObserver(place);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [home, away, drawCentre]);
  return (
    <div className={`wdl-labels${pos?.below ? " two-line" : ""}`} ref={box} aria-hidden="true">
      <span ref={h}>{home} win</span>
      <span ref={d} className="draw" style={{ left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}>Draw</span>
      <span ref={a} className="away">{away} win</span>
    </div>
  );
}

export function Predictor({ model, availability }: { model: Model; availability: Availability }) {
  const clubs = useMemo(() => Object.keys(model.teams).sort((a, b) => model.teams[b].elo - model.teams[a].elo), [model]);
  const [home, setHome] = useState("Arsenal");
  const [away, setAway] = useState("Real Madrid");
  const [venue, setVenue] = useState<"home" | "away" | "neutral">("home");
  const p = predict(model, home, away, venue);
  const top = p.grid
    .flatMap((row, i) => row.map((v, j) => ({ score: `${i}–${j}`, v })))
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);

  // Availability adjustment: an add-on to the tested model, shown separately.
  const avH = availability.teams[home], avA = availability.teams[away];
  const listed = home !== away && (avH || avA);
  const adj = listed
    ? fromGoals(p.xgHome * (avH?.attack_factor ?? 1) * (avA?.defence_factor ?? 1),
                p.xgAway * (avA?.attack_factor ?? 1) * (avH?.defence_factor ?? 1), model.rho)
    : null;
  // Players behind one side's change: its own missing scorers and the opponent's missing defenders.
  const scorers = (av: typeof avH) => av?.players.filter((x) => x.counted && x.attack_share > 0) ?? [];
  const defenders = (av: typeof avH) => av?.players.filter((x) => x.counted && x.defence_share > 0) ?? [];
  const sides = adj ? [
    { team: home, opp: away, before: p.xgHome, after: adj.xgHome, own: scorers(avH), oppDef: defenders(avA) },
    { team: away, opp: home, before: p.xgAway, after: adj.xgAway, own: scorers(avA), oppDef: defenders(avH) },
  ] : [];

  return (
    <section>
      <p className="kicker">Predictor</p>
      <h1>{home === away ? "Pick two different clubs" : (
        <><span className="nowrap">{home} {pct(p.win)},</span> <span className="nowrap">draw {pct(p.draw)},</span> <span className="nowrap">{away} {pct(p.loss)}</span></>
      )}</h1>
      <p className="lede">Pick any two clubs and a venue. The chances come from the walk-forward tested goals model, the same one behind the simulator.</p>
      <div className="controls">
        <span className="matchup">
          <select value={home} onChange={(e) => setHome(e.target.value)} aria-label="Home club">
            {clubs.map((c) => <option key={c}>{c}</option>)}
          </select>
          <span className="vs">v</span>
          <select value={away} onChange={(e) => setAway(e.target.value)} aria-label="Away club">
            {clubs.map((c) => <option key={c}>{c}</option>)}
          </select>
        </span>
        {([["home", `At ${home}`], ["away", `At ${away}`], ["neutral", "Neutral"]] as const).map(([v, label]) => (
          <button key={v} className="chip" aria-pressed={venue === v} onClick={() => setVenue(v)}>{label}</button>
        ))}
      </div>
      <div className="wdl">
        <div className="h" style={{ width: pct(p.win, 1) }}>{pct(p.win)}</div>
        <div className="d" style={{ width: pct(p.draw, 1) }}>{pct(p.draw)}</div>
        <div className="a" style={{ width: pct(p.loss, 1) }}>{pct(p.loss)}</div>
      </div>
      <WdlLabels home={home} away={away} drawCentre={p.win + p.draw / 2} />
      <p className="muted">
        Expected goals {p.xgHome.toFixed(2)} – {p.xgAway.toFixed(2)}. Most likely: {top.map((t) => `${t.score} (${pct(t.v)})`).join(", ")}.
      </p>

      {adj && (
        <aside className="availability" aria-label="Availability adjustment">
          <h3>Availability adjustment</h3>
          <p className="muted small">Not part of the tested model. {availability.method}</p>
          {sides.map((s) => (s.own.length > 0 || s.oppDef.length > 0) && (
            <p key={s.team}>
              {s.own.length > 0 && <>Without <Names players={s.own} /></>}
              {s.own.length > 0 && s.oppDef.length > 0 && ", and "}
              {s.oppDef.length > 0 && <>{s.own.length > 0 ? "with" : "With"} {s.opp} missing <Names players={s.oppDef} /></>}
              : {s.team} expected goals {s.before.toFixed(2)} → <strong>{s.after.toFixed(2)}</strong>
            </p>
          ))}
          {sides.every((s) => s.own.length === 0 && s.oppDef.length === 0) && <p>No counted absence changes the expected goals.</p>}
          <p>Adjusted: {home} {pct(adj.win)}, draw {pct(adj.draw)}, {away} {pct(adj.loss)}.</p>
          {[{ team: home, av: avH }, { team: away, av: avA }].map(({ team, av }) => av && (
            <div key={team}>
              <p className="small"><strong>{team}</strong>, Matchday {av.matchday} v {av.opponent} ({fmtDate(av.date)}):</p>
              <ul className="small">
                {av.players.map((x) => (
                  <li key={x.player}>
                    <PlayerLink p={x} /> · {x.status}{!x.counted && " (not counted)"} · {x.goals + x.assists} of {av.team_goals_assists} goals + assists ({pct(x.attack_share)})
                    {x.defender && <> · {x.minutes} of {av.team_defender_minutes} defender and goalkeeper minutes ({pct(x.defence_share)})</>}
                    <span className="muted"> · checked {x.date_checked}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {((avH && avH.opponent !== away) || (avA && avA.opponent !== home)) && (
            <p className="muted small">Absences are listed for each club's next league-phase match; they are applied here to the clubs you picked.</p>
          )}
        </aside>
      )}
    </section>
  );
}
