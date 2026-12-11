import { useEffect, useMemo, useRef, useState } from "react";
import type { Bracket as BracketData, BracketTeam, KnockoutLeg, KnockoutRound, SlotCandidate, WithAbsences } from "../types";
import { fmtDate, num, pct, teamHref } from "../data";
import {
  DRAW_COUNT, QF_PATHS, ROUND_LABEL, TREE_ORDER, buildTies, decodeBracket, decodeDraw, encodeBracket, oneIn,
  pickChance, type Tie,
} from "../bracket";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { downloadBracketCard } from "./card";
import { Absences, absenceClubs, type AbsenceRow } from "./Absences";
import { Club, HeroNum, Info, Kit, PageHead, heat, kitVars } from "./ui";

const VIEWS = [["odds", "Odds"], ["likely", "Most likely"], ["mine", "Make your own"]] as const;
type View = (typeof VIEWS)[number][0];
const STORE = "btl-bracket-2026-27";

/** A share of runs: "–" for never, "<1%" and ">99%" near the ends, so a real chance never reads 0% or 100%. */
const share = (v: number) => (v === 0 ? "–" : v === 1 ? "100%" : v < 0.005 ? "<1%" : v > 0.995 ? ">99%" : pct(v));

const COLUMNS: Column<BracketTeam>[] = [
  { key: "team", label: "Club", value: (t) => t.team, className: "pin" },
  { key: "ko", label: "Knockouts", value: (t) => t.ko, numeric: true },
  { key: "top8", label: "Top 8", value: (t) => t.top8, numeric: true },
  { key: "r16", label: "Last 16", value: (t) => t.r16, numeric: true },
  { key: "qf", label: "Quarters", value: (t) => t.qf, numeric: true },
  { key: "sf", label: "Semis", value: (t) => t.sf, numeric: true },
  { key: "final", label: "Final", value: (t) => t.final, numeric: true },
  { key: "win", label: "Win", value: (t) => t.win, numeric: true },
];

function legsBetween(legs: KnockoutLeg[], round: KnockoutRound, a: string, b: string) {
  return legs.filter((l) => l.round === round && l.status === "played" && [l.home, l.away].sort().join("|") === [a, b].sort().join("|"))
    .sort((x, y) => x.leg - y.leg);
}
const legText = (l: KnockoutLeg) =>
  `${l.home} ${l.home_goals}–${l.away_goals} ${l.away}${l.decided === "AET" ? " (a.e.t.)" : l.decided.startsWith("PEN") ? ` (pens ${l.decided.slice(4)})` : ""}`;

/** Win chance (and, for the clubs with an absence, reaching the final) in the tested model and with known absences. */
function absenceRows(b: BracketData, wa: WithAbsences): AbsenceRow[] {
  const by = Object.fromEntries(b.teams.map((t) => [t.team, t]));
  const own = new Set(wa.players.filter((p) => p.counted).map((p) => p.team));
  const clubs = absenceClubs(wa, (c) => wa.bracket[c].win - by[c].win, 0.005, b.teams.map((t) => t.team));
  return clubs.flatMap((c) => [
    { key: `${c}|win`, what: `${c} to win`, tested: pct(by[c].win, 1), adjusted: pct(wa.bracket[c].win, 1) },
    ...(own.has(c) ? [{ key: `${c}|final`, what: `${c} to reach the final`, tested: pct(by[c].final, 1), adjusted: pct(wa.bracket[c].final, 1) }] : []),
  ]);
}

