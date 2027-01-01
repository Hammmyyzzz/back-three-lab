import { Matchups } from "./Matchups";
import type { PlayerRatings } from "../types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Availability, AvailabilityPlayer, Match, Predictor as Model, TeamRanges, Upcoming } from "../types";
import { cardVerdict, verdict } from "./ratingUtil";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { fmtDate, fromGoals, fromSlug, num, oddsLine, pct, plural, predict, safeUrl, slug, type Prediction } from "../data";
import { DataCredit } from "./DataCredit";
import { Club, HeroNum, Info, PageHead, heat } from "./ui";
import { href } from "../paths";

/** A chance as a whole number for the score grid ("12", "<1"): the grid's caption says it is a percentage. */
const cellPct = (v: number) => pct(v).replace("%", "");

/** The next fixture on the calendar; of several on that day, the biggest by combined Elo (spec round 5 C1). The data
 *  carry dates, not kick-off times, so every match on the first date counts as kicking off together. */
function nextFixture(upcoming: Upcoming[] | undefined, model: Model): Upcoming | undefined {
  const known = (upcoming ?? []).filter((u) => model.teams[u.home] && model.teams[u.away]);
  if (!known.length) return undefined;
  const first = known.reduce((d, u) => (u.date < d ? u.date : d), known[0].date);
  const elo = (u: Upcoming) => model.teams[u.home].elo + model.teams[u.away].elo;
  return known.filter((u) => u.date === first).sort((a, b) => elo(b) - elo(a))[0];
}

