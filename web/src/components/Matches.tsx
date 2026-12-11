import { useState } from "react";
import type { Match, Season, Upcoming } from "../types";
import { FixtureRow, ResultRow } from "./MatchRow";
import { HeroNum, Info, PageHead } from "./ui";

const SEASONS = ["All", "2026/27", "2025/26", "2024/25"] as const;
const STAGES = ["All", "League phase", "Knockout play-offs", "Round of 16", "Quarter-finals", "Semi-finals", "Final"] as const;
const PAGE = 40;

export function Matches({ matches, upcoming }: { matches: Match[]; upcoming: Upcoming[] }) {
  const [q, setQ] = useState("");
  // Opens on this season's results, latest matchday first (spec round 5 C4).
  const [season, setSeason] = useState<(typeof SEASONS)[number]>("2026/27");
  const [stage, setStage] = useState<(typeof STAGES)[number]>("All");
  const [upsets, setUpsets] = useState(false);
  // Results or the fixtures still to play: two views, chosen by the buttons above the filters.
  const [isUpcoming, setIsUpcoming] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const reset = () => setShown(PAGE);
  const needle = q.trim().toLowerCase();
  const hit = (home: string, away: string) => !needle || home.toLowerCase().includes(needle) || away.toLowerCase().includes(needle);

  const list = matches.filter((m) => (season === "All" || m.season === (season as Season)) && (stage === "All" || m.stage === stage)
    && (!upsets || m.upset) && hit(m.home, m.away)).reverse()
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));   // stable: same-day order stays reversed
  const fixtures = upcoming.filter((u) => hit(u.home, u.away));

  return (
    <section>
      <PageHead num={<HeroNum tone="accent" value={matches.filter((m) => m.upset).length} label={`Upsets in ${matches.length} results`} />}>
      <h1>Every result, every upset</h1>
      <p className="lede head-row">Every result with the model’s pre-match chances. Upset: the winner had under 1‑in‑5.
        <Info label="About upsets and the bar">
          The bar and the three figures under it are the home win, draw and away win chances before kick-off; the one that
          happened is highlighted. A result is an upset when the winner had less than a
          1‑in‑5 chance before kick-off, at home or away; draws, including ties settled on penalties, are never upsets. The play
          button opens a YouTube highlights search. Choose Fixtures to come for forecasts of the remaining 2026/27 matches.
        </Info>
      </p>
      </PageHead>
      <div className="controls" role="group" aria-label="Results or fixtures">
        <button className="chip" aria-pressed={!isUpcoming} onClick={() => { setIsUpcoming(false); reset(); }}>Results</button>
        <button className="chip" aria-pressed={isUpcoming} onClick={() => { setIsUpcoming(true); reset(); }}>Fixtures ({upcoming.length})</button>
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
            <button className="chip" aria-pressed={upsets} onClick={() => { setUpsets(!upsets); reset(); }}>Upsets</button>
          </>
        )}
      </div>

      {isUpcoming ? (
        fixtures.length ? <div className="swap">{fixtures.map((u) => <FixtureRow key={`${u.date}${u.home}`} u={u} />)}</div> : <p className="note">{upcoming.length ? "No fixtures fit that search." : "No fixtures left to play."}</p>
      ) : list.length ? (
        <>
          <div className="swap" key={`${season}|${stage}|${upsets}`}>{list.slice(0, shown).map((m) => <ResultRow key={`${m.date}${m.home}${m.away}`} m={m} />)}</div>
          {list.length > shown && <button className="chip more" onClick={() => setShown(shown + PAGE)}>Show {PAGE} more</button>}
        </>
      ) : <p className="note">No matches fit those filters.</p>}
    </section>
  );
}