export function Bracket({ b, args, absences, absencesNote }: { b: BracketData; args: string[]; absences?: WithAbsences; absencesNote?: string }) {
  const [view, setView] = useState<View>(() => (VIEWS.some(([v]) => v === args[0]) ? args[0] as View : "odds"));
  useEffect(() => { if (view !== "mine") history.replaceState(null, "", view === "odds" ? "#bracket" : `#bracket/${view}`); }, [view]);
  const fav = b.teams[0];
  const anyLegs = b.legs.length > 0;
  return (
    <section>
      <PageHead num={<HeroNum tone="accent" value={pct(fav.win)} label={`${fav.team}, win chance`} />}>
      <h1>{fav.team} the favourites</h1>
      <p className="lede head-row">Model estimates from {num(b.sims)} simulated seasons.
        <Info label="How the bracket is simulated">
        {b.league_complete
          ? "The league phase is over, so the positions are real. "
          : `The rest of the league phase and every knockout tie, played ${num(b.sims)} times with the tested goals model, from the real table after ${fmtDate(b.after)}. `}
        {anyLegs
          ? "Real pairings and results come in from football-data.org as each draw is made and each leg is played. "
          : "The draws are not made yet, so each run makes its own draw under UEFA's rules. "}
        Two legs with home advantage in each, extra time and then penalties as a coin flip; the final is at
        the {b.final_venue.stadium}{b.final_venue.home_club ? `, home advantage only for ${b.final_venue.home_club}` : ", a neutral ground"}.
        </Info>
      </p>
      </PageHead>
      <div className="controls" role="group" aria-label="View">
        {VIEWS.map(([v, label]) => (
          <button key={v} className="chip" aria-pressed={v === view} onClick={() => setView(v)}>{label}</button>
        ))}
      </div>
      {view === "odds" && <Odds b={b} absences={absences} />}
      {view === "odds" && !absences && absencesNote && <p className="note">{absencesNote}</p>}
      {view === "odds" && absences && (
        <Absences w={absences} rows={absenceRows(b, absences)} runs={`${num(b.sims)} seasons`}
          minNote="Every other figure on this page is the tested model. Clubs without an absence are listed here when their chance to win moves by half a percentage point or more: an affected club is less likely to knock them out." />
      )}
      {view === "likely" && <Likely b={b} />}
      {view === "mine" && <Mine b={b} code={args[0] === "mine" ? args[1] : undefined} />}
      <p className="note head-row">
        <span>Model estimates, not certainties. Rules checked against the real 2024/25 and 2025/26 brackets.</span>
        <Info label="About the rules">Every figure is the share of {num(b.sims)} simulated seasons; the goals model
        and its walk-forward test are in <a href="#methods">Methods</a>. The bracket follows UEFA's rules
        (league positions 1-8 to the round of 16, 9-24 to the play-offs, fixed paths, the better-placed club at home in
        the second leg), checked against the real 2024/25 and 2025/26 brackets.</Info>
      </p>
    </section>
  );
}

