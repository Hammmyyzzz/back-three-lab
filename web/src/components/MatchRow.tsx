import type { Match, Upcoming } from "../types";
import { chancePct, fmtDate, oddsLine, safeUrl, teamHref, upsetText } from "../data";
import { Kit, PlayIcon } from "./ui";

const short = (d: string) => fmtDate(d).replace(/ \d{4}$/, "");
const stageShort = (m: { stage?: string; round: string }) =>
  (!m.stage || m.stage === "League phase" ? m.round.replace("Matchday ", "MD") : m.stage);

/** How a result was settled, under the score: half-time score, "AET" or the shoot-out. */
function decided(m: Match) {
  if (m.decided === "FT") return m.ht ? `HT ${m.ht}` : "FT";
  if (m.decided === "AET") return "AET";
  return `Pens ${m.decided.split(" ")[1]}`;
}

function Side({ team, home, self, cls }: { team: string; home: boolean; self?: string; cls?: string }) {
  const name = team === self ? <span>{team}</span> : <a href={teamHref(team)}>{team}</a>;
  return <div className={`${home ? "h" : "a"}${cls ? ` ${cls}` : ""}`}>{home ? <>{name}<Kit team={team} /></> : <><Kit team={team} />{name}</>}</div>;
}

/** Win-chance bar: home, draw, away, with the figures under it. */
function Chance({ home, away, ph, pd, pa }: { home: string; away: string; ph: number; pd: number; pa: number }) {
  const w = (v: number) => ({ width: `${(v * 100).toFixed(1)}%` });
  return (
    <div className="pc" role="img" aria-label={oddsLine(home, away, ph, pd, pa)} title={oddsLine(home, away, ph, pd, pa)}>
      <div className="pb"><i className="ph" style={w(ph)} /><i style={w(pd)} /><i className="pa" style={w(pa)} /></div>
      <div className="pt" aria-hidden="true"><span>{chancePct(ph)}</span><span>{chancePct(pd)}</span><span>{chancePct(pa)}</span></div>
    </div>
  );
}

/** One result: date, clubs with kit chips, score, pre-match win chances, upset tag and highlights. */
export function ResultRow({ m, self }: { m: Match; self?: string }) {
  const up = upsetText(m);
  const pUp = up ? (m.hg > m.ag ? m.pre!.p_home : m.pre!.p_away) : null;
  return (
    <div className={`mr${up ? " has-up" : ""}`}>
      <div className="meta"><b>{short(m.date)}</b>{stageShort(m)}</div>
      <Side team={m.home} home self={self} cls={m.hg > m.ag ? "won" : m.hg < m.ag ? "lost" : undefined} />
      <div className="sc">{m.hg}–{m.ag}<small>{decided(m)}</small></div>
      <Side team={m.away} home={false} self={self} cls={m.ag > m.hg ? "won" : m.ag < m.hg ? "lost" : undefined} />
      {m.pre ? <Chance home={m.home} away={m.away} ph={m.pre.p_home} pd={m.pre.p_draw} pa={m.pre.p_away} />
        : <div className="pc"><div className="pt">No forecast</div></div>}
      <div className="tags">{up && <span className="up-tag" title={up}>Upset {chancePct(pUp!)}</span>}</div>
      <div className="lk"><a className="hl" href={safeUrl(m.highlights)} target="_blank" rel="noopener noreferrer"
        aria-label={`Highlights: ${m.home} ${m.hg}–${m.ag} ${m.away} (opens YouTube)`} title="Highlights"><PlayIcon /></a></div>
    </div>
  );
}

/** One fixture to come: the model's likeliest score (dashed, not a result), win chances and expected goals. */
export function FixtureRow({ u, self }: { u: Upcoming; self?: string }) {
  return (
    <div className="mr fx">
      <div className="meta"><b>{short(u.date)}</b>{stageShort(u)}</div>
      <Side team={u.home} home self={self} />
      <div className="sc mute-sc" title="The model's most likely score, not a result">{u.likely.replace("-", "–")}<small>likely</small></div>
      <Side team={u.away} home={false} self={self} />
      <Chance home={u.home} away={u.away} ph={u.p_home} pd={u.p_draw} pa={u.p_away} />
      <div className="xg" title="Goals the model expects each side to score; not shot-based xG">Exp. goals {u.xg_home.toFixed(1)}–{u.xg_away.toFixed(1)}</div>
    </div>
  );
}
