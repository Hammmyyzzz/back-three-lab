import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { jobLabel } from "./ratingUtil";

/** A role rating's jobs (Sportmonks roles): each 0 to 100 among the role, with its 90% range. */
export function Jobs({ data, p, group }: { data: PlayerRatings; p: RatedPlayer; group: PosGroup }) {
  const keys = Object.keys(data.scores?.[group] ?? {});
  if (!keys.length) return null;
  return (
    <dl className="jobs" aria-label="The rating's parts, 0 to 100 among the role">
      {keys.map((s) => {
        const v = p.groups[group]?.scores?.[s], ci = p.ci?.scores?.[group]?.[s];
        return (
          <div key={s} title={ci ? `90% range ${Math.round(ci[0])}–${Math.round(ci[1])}` : undefined}>
            <dt>{jobLabel(data, group, s)}</dt>
            <dd><b>{v == null ? "–" : Math.round(v)}</b>{ci && <small>{Math.round(ci[0])}–{Math.round(ci[1])}</small>}</dd>
          </div>
        );
      })}
    </dl>
  );
}
