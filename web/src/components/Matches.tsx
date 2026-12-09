import { useState } from "react";
import type { Match, Season, Upcoming } from "../types";
import { fmtDate } from "../data";

const SEASONS = ["All", "2026/27", "2025/26", "2024/25", "Upcoming"] as const;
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
  const [shown, setShown] = useState(PAGE);
  const reset = () => setShown(PAGE);
  const needle = q.trim().toLowerCase();
  const hit = (home: string, away: string) => !needle || home.toLowerCase().includes(needle) || away.toLowerCase().includes(needle);

  const list = matches.filter((m) => (season === "All" || m.season === (season as Season)) && (stage === "All" || m.stage === stage)
    && (!upsets || m.upset) && hit(m.home, m.away)).reverse();
  const isUpcoming = season === "Upcoming";
  const fixtures = upcoming.filter((u) => hit(u.home, u.away));

  return (
    <section>
      <h2>Match log</h2>
      <p className="lede">Every result with how it was decided and what the model gave the home side before kick-off; coral marks an upset and every match links to a highlights search. Switch to Upcoming for the model’s forecast of each remaining 2026/27 fixture.</p>
      <div className="controls">
        <input type="search" placeholder="Search a club" aria-label="Search a club" value={q} onChange={(e) => { setQ(e.target.value); reset(); }} />
        <select value={season} onChange={(e) => { setSeason(e.target.value as typeof season); reset(); }} aria-label="Season">
          {SEASONS.map((s) => <option key={s} value={s}>{s === "All" ? "All seasons" : s}</option>)}
        </select>
        {!isUpcoming && (
          <>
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
            <div className="h">{u.home}</div>
            <div className="sc mute-sc" title="Most likely score">{u.likely.replace("-", "–")}</div>
            <div className="a">{u.away}</div>
            <div className="pc">
              <div className="pb"><i style={{ width: pc(u.p_home) }} /></div>
              <div className="pt">{pc(u.p_home)} · draw {pc(u.p_draw)} · {pc(u.p_away)}</div>
            </div>
            <div className="lk pt">xG {u.xg_home.toFixed(1)}–{u.xg_away.toFixed(1)}</div>
          </div>
        )) : <p className="note">{upcoming.length ? "No fixtures fit that search." : "No fixtures left to play."}</p>
      ) : list.length ? (
        <>
          {list.slice(0, shown).map((m) => (
            <div className="mr" key={`${m.date}${m.home}${m.away}`}>
              <div className="meta">{fmtDate(m.date)}<br />{m.stage === "League phase" ? m.round : m.stage}</div>
              <div className="h">{m.home}</div>
              <div className="sc">{m.hg}–{m.ag}</div>
              <div className="a">{m.away}</div>
              <div className="pc">
                <div className="pb"><i style={{ width: pc(m.p_home_win) }} /></div>
                <div className="pt">Home win {pc(m.p_home_win)} · {decided(m)}{m.upset && <> · <span className="up">Upset</span></>}</div>
              </div>
              <div className="lk"><a href={m.highlights} target="_blank" rel="noopener noreferrer">Highlights ↗</a></div>
            </div>
          ))}
          {list.length > shown && <button className="chip more" onClick={() => setShown(shown + PAGE)}>Show {PAGE} more</button>}
        </>
      ) : <p className="note">No matches fit those filters.</p>}
    </section>
  );
}
