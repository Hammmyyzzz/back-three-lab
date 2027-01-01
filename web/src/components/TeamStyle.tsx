import { useState } from "react";
import type { Season, TeamStyle as Style } from "../types";
import { DataCredit } from "./DataCredit";
import { Info } from "./ui";

/** What each figure means at the top of its scale, in plain words, for the sentence under the heading. */
const HIGH: Record<string, string> = {
  ball_share: "keeps the ball", press: "presses hard", direct: "plays long", forward: "passes forward",
  loss: "gives the ball away", crosses: "crosses a lot", shots_for: "shoots a lot", shots_against: "lets opponents shoot",
};
const LOW: Record<string, string> = {
  ball_share: "lets opponents have the ball", press: "sits off", direct: "plays short", forward: "is patient in possession",
  loss: "keeps the ball safe", crosses: "rarely crosses", shots_for: "shoots little", shots_against: "keeps shots down",
};

/** A club's style, season by season: each figure as a rate with its place among the season's 36 clubs. */
export function TeamStyle({ style, team }: { style: Style | undefined; team: string }) {
  const seasons = (Object.keys(style?.seasons ?? {}) as Season[]).filter((s) => style!.seasons[s]?.[team]).sort();
  const [pick, setPick] = useState<Season | null>(null);
  if (!style || !seasons.length) return null;
  const season = pick && seasons.includes(pick) ? pick : seasons[seasons.length - 1];
  const row = style.seasons[season]![team];
  const n = Object.keys(style.seasons[season]!).length;
  const keys = Object.keys(style.stats);
  // The two or three clearest traits: the figures furthest from the middle of the table.
  const traits = keys.map((k) => ({ k, p: row.stats[k]?.pct })).filter((x): x is { k: string; p: number } => x.p != null && Math.abs(x.p - 50) >= 30)
    .sort((a, b) => Math.abs(b.p - 50) - Math.abs(a.p - 50)).slice(0, 3).map(({ k, p }) => (p >= 50 ? HIGH[k] : LOW[k]));
  const live = style.through?.season === season;
  return (
    <section>
      <h2 className="section-rule head-row">How they play
        <Info label="About the style figures">From {style.source} per-match statistics, summed over the club's players in each Champions League
          {" "}match of the season{live && style.through ? `, through ${style.through.label}` : ""}. Each figure is a rate or a per-match average, with the
          {" "}club's place out of 100 among the season's {n} clubs (100: the most of it). Passes allowed per defensive action counts the opponent's
          {" "}passes over the whole pitch for each tackle, interception or foul, so it is a rough guide to pressing, not PPDA, which needs
          {" "}where on the pitch each pass was made. Share of the passes stands in for possession.</Info></h2>
      {seasons.length > 1 && (
        <div className="controls" role="group" aria-label="Season">
          {seasons.map((s) => <button key={s} className="chip" aria-pressed={s === season} onClick={() => setPick(s)}>{s}</button>)}
        </div>
      )}
      {traits.length > 0 && <p className="lede">{season}: {team} {traits.length > 1 ? `${traits.slice(0, -1).join(", ")} and ${traits[traits.length - 1]}` : traits[0]}.</p>}
      <div className="style-rows" role="table" aria-label={`${team}, ${season} style, place out of 100 among ${n} clubs`}>
        {keys.map((k) => {
          const st = style.stats[k], f = row.stats[k];
          const v = f?.v, p = f?.pct;
          return (
            <div key={k} className="style-row" role="row" title={st.note}>
              <span role="cell" className="style-label">{st.label}{st.lower_is_more && <small className="muted"> fewer = more pressing</small>}</span>
              <span role="cell" className="style-val">{v == null ? "–" : k === "ball_share" ? `${v.toFixed(1)}%` : v.toFixed(1)} <small className="muted">{k === "ball_share" ? "" : st.unit}</small></span>
              <span role="cell" className="style-meter" aria-label={p == null ? "no figure" : `${Math.round(p)} of 100`}><i style={{ width: `${p ?? 0}%` }} /></span>
              <span role="cell" className="style-pct">{p == null ? "–" : Math.round(p)}</span>
            </div>
          );
        })}
      </div>
      <p className="note">The bar is the club's place out of 100 among the season's {n} clubs: full means the most of it{live ? `; ${season} runs through ${style.through?.label}` : ""}.</p>
      <DataCredit source={style.source} />
    </section>
  );
}
