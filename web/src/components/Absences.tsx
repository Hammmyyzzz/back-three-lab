import type { WithAbsences } from "../types";
import { fmtDate, pct, safeUrl } from "../data";
import { DataCredit } from "./DataCredit";
import { href } from "../paths";

const ROUND_NAME: Record<string, string> = {
  Playoffs: "play-offs", "Round of 16": "round of 16", Quarterfinals: "quarter-finals", Semifinals: "semi-finals", Final: "final",
};

/** One line of the side-by-side table: the tested figure and the one with known absences. */
export interface AbsenceRow { key: string; what: string; tested: string; adjusted: string }

/** Clubs with a listed absence, then any other club whose figure moves by at least `min`, biggest move first. */
export function absenceClubs(w: WithAbsences, change: (team: string) => number, min: number, clubs: string[]): string[] {
  const own = [...new Set(w.players.filter((p) => p.counted).map((p) => p.team))];
  const others = clubs.filter((c) => !own.includes(c) && Math.abs(change(c)) >= min)
    .sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)));
  return [...own, ...others];
}

/** Who is missing and how the known-absences figures are made (simulate.py `with_absences`). The Simulator and
 *  Bracket show those figures as their main column with the tested ones beside them (spec round 5 B4), so `rows`
 *  (a tested → adjusted table) is optional. */
export function Absences({ w, rows = [], runs, minNote }: { w: WithAbsences; rows?: AbsenceRow[]; runs: string; minNote: string }) {
  if (!w.players.length) return null;
  return (
    <aside className="availability" aria-label="With known absences">
      <h2>Known absences</h2>
      <p className="muted small">
        The same {runs} again, with every listed absence applied to each match inside it ({w.matches_adjusted} of the
        remaining league-phase matches, plus every knockout match the player would miss). This is an adjustment,
        not part of the tested model: there is no injury history to test it on. {w.method}
      </p>
      {rows.length > 0 && <table className="absence-table">
        <thead>
          <tr><th scope="col"></th>
            <th scope="col" className="n">Model (tested) → With known absences <span className="muted">(adjustment, not part of the tested model)</span></th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.what}</th>
              <td className="n" aria-label={`${r.tested} in the tested model, ${r.adjusted} with known absences`}>
                {r.tested} → <strong>{r.adjusted}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>}
      <p className="small muted">{minNote}</p>
      <ul className="small">
        {w.players.map((p) => {
          const url = safeUrl(p.source_url);
          return (
            <li key={`${p.team}|${p.player}`}>
              <strong>{p.player}</strong> ({p.team}) · {p.status}, {p.injury}
              {p.injury_date !== "unknown" && ` (${fmtDate(p.injury_date)})`}
              {!p.in_player_data ? " · not in our player data, so not counted" : !p.counted && " · shown, not counted"} · out from Matchday {p.from_matchday}
              {p.out_until === "unknown" ? ", return unknown" : p.out_until ? `, expected out until ${fmtDate(p.out_until)}` : " only"}
              {p.in_player_data && <>{" · "}{p.goals + p.assists} goals + assists ({pct(p.attack_share, 1)} of {p.team}’s)</>}
              {p.defender && <>, {pct(p.defence_share, 1)} of its defender and goalkeeper minutes</>}
              {p.counted && p.attack_share === 0 && p.defence_share === 0 && <> (so the adjustment changes nothing for him)</>}
              {url && <> · <a href={url} target="_blank" rel="noopener noreferrer">source</a></>}
              {safeUrl(p.source_url_2) && <> · <a href={safeUrl(p.source_url_2)} target="_blank" rel="noopener noreferrer">second source</a></>}
              <span className="muted"> · checked {fmtDate(p.date_checked)}</span>
            </li>
          );
        })}
      </ul>
      <p className="small muted">
        Return dates are estimates from the linked reports. Each knockout leg is dated by the last day of its window
        in UEFA’s calendar ({Object.entries(w.ko_dates).map(([r, d]) => `${ROUND_NAME[r] ?? r} ${d.map(fmtDate).join(" and ")}`).join("; ")}).
        Player shares use this season’s Champions League goals and assists only. <a href={href("methods")}>Methods</a> explains it.
      </p>
      <DataCredit source={w.stats_source.startsWith("Sportmonks") ? "Sportmonks" : "FBref"} />
    </aside>
  );
}
