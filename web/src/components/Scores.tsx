import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { Rk } from "./ui";
import { CREATIVE_NOTE, GROUP_PLURAL, likely, likelyTip, noOverall, pctOrd, population, scoreItems } from "./ratingUtil";

/**
 * A player's composite scores (and, for midfielders, assists per 90) as percentiles:
 * "6th percentile · likely between 1st and 12th · among 135 midfielders", the 90% detail in a tooltip.
 * `note` false where the page shows the creative-play note once for two players (Compare).
 */
export function Scores({ data, p, group, note = true }: { data: PlayerRatings; p: RatedPlayer; group: PosGroup; note?: boolean }) {
  const n = population(data, group).length;
  const items = scoreItems(data, p, group);
  return (
    <div className="scores">
      {items.map((s) => (
        <div key={s.key} className="score">
          <p className="score-name">{s.name}{s.stats && <span className="muted"> ({s.stats})</span>}</p>
          <p className="score-val">
            <b>{s.value == null ? "–" : pctOrd(s.value)}</b>{s.value != null && <Rk v={s.value}>percentile</Rk>}
            {s.range && <span className="likely" title={likelyTip(p.ci?.matches, data.source)}>{likely(s.range).replace("between ", "").replace(" and ", "–").replace(/the (bottom|top)/g, "$1")}</span>}
            <span>of {n} {GROUP_PLURAL[group]}</span>
          </p>
        </div>
      ))}
      {note && noOverall(data, group) && <p className="note score-note">{CREATIVE_NOTE}</p>}
    </div>
  );
}