// ---------- 1. Odds by round ----------
function Odds({ b, absences }: { b: BracketData; absences?: WithAbsences }) {
  const [all, setAll] = useState(false);
  const hasAbs = !!absences && absences.players.some((p) => p.counted);
  const [showAbs, setShowAbs] = useState(true);
  type R = Exclude<keyof BracketTeam, "team">;
  /** The tested share, and under it the share with known absences where the two read differently. */
  const cell = (r: BracketTeam, k: R, strong = false) => {
    const t = share(r[k]), a = hasAbs && showAbs ? share(absences!.bracket[r.team][k]) : t;
    return (
      <td {...heat(r[k], `${strong ? "n strong" : "n"}${k === "win" && r.team === b.teams[0].team ? " top" : ""}`)}>
        {t}{a !== t && <span className="abs-val" title="With known absences (adjustment, not part of the tested model)">{a}</span>}
      </td>
    );
  };
  const rows = useMemo(() => (all ? b.teams : b.teams.filter((t) => t.r16 >= 0.005)), [b.teams, all]);
  const sort = useSort(rows, COLUMNS, "win");
  const [club, setClub] = useState(b.teams[0].team);
  const opp = b.opponents[club] ?? {};
  const t = b.teams.find((x) => x.team === club)!;
  const rounds: [keyof typeof opp, string, number][] = [
    ["po", "Knockout play-off", t.ko - t.top8], ["r16", "Round of 16", t.r16], ["qf", "Quarter-finals", t.qf],
    ["sf", "Semi-finals", t.sf], ["final", "Final", t.final],
  ];
  return (
    <>
      <h2 className="gap head-row">Chance of reaching each round
        <Info label="About the columns">"Knockouts" is a top-24 finish; "Top 8" goes straight to the round of 16 (the same runs as the Simulator).</Info></h2>
      {hasAbs && (
        <div className="controls" role="group" aria-label="Known absences">
          <button className="chip" aria-pressed={showAbs} onClick={() => setShowAbs((v) => !v)}>Show with known absences</button>
          {showAbs && <span className="muted small">Second figure, in orange: with known absences (adjustment, not part of the tested model), shown where it differs.</span>}
        </div>
      )}
      <Scroll>
        <table className="bk-odds">
          <thead><tr><SortHeaders columns={COLUMNS} {...sort} /></tr></thead>
          <tbody>
            {sort.sorted.map((r) => (
              <tr key={r.team}>
                <td className="team pin"><Club team={r.team} /></td>
                {cell(r, "ko")}{cell(r, "top8")}{cell(r, "r16")}
                {cell(r, "qf")}{cell(r, "sf")}{cell(r, "final")}
                {cell(r, "win", true)}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {!all && b.teams.length > rows.length && <p className="caption"><button className="linkish" onClick={() => setAll(true)}>Show all {b.teams.length} clubs</button></p>}

      <h2 className="gap head-row">Possible opponents
        <Info label="About opponents">Who a club meets depends on the final table and the draws. These are its most likely opponents in each round, as a share of the runs in which it gets there.</Info></h2>
      <div className="controls">
        <label className="small" htmlFor="bk-club">Club</label>
        <select id="bk-club" value={club} onChange={(e) => setClub(e.target.value)}>
          {b.teams.filter((x) => x.ko > 0).map((x) => <option key={x.team} value={x.team}>{x.team}</option>)}
        </select>
      </div>
      <table className="bk-opp">
        <thead><tr><th scope="col">Round</th><th className="n" scope="col">Gets there</th><th scope="col">Most likely opponents</th></tr></thead>
        <tbody>
          {rounds.filter(([k]) => opp[k]?.length).map(([k, label, p]) => (
            <tr key={k}>
              <td>{label}</td>
              <td className="n">{share(p)}</td>
              <td>{opp[k]!.map(([c, s]) => <span key={c} className="opp"><Club team={c} /> <span className="n">{share(s)}</span></span>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ---------- 2. Most likely bracket ----------
function Cand({ c, pos }: { c: SlotCandidate[] | undefined; pos: Record<string, number> }) {
  if (!c?.length) return <span className="bk-line muted">–</span>;
  const [[name, p], ...rest] = c;
  const alt = rest.filter(([, s]) => s >= 0.05).slice(0, 1);
  const at = (n: string) => (pos[n] ? <small className="muted">{pos[n]} </small> : null);
  return (
    <span className="bk-line">
      <span className="bk-name">{at(name)}<Kit team={name} /><a className="team" href={teamHref(name)}>{name}</a>
        {alt.map(([n2, s2]) => <small key={n2} className="muted"> or {n2} {share(s2)}</small>)}</span>
      <span className="n">{share(p)}</span>
    </span>
  );
}

function LikelyTie({ b, round, top, bottom, pos }: { b: BracketData; round: KnockoutRound; top: string; bottom: string; pos: Record<string, number> }) {
  const s = b.slots;
  const a = s[top]?.[0], c = s[bottom]?.[0];
  const legs = a && c && a[1] === 1 && c[1] === 1 ? legsBetween(b.legs, round, a[0], c[0]) : [];
  return (
    <div className="bk-tie">
      <Cand c={s[top]} pos={pos} />
      <Cand c={s[bottom]} pos={pos} />
      {legs.length > 0 && <small className="bk-legs muted">{legs.map(legText).join(" · ")}</small>}
    </div>
  );
}

function Likely({ b }: { b: BracketData }) {
  // league positions, shown before the clubs drawn from the table (play-offs and the round-of-16 seeds)
  const pos = Object.fromEntries(b.table.map((c, i) => [c, i + 1]));
  const posFor = (round: KnockoutRound) => (round === "Playoffs" || round === "Round of 16" ? pos : {});
  const T = (round: KnockoutRound, top: string, bottom: string) =>
    <LikelyTie key={top} b={b} round={round} top={top} bottom={bottom} pos={posFor(round)} />;
  const champ = b.slots.champion ?? [];
  return (
    <>
      <h2 className="gap head-row">The most likely bracket
        <Info label="About the most likely bracket">
        {b.league_complete
          ? "From the real final table. "
          : <>From the single most likely final table (positions shown before each club), with the knockouts played {num(b.sims)} times from there. </>}
        Each box shows the club found in that slot most often, and how often; where the draw decides between two
        clubs, both are shown. The top half is the side of the league winner's place. These slot figures assume that
        table, so they differ a little from the odds by round, which allow for every possible table.
        </Info></h2>
      {([0, 1] as const).map((h) => (
        <div className="bk-half" key={h}>
          <h3>{h === 0 ? "Top half · league winner's side" : "Bottom half · runner-up's side"}</h3>
          <div className="bk-cols">
            <div className="bk-col"><p className="bk-round">Knockout play-offs</p>
              {TREE_ORDER.map((k) => T("Playoffs", `po${h}${k}s`, `po${h}${k}u`))}</div>
            <div className="bk-col"><p className="bk-round">Round of 16</p>
              {TREE_ORDER.map((k) => T("Round of 16", `r16${h}${k}t`, `po${h}${k}w`))}</div>
            <div className="bk-col"><p className="bk-round">Quarter-finals</p>
              {QF_PATHS.map(([k1, k2]) => T("Quarterfinals", `r16${h}${k1}w`, `r16${h}${k2}w`))}</div>
            <div className="bk-col"><p className="bk-round">Semi-finals</p>
              {T("Semifinals", `qf${h}0w`, `qf${h}1w`)}</div>
          </div>
        </div>
      ))}
      <div className="bk-half">
        <h3>Final, {b.final_venue.stadium}</h3>
        <div className="bk-final">
          {T("Final", "sf0w", "sf1w")}
          {champ.length > 0 && (
            <div className="bk-champ">
              <p className="bk-round">Champions</p>
              <p><a className="team display" href={teamHref(champ[0][0])}>{champ[0][0]}</a> <span className="strong">{share(champ[0][1])}</span></p>
              {champ.slice(1, 3).map(([c, p]) => <p key={c} className="small muted">or {c} {share(p)}</p>)}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ---------- 3. Make your own ----------
function initial(b: BracketData, code: string | undefined) {
  const allowed = (n: number) => b.draws === null || b.draws.includes(n);
  const fresh = { table: b.table, drawN: b.draws?.[0] ?? 0, picks: {} as Record<string, string>, from: "new" as "new" | "shared" | "saved" };
  if (code) {
    const d = decodeBracket(b, code);
    if (d) return { ...d, from: "shared" as const };
  }
  try {
    const saved = localStorage.getItem(STORE);
    const d = saved ? decodeBracket(b, saved) : null;
    // A saved bracket from before the table or the draw changed starts again.
    if (d && d.table.join() === b.table.join() && allowed(d.drawN)) return { ...d, from: "saved" as const };
  } catch { /* storage blocked: start fresh */ }
  return fresh;
}

function Mine({ b, code }: { b: BracketData; code?: string }) {
  const [state, setState] = useState(() => initial(b, code));
  const { table, drawN, picks, from } = state;
  const draw = useMemo(() => decodeDraw(drawN), [drawN]);
  const ties = useMemo(() => buildTies(b, table, draw, picks), [b, table, draw, picks]);
  const link = encodeBracket(b, table, drawN, ties);
  useEffect(() => {
    history.replaceState(null, "", `#bracket/mine/${link}`);
    if (from !== "shared") try { localStorage.setItem(STORE, link); } catch { /* storage full or blocked */ }
  }, [link, from]);

  const pick = (t: Tie, club: string | null) => {
    if (!club || t.locked) return;
    setState((s) => ({ ...s, picks: { ...s.picks, [t.id]: club } }));
  };
  const favourites = () => setState((s) => {
    const p = { ...s.picks };
    // tie by tie, since each round's clubs come from the picks before it
    for (let i = 0; i < 23; i++) {
      const t = buildTies(b, s.table, draw, p)[i];
      if (!t.winner && t.clubA && t.clubB && t.pA !== null) p[t.id] = t.pA >= 0.5 ? t.clubA : t.clubB;
    }
    return { ...s, picks: p };
  });
  const canRedraw = b.draws === null || b.draws.length > 1;
  const redraw = () => setState((s) => {
    const options = b.draws ?? Array.from({ length: DRAW_COUNT }, (_, i) => i);
    const others = options.filter((n) => n !== s.drawN);
    return { ...s, drawN: others[Math.floor(Math.random() * others.length)] ?? s.drawN, from: s.from === "shared" ? "new" : s.from };
  });
  const startOwn = () => setState({ table: b.table, drawN: b.draws?.[0] ?? 0, picks: {}, from: "new" });

  const picked = ties.filter((t) => t.winner !== null);
  const complete = picked.length === ties.length;
  const chance = picked.reduce((p, t) => p * (pickChance(t) ?? 1), 1);
  const bold = picked.filter((t) => !t.locked).map((t) => ({ t, p: pickChance(t)! })).sort((x, y) => x.p - y.p)[0];
  const champion = ties[ties.length - 1].winner;
  // Easter egg: a short burst in the champion's kit colours when the last tie is picked (not on a bracket that loads complete).
  const wasComplete = useRef(complete);
  const [party, setParty] = useState(false);
  useEffect(() => {
    if (complete && !wasComplete.current) { setParty(true); const t = setTimeout(() => setParty(false), 1600); wasComplete.current = complete; return () => clearTimeout(t); }
    wasComplete.current = complete;
  }, [complete]);
  const loser = (t: Tie) => (t.winner === t.clubA ? t.clubB : t.clubA);
  const boldWords = bold ? `${bold.t.winner} over ${loser(bold.t)}, ${ROUND_LABEL[bold.t.round].toLowerCase()}` : "";
  const boldText = bold ? `${bold.t.winner} over ${loser(bold.t)} (${pct(bold.p)}, ${ROUND_LABEL[bold.t.round].toLowerCase()})` : "";

  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { /* no clipboard: the address bar holds the link */ }
  };
  const byId = Object.fromEntries(ties.map((t) => [t.id, t]));
  const pos = Object.fromEntries(table.map((c, i) => [c, i + 1]));
  const card = async () => {
    if (!complete || !champion) return;
    const w = (id: string) => byId[id].winner ?? "–";
    const qf = [0, 1].flatMap((h) => QF_PATHS.flatMap(([k1, k2]) => [w(`r16${h}${k1}`), w(`r16${h}${k2}`)]));
    setBusy(true);
    try {
      await downloadBracketCard({
        kicker: "My 2026/27 Champions League bracket",
        headline: `${champion} win it all in my bracket`,
        rounds: [
          { label: "Quarter-finals", clubs: qf },
          { label: "Semi-finals", clubs: ["qf00", "qf01", "qf10", "qf11"].map(w) },
          { label: "Final", clubs: ["sf0", "sf1"].map(w) },
          { label: "Winners", clubs: [champion] },
        ],
        line: `Chance it all comes true: ${oneIn(chance)} (model estimate)${bold ? ` · Boldest pick: ${boldText}` : ""}`,
        sample: b.league_complete ? "Real league table" : "Most likely league table, one possible draw",
        date: `Data to ${fmtDate(b.after)}`,
        file: `bracket-${champion}`,
      });
    } finally { setBusy(false); }
  };

  const half = (h: 0 | 1) => (
    <div className="bk-half" key={h}>
      <h3>{h === 0 ? "Top half · league winner's side" : "Bottom half · runner-up's side"}</h3>
      <div className="bk-cols">
        <div className="bk-col"><p className="bk-round">Knockout play-offs</p>
          {TREE_ORDER.map((k) => <PickTie key={k} t={byId[`po${h}${k}`]} pick={pick} pos={pos} />)}</div>
        <div className="bk-col"><p className="bk-round">Round of 16</p>
          {TREE_ORDER.map((k) => <PickTie key={k} t={byId[`r16${h}${k}`]} pick={pick} pos={pos} />)}</div>
        <div className="bk-col"><p className="bk-round">Quarter-finals</p>
          {[0, 1].map((j) => <PickTie key={j} t={byId[`qf${h}${j}`]} pick={pick} pos={pos} />)}</div>
        <div className="bk-col"><p className="bk-round">Semi-finals</p><PickTie t={byId[`sf${h}`]} pick={pick} pos={pos} /></div>
      </div>
    </div>
  );

  return (
    <>
      <h2 className="gap head-row">{from === "shared" ? "A shared bracket" : "Pick every tie"}
        <Info label="About your bracket">
        {b.league_complete ? "The real league table. " : "The positions are the single most likely final table. "}
        {b.draws === null
          ? "The draws are not made yet, so this uses one possible draw; try another to see a different path. "
          : b.draws.length > 1 ? "The pairings made so far are real; the rest of the draw is one possibility. " : "All the pairings are real. "}
        Each club shows the model's chance of winning that tie. Ties already played are filled in with the real winner.
        </Info></h2>
      {from === "shared" && <p className="small"><button className="chip" onClick={startOwn}>Make your own instead</button></p>}
      <div className="figs bk-figs">
        <div className="fig"><b className={champion ? "accent" : "pending"}>{champion ?? "Not picked"}</b><span>{from === "shared" ? "Champions in this bracket" : "Your champions"}</span></div>
        <div className="fig"><b className={complete ? "" : "pending"}>{complete ? oneIn(chance) : `${picked.length} of ${ties.length}`}</b>
          <span>{complete ? "Chance it comes true (model estimate)" : "Ties picked"}</span></div>
        <div className="fig"><b className={bold ? "support" : "pending"}>{bold ? pct(bold.p) : "–"}</b>
          <span>{bold ? <><span className="pill bold-pick">Boldest pick</span> {boldWords}</> : "Boldest pick"}</span></div>
      </div>
      <div className="share" role="group" aria-label="Your bracket">
        <button className="chip" onClick={favourites}>Fill with favourites</button>
        <button className="chip" onClick={() => setState((s) => ({ ...s, picks: {} }))}>Clear picks</button>
        {canRedraw && <button className="chip" onClick={redraw}>Try another draw</button>}
        <button className="chip" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>
        <button className="chip" onClick={card} disabled={!complete || busy} title={complete ? undefined : "Pick every tie first"}>
          {busy ? "Drawing…" : "Download image"}
        </button>
      </div>
      {party && champion && (
        <div className="celebrate" role="status" style={kitVars(champion)}>
          <span className="burst" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => {
            const t = Math.PI * (0.1 + 0.8 * (i / 11)), r = 110 + (i % 3) * 30;
            return <i key={i} style={{ "--bx": `${Math.round(-Math.cos(t) * r)}px`, "--by": `${Math.round(-Math.sin(t) * r)}px` } as React.CSSProperties} />;
          })}</span>
          <b>Bracket complete</b> <Kit team={champion} />{champion}
        </div>
      )}
      {half(0)}
      {half(1)}
      <div className="bk-half">
        <h3>Final, {b.final_venue.stadium}</h3>
        <div className="bk-final"><PickTie t={byId.final} pick={pick} pos={pos} /></div>
      </div>
    </>
  );
}

function PickTie({ t, pick, pos }: { t: Tie; pick: (t: Tie, club: string | null) => void; pos: Record<string, number> }) {
  const showPos = t.round === "Playoffs" || t.round === "Round of 16";
  const side = (club: string | null, p: number | null, placeholder: string) => (
    <button className="bk-pick" aria-pressed={club !== null && t.winner === club} disabled={!club || t.locked}
      onClick={() => pick(t, club)}>
      <span className="bk-name">{club && showPos && pos[club] ? <small className="bk-pos">{pos[club]} </small> : null}{club && <Kit team={club} />}{club ?? <span className="muted">{placeholder}</span>}</span>
      <span className="n">{p === null ? "" : pct(p)}</span>
    </button>
  );
  const before = t.round === "Round of 16" ? "Play-off winner" : "Winner of the tie before";
  return (
    <div className={`bk-tie${t.locked ? " locked" : ""}`}>
      {side(t.clubB, t.pA === null ? null : 1 - t.pA, before)}
      {side(t.clubA, t.pA, before)}
      {t.locked && <small className="muted bk-legs">Played: {t.winner} went through</small>}
    </div>
  );
}
