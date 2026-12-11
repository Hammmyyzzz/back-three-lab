import { useState } from "react";
import type { Match, Season, Upcoming } from "../types";
import { fmtDate, oddsLine, safeUrl, teamHref, upsetText } from "../data";

const SEASONS = ["All", "2026/27", "2025/26", "2024/25"] as const;
const STAGES = ["All", "League phase", "Knockout play-offs", "Round of 16", "Quarter-finals", "Semi-finals", "Final"] as const;
const PAGE = 40;
const pc = (v: number) => `${Math.round(v * 100)}%`;

function decided(m: Match) {
  if (m.decided === "FT") return m.ht ? `HT ${m.ht}` : "Full time";
  if (m.decided === "AET") return "After extra time";
  return `Pens ${m.decided.split(" ")[1]}`;
}

export function Matches({ matches, upcoming }: { matches: Match[]; upcoming: Upcoming[] }) {
  const [q, setQ] = useState("");
  const [season, setSeason] = useState<(typeof SEASONS)[number]>("All");
  const [stage, setStage] = useState<(typeof STAGES)[number]>("All");
  const [upsets, setUpsets] = useState(false);
  // Results or the fixtures still to play: two views, chosen by the buttons above the filters.
  const [isUpcoming, setIsUpcoming] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const reset = () => setShown(PAGE);
  const needle = q.trim().toLowerCase();
  const hit = (home: string, away: string) => !needle || home.toLowerCase().includes(needle) || away.toLowerCase().includes(needle);

  const list = matches.filter((m) => (season === "All" || m.season === (season as Season)) && (stage === "All" || m.stage === stage)
    && (!upsets || m.upset) && hit(m.home, m.away)).reverse();
  const fixtures = upcoming.filter((u) => hit(u.home, u.away));

  return (
    <section>
      <p className="kicker">Matches</p>
      <h1>{matches.length} results, {matches.filter((m) => m.upset).length} of them upsets</h1>
      <p className="lede">Every result, how it was decided and the model’s chances for each side before kick-off, with a highlights search for each. A result is an upset when the winner had less than a 1‑in‑5 chance before kick-off, at home or away; draws, including ties settled on penalties, are never upsets. Choose Fixtures to come for forecasts of the remaining 2026/27 matches.</p>
      <div className="controls" role="group" aria-label="Results or fixtures">
        <button className="chip" aria-pressed={!isUpcoming} onClick={() => { setIsUpcoming(false); reset(); }}>Results</button>
        <button className="chip" aria-pressed={isUpcoming} onClick={() => { setIsUpcoming(true); reset(); }}>Fixtures to come ({upcoming.length})</button>
      </div>
      <div className="controls">
        <input type="search" placeholder="Search a club" aria-label="Search a club" value={q} onChange={(e) => { setQ(e.target.value); reset(); }} />
        {!isUpcoming && (
          <>
            <select value={season} onChange={(e) => { setSeason(e.target.value as typeof season); reset(); }} aria-label="Season">
              {SEASONS.map((s) => <option key={s} value={s}>{s === "All" ? "All seasons" : s}</option>)}
            </select>
            <select value={stage} onChange={(e) => { setStage(e.target.value as typeof stage); reset(); }} aria-label="Stage">
              {STAGES.map((s) => <option key={s} value={s}>{s === "All" ? "All stages" : s}</option>)}
            </select>
            <button className="chip" aria-pressed={upsets} onClick={() => { setUpsets(!upsets); reset(); }}>Upsets only</button>
          </>
        )}
      </div>

      {isUpcoming ? (
        fixtures.length ? fixtures.map((u) => (
          <div className="mr" key={`${u.date}${u.home}`}>
            <div className="meta">{fmtDate(u.date)}<br />{u.round}</div>
            <div className="h"><a href={teamHref(u.home)}>{u.home}</a></div>
            <div className="sc mute-sc" title="The model's most likely score, not a result"><small>likely</small>{u.likely.replace("-", "–")}</div>
            <div className="a"><a href={teamHref(u.away)}>{u.away}</a></div>
            <div className="pc">
              <div className="pb"><i style={{ width: pc(u.p_home) }} /></div>
              <div className="pt">{oddsLine(u.home, u.away, u.p_home, u.p_draw, u.p_away)}</div>
            </div>
            <div className="lk pt" title="Goals the model expects each side to score; not shot-based xG">Expected goals {u.xg_home.toFixed(1)}–{u.xg_away.toFixed(1)}</div>
          </div>
        )) : <p className="note">{upcoming.length ? "No fixtures fit that search." : "No fixtures left to play."}</p>
      ) : list.length ? (
        <>
          {list.slice(0, shown).map((m) => { const up = upsetText(m); return (
            <div className="mr" key={`${m.date}${m.home}${m.away}`}>
              <div className="meta">{fmtDate(m.date)}<br />{m.stage === "League phase" ? m.round : m.stage}</div>
              <div className="h"><a href={teamHref(m.home)}>{m.home}</a></div>
              <div className="sc">{m.hg}–{m.ag}</div>
              <div className="a"><a href={teamHref(m.away)}>{m.away}</a></div>
              <div className="pc">
                <div className="pb"><i style={{ width: m.pre ? pc(m.pre.p_home) : 0 }} /></div>
                <div className="pt">{m.pre ? oddsLine(m.home, m.away, m.pre.p_home, m.pre.p_draw, m.pre.p_away) : "No forecast"} · {decided(m)}</div>
                {up && <div className="up-tag">{up}</div>}
              </div>
              <div className="lk"><a href={safeUrl(m.highlights)} target="_blank" rel="noopener noreferrer">Highlights ↗</a></div>
            </div>
          ); })}
          {list.length > shown && <button className="chip more" onClick={() => setShown(shown + PAGE)}>Show {PAGE} more</button>}
        </>
      ) : <p className="note">No matches fit those filters.</p>}
    </section>
  );
}