function PlayerLink({ p }: { p: AvailabilityPlayer }) {
  return <a href={safeUrl(p.source_url)} target="_blank" rel="noopener noreferrer" title={`${p.status}, checked ${fmtDate(p.date_checked)}`}>{p.player}</a>;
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

type Result = "W" | "D" | "L";
const RESULT_WORD: Record<Result, string> = { W: "Won", D: "Drew", L: "Lost" };

/** A club's last five Champions League matches in the new format, oldest first. */
function lastFive(matches: Match[], team: string) {
  return matches.filter((m) => m.home === team || m.away === team).slice(-5).map((m) => {
    const us = m.home === team ? m.hg : m.ag, them = m.home === team ? m.ag : m.hg;
    const r: Result = us > them ? "W" : us < them ? "L" : "D";
    return { r, m, opp: m.home === team ? m.away : m.home };
  });
}

function Form({ team, matches }: { team: string; matches: Match[] }) {
  const f = lastFive(matches, team);
  return (
    <div className="form-row">
      <span className="form-team"><Club team={team} /></span>
      <span className="form" aria-label={`${team} last five: ${f.map((x) => RESULT_WORD[x.r]).join(", ")}`}>
        {f.map((x, k) => (
          <span key={k} className={`r ${x.r}`} title={`${fmtDate(x.m.date)}: ${x.m.home} ${x.m.hg}–${x.m.ag} ${x.m.away}`}>{x.r}</span>
        ))}
      </span>
    </div>
  );
}

/**
 * Everything under the result bar: the score grid on the left; goal markets, clean sheets,
 * form and head-to-head on the right. Two columns on a wide screen, one on a phone.
 */
function Detail({ p, home, away, model, matches }: { p: Prediction; home: string; away: string; model: Model; matches: Match[] }) {
  const cells = p.grid.flatMap((row, i) => row.map((v, j) => ({ i, j, v })));
  const likely = new Set(cells.slice().sort((a, b) => b.v - a.v).slice(0, 5).map((c) => `${c.i}-${c.j}`));
  const max = Math.max(...cells.map((c) => c.v));
  const meets = model.h2h[[home, away].sort().join("|")] ?? [];
  const won = (t: string) => meets.filter((m) => (m.home === t ? m.hg - m.ag : m.ag - m.hg) > 0).length;
  const hw = won(home), aw = won(away);
  const H = model.report.holdout.chosen, E = model.report.holdout.elo_only;
  const lines: [string, string, string][] = [
    ["Over 1.5 goals", pct(p.over15), pct(1 - p.over15)],
    ["Over 2.5 goals", pct(p.over25), pct(1 - p.over25)],
    ["Over 3.5 goals", pct(p.over35), pct(1 - p.over35)],
  ];

  return (
    <>
      <div className="pred-detail">
        <div>
          <details className="fold">
          <summary>Every scoreline</summary>
          <table className="score-grid">
            <caption className="caption">Rows {home}, columns {away}. % chance; the five most likely outlined.</caption>
            <thead><tr><th scope="col"><span className="sr-only">{home} goals</span></th>{[0, 1, 2, 3, 4, 5].map((j) => <th key={j} scope="col" className="n">{j}</th>)}</tr></thead>
            <tbody>
              {p.grid.map((row, i) => (
                <tr key={i}>
                  <th scope="row" className="n">{i}</th>
                  {row.map((v, j) => {
                    const hot = likely.has(`${i}-${j}`);
                    return (
                      <td key={j} {...heat(v / max, `n${hot ? " likely" : ""}`)}
                        title={`${home} ${i}–${j} ${away}: ${pct(v)}`}>
                        {cellPct(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          </details>
          <p className="note test-line head-row">
            <span>Tested on {model.report.holdout_matches} unseen matches. Form and head-to-head: context only.</span>
            <Info label="How the model was tested">Tested on {model.report.holdout_matches} 2026/27 matches it never saw, the model called {pct(H.accuracy_1x2, 1)} of results,
            {" "}{H.accuracy_1x2 === E.accuracy_1x2 ? "the same as" : "against"} {pct(E.accuracy_1x2, 1)} for Elo alone; its gain is in
            the whole forecast (ranked probability score {H.rps.toFixed(3)} against {E.rps.toFixed(3)}, lower is better).
            Head-to-head and form are shown for context only: in testing they did not make predictions more accurate. <a href={href("methods")}>How the model was tested</a>.</Info>
          </p>
        </div>

        <div>
          <h3>Goals</h3>
          <table className="markets">
            <thead><tr><th scope="col">Market</th><th scope="col" className="n">Yes / over</th><th scope="col" className="n">No / under</th></tr></thead>
            <tbody>
              <tr><td>Both teams score</td><td {...heat(p.btts, "n strong")}>{pct(p.btts)}</td><td {...heat(1 - p.btts, "n")}>{pct(1 - p.btts)}</td></tr>
              {lines.map(([l, o, u], i) => { const v = [p.over15, p.over25, p.over35][i]; return <tr key={l}><td>{l}</td><td {...heat(v, "n strong")}>{o}</td><td {...heat(1 - v, "n")}>{u}</td></tr>; })}
              <tr><td>{home} clean sheet</td><td {...heat(p.csHome, "n strong")}>{pct(p.csHome)}</td><td {...heat(1 - p.csHome, "n")}>{pct(1 - p.csHome)}</td></tr>
              <tr><td>{away} clean sheet</td><td {...heat(p.csAway, "n strong")}>{pct(p.csAway)}</td><td {...heat(1 - p.csAway, "n")}>{pct(1 - p.csAway)}</td></tr>
            </tbody>
          </table>

          <h3 className="gap-s">Last five</h3>
          <Form team={home} matches={matches} />
          <Form team={away} matches={matches} />
          <p className="caption">Oldest first.</p>

          <h3 className="gap-s">Head to head</h3>
          {meets.length ? (
            <>
              <p className="h2h-sum">{plural(meets.length, "meeting")}: {home} {hw} · draws {meets.length - hw - aw} · {away} {aw}</p>
              <details className="fold">
                <summary>Every meeting</summary>
                <ul className="h2h-list">
                  {meets.slice().reverse().map((m) => (
                    <li key={m.date + m.home}><span className="muted">{fmtDate(m.date)}</span><span>{m.home} <b className="num">{m.hg}–{m.ag}</b> {m.away}</span></li>
                  ))}
                </ul>
              </details>
            </>
          ) : <p className="muted">No meetings in the new format.</p>}
        </div>
      </div>
    </>
  );
}

/**
 * The two clubs' goals scored and conceded per match since 2024/25, each with its 90% range from
 * resampling the club's matches, and a plain verdict: a clear edge only when the ranges do not overlap.
 */
function TeamCompare({ home, away, ranges }: { home: string; away: string; ranges: TeamRanges }) {
  const H = ranges.teams[home], A = ranges.teams[away];
  if (!H || !A) return null;
  const rows = [
    { key: "gf" as const, label: "Goals scored per match", lowerIsBetter: false },
    { key: "ga" as const, label: "Goals conceded per match", lowerIsBetter: true },
  ];
  const top = Math.max(H.gf.range[1], A.gf.range[1], H.ga.range[1], A.ga.range[1]);
  const scale = Math.ceil(top * 2) / 2 || 1;
  const w = (v: number) => `${(100 * v) / scale}%`;
  const behind = `${H.matches} v ${A.matches} matches`;
  return (
    <div className="team-compare">
      <h3 className="head-row">Goals per match since {ranges.seasons[0]}
        <Info label="About the ranges">Bars: goals per match in every new-format Champions League match. The thin line is the 90% range: each club's matches were
          resampled {ranges.resamples.toLocaleString()} times, so a club with fewer matches has a wider range. Context only; the
          chances above come from the tested model.</Info></h3>
      {rows.map((r) => {
        const v = verdict({ name: home, range: H[r.key].range }, { name: away, range: A[r.key].range }, r.lowerIsBetter, behind);
        return (
          <div key={r.key} className="tc-stat">
            <p className="tc-label">{r.label}{r.lowerIsBetter ? <span className="muted">, lower is better</span> : null}</p>
            {[{ team: home, t: H, tone: "a" }, { team: away, t: A, tone: "b" }].map(({ team, t, tone }) => (
              <div key={team} className={`tc-line ${tone}`}
                title={`${team}: ${t[r.key].value.toFixed(2)} per match, 90% range ${t[r.key].range[0].toFixed(2)}–${t[r.key].range[1].toFixed(2)}`}>
                <span className="tc-team">{team}</span>
                <span className="tc-v">{t[r.key].value.toFixed(2)}</span>
                <span className="track">
                  <i style={{ width: w(t[r.key].value) }} />
                  <s className="ci" style={{ left: w(t[r.key].range[0]), width: w(Math.max(t[r.key].range[1] - t[r.key].range[0], 0.01)) }} />
                </span>
                <span className="tc-r">{t[r.key].range[0].toFixed(2)}–{t[r.key].range[1].toFixed(2)}</span>
              </div>
            ))}
            <p className="tc-verdict"><b className={v.edge ?? ""}>{v.text}</b></p>
          </div>
        );
      })}
      <p className="caption">Context only, not part of the forecast.</p>
    </div>
  );
}

type Venue = "home" | "away" | "neutral";
export const predictorHref = (home: string, away: string, venue: Venue) =>
  href(`predictor/${slug(home)}/${slug(away)}${venue === "home" ? "" : `/${venue}`}`);

export function Predictor({ model, availability, matches, ranges, args, generated, upcoming, ratings }: {
  /** The player ratings, once players.json has arrived: key players and matchups. */
  ratings?: PlayerRatings;
  model: Model; availability: Availability; matches: Match[]; ranges: TeamRanges; args: string[]; generated: string;
  /** Fixtures still to play: the page opens on the next one. Without them it falls back to the two highest-rated clubs. */
  upcoming?: Upcoming[];
}) {
  const clubs = useMemo(() => Object.keys(model.teams).sort((a, b) => model.teams[b].elo - model.teams[a].elo), [model]);
  // "#predictor/Arsenal/Real-Madrid/neutral": the clubs and venue come from the link when it names them;
  // otherwise the next fixture on the calendar.
  const next = useMemo(() => nextFixture(upcoming, model), [upcoming, model]);
  const [home, setHome] = useState(() => fromSlug(args[0], clubs) ?? next?.home ?? clubs[0]);
  const [away, setAway] = useState(() => fromSlug(args[1], clubs) ?? next?.away ?? clubs[1]);
  const [venue, setVenue] = useState<Venue>(() => (args[2] === "away" || args[2] === "neutral" ? args[2] : "home"));
  useEffect(() => { history.replaceState(null, "", predictorHref(home, away, venue)); }, [home, away, venue]);
  const p = predict(model, home, away, venue);
  const top = p.grid
    .flatMap((row, i) => row.map((v, j) => ({ score: `${i}–${j}`, v })))
    .sort((a, b) => b.v - a.v)
    .slice(0, 5);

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

  // The card: the chances as the headline (the tested model only, no availability adjustment),
  // then expected goals, the likeliest score, Elo and goals per match with its verdict.
  const card = (): CardSpec => {
    const H = ranges.teams[home], A = ranges.teams[away];
    const gv = H && A ? verdict({ name: home, range: H.gf.range }, { name: away, range: A.gf.range }, false, "") : null;
    const where = venue === "neutral" ? "neutral venue" : `at ${venue === "home" ? home : away}`;
    return {
      kicker: `Predictor · ${home} v ${away}, ${where}`,
      headline: oddsLine(home, away, p.win, p.draw, p.loss, (v) => pct(v)),
      stats: [
        { value: [{ text: p.xgHome.toFixed(2), tone: "a" }, { text: " – ", tone: "mute" }, { text: p.xgAway.toFixed(2), tone: "b" }], label: "expected goals" },
        { value: top[0].score, label: `most likely score, ${pct(top[0].v)}` },
        { value: [{ text: num(Math.round(model.teams[home].elo)), tone: "a" }, { text: " v ", tone: "mute" }, { text: num(Math.round(model.teams[away].elo)), tone: "b" }], label: "Elo rating now" },
        ...(H && A && gv ? [{
          value: [{ text: H.gf.value.toFixed(2), tone: "a" as const }, { text: " v ", tone: "mute" as const }, { text: A.gf.value.toFixed(2), tone: "b" as const }],
          // "far apart" when one scores half as many again, "apart" from a fifth more; never "too close to call" beside such a gap
          label: `goals per match since ${ranges.seasons[0]}: ${cardVerdict(gv, (() => { const r = Math.max(H.gf.value, A.gf.value) / Math.max(Math.min(H.gf.value, A.gf.value), 0.01); return r >= 1.5 ? 40 : r >= 1.2 ? 15 : 0; })())}`,
        }] : []),
      ],
      sample: `walk-forward tested goals model, ${model.report.holdout_matches} held-out matches${H && A ? `; ${H.matches} v ${A.matches} club matches` : ""}`,
      date: `data to ${fmtDate(generated)}`,
      file: `${home} v ${away}`,
    };
  };

  // With known absences the adjusted chances are the headline and the tested ones sit beside them (spec round 2 D1).
  const m = adj ?? p;
  const mainTop = m.grid
    .flatMap((row, i) => row.map((v, j) => ({ score: `${i}–${j}`, v })))
    .sort((a, b) => b.v - a.v)
    .slice(0, 5);
  const isNext = !!next && next.home === home && next.away === away && venue === "home";
  return (
    <section>
      <PageHead num={home !== away && <HeroNum tone="accent" value={pct(Math.max(m.win, m.loss))} label={`${m.win >= m.loss ? home : away}, win chance${adj ? " with known absences" : ""}`} />}>
      <h1>{home === away ? "Pick two different clubs" : <>{home} <span className="nowrap">v {away}</span></>}</h1>
      <p className="lede head-row">{isNext ? `Next fixture: ${fmtDate(next.date)}, ${next.round}.` : "Any two clubs, any venue."}
        <Info label="About the model">The chances come from the walk-forward tested goals model, the same one behind the simulator.
          {" "}The page opens on the next fixture on the calendar; pick any two clubs and a venue to compare others.</Info></p>
      </PageHead>
      {adj && <DataCredit source={availability.stats_source.startsWith("Sportmonks") ? "Sportmonks" : "FBref"} />}
      {home !== away && <Share card={card} />}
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
      {adj && <p className="abs-note">With known absences
        <span className="tested-line">Tested model: {oddsLine(home, away, p.win, p.draw, p.loss, (v) => pct(v))}</span></p>}
      {!adj && !availability.published && availability.hidden_note && <p className="abs-note">{availability.hidden_note}</p>}
      <div className="wdl">
        <div className="h" style={{ width: pct(m.win, 1) }}>{pct(m.win)}</div>
        <div className="d" style={{ width: pct(m.draw, 1) }}>{pct(m.draw)}</div>
        <div className="a" style={{ width: pct(m.loss, 1) }}>{pct(m.loss)}</div>
      </div>
      <WdlLabels home={home} away={away} drawCentre={m.win + m.draw / 2} />
      <p className="muted">Expected goals <b className="num">{m.xgHome.toFixed(2)}–{m.xgAway.toFixed(2)}</b></p>
      {home !== away && (
        <>
          <h3 className="gap-s">Most likely scores</h3>
          <ol className="top-scores">
            {mainTop.map((t) => <li key={t.score}><b className="num">{t.score}</b><span className="num">{pct(t.v)}</span></li>)}
          </ol>
        </>
      )}
      {home !== away && <Detail p={m} home={home} away={away} model={model} matches={matches} />}
      {home !== away && <TeamCompare home={home} away={away} ranges={ranges} />}
      {home !== away && <Matchups PR={ratings} home={home} away={away} />}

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
          {[{ team: home, av: avH }, { team: away, av: avA }].map(({ team, av }) => av && (
            <div key={team}>
              <p className="small"><strong>{team}</strong>, Matchday {av.matchday} v {av.opponent} ({fmtDate(av.date)}):</p>
              <ul className="small">
                {av.players.map((x) => (
                  <li key={x.player}>
                    <PlayerLink p={x} /> · {x.status}, {x.injury}{!x.in_player_data ? " (not in our player data, so not counted)" : !x.counted && " (not counted)"}
                    {x.in_player_data && <> · {x.goals + x.assists} of {av.team_goals_assists} goals + assists ({pct(x.attack_share)})</>}
                    {x.defender && <> · {num(x.minutes)} of {num(av.team_defender_minutes)} defender and goalkeeper minutes ({pct(x.defence_share)})</>}
                    <span className="muted"> · checked {fmtDate(x.date_checked)}</span>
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
