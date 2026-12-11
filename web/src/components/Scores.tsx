import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { CREATIVE_NOTE, GROUP_PLURAL, likelyTip, rangeEnd, noOverall, pctOrd, population, scoreItems } from "./ratingUtil";

/**
 * A player's composite scores (and, for midfielders, assists per 90) as percentiles:
 * "Out of 100, against 135 midfielders" once, then each score as "6" with "1–12 likely" under it (the 90% detail in a tooltip).
 * `note` false where the page shows the creative-play note once for two players (Compare).
 */
export function Scores({ data, p, group, note = true }: { data: PlayerRatings; p: RatedPlayer; group: PosGroup; note?: boolean }) {
  const n = population(data, group).length;
  const items = scoreItems(data, p, group);
  return (
    <div className="scores">
      <p className="score-of">Out of 100, against {n} {GROUP_PLURAL[group]}</p>
      {items.map((s) => (
        <div key={s.key} className="score">
          <p className="score-name">{s.name}{s.stats && <span className="muted"> ({s.stats})</span>}</p>
          <p className="score-val">
            <b>{s.value == null ? "–" : pctOrd(s.value)}</b>
            {s.range && <small className="likely" title={likelyTip(p.ci?.matches, data.source)}>{rangeEnd(s.range[0]).replace("the ", "")}–{rangeEnd(s.range[1]).replace("the ", "")} likely</small>}
          </p>
        </div>
      ))}
      {note && noOverall(data, group) && <p className="note score-note">{CREATIVE_NOTE}</p>}
    </div>
  );
}
