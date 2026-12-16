import type { Match, Upcoming } from "../types";
import { chancePct, fmtDate, fullName, oddsLine, safeUrl, teamHref, upsetText } from "../data";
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

/** A club with its kit chip. The name alone truncates (ellipsis), never the chip, and the full name is always on hover. */
function Side({ team, home, self, cls }: { team: string; home: boolean; self?: string; cls?: string }) {
  const full = fullName(team);
  const name = team === self ? <span className="nm" title={full}>{team}</span> : <a className="nm" href={teamHref(team)} title={full}>{team}</a>;
  return <div className={`${home ? "h" : "a"}${cls ? ` ${cls}` : ""}`}>{home ? <>{name}<Kit team={team} /></> : <><Kit team={team} />{name}</>}</div>;
}

const SIDE = ["H", "D", "A"] as const;
const SIDE_NAME = ["home win", "draw", "away win"] as const;

/** Win-chance bar: home, draw, away, with the three figures under it, labelled H, D and A; on a result, the outcome's figure is highlighted. */
function Chance({ home, away, ph, pd, pa, hit }: { home: string; away: string; ph: number; pd: number; pa: number; hit?: 0 | 1 | 2 }) {
  const w = (v: number) => ({ width: `${(v * 100).toFixed(1)}%` });
  return (
    <div className="pc" role="img" aria-label={oddsLine(home, away, ph, pd, pa)} title={oddsLine(home, away, ph, pd, pa)}>
      <div className="pb"><i className="ph" style={w(ph)} /><i style={w(pd)} /><i className="pa" style={w(pa)} /></div>
      <div className="pt" aria-hidden="true">{[ph, pd, pa].map((v, i) => (
        <span key={i} className={hit === i ? "hit" : undefined} title={SIDE_NAME[i]}><small>{SIDE[i]}</small>{chancePct(v)}</span>))}</div>
    </div>
  );
}

/** One result: date, clubs with kit chips, score, pre-match win chances, upset tag and highlights. */
export function ResultRow({ m, self }: { m: Match; self?: string }) {
  const up = upsetText(m);
  const pUp = up ? (m.hg > m.ag ? m.pre!.p_home : m.pre!.p_away) : null;
  // A shoot-out is a draw here, as in the upset rule: goals include extra time, penalties are kept apart.
  const hit = m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2;
  return (
    <div className="mrw"><div className={`mr${up ? " has-up" : ""}`}>
      <div className="meta"><b>{short(m.date)}</b>{stageShort(m)}</div>
      <Side team={m.home} home self={self} cls={m.hg > m.ag ? "won" : m.hg < m.ag ? "lost" : undefined} />
      <div className="sc">{m.hg}–{m.ag}<small>{decided(m)}</small></div>
      <Side team={m.away} home={false} self={self} cls={m.ag > m.hg ? "won" : m.ag < m.hg ? "lost" : undefined} />
      {m.pre ? <Chance home={m.home} away={m.away} ph={m.pre.p_home} pd={m.pre.p_draw} pa={m.pre.p_away} hit={hit} />
        : <div className="pc"><div className="pt">No forecast</div></div>}
      <div className="tags">{up && <span className="up-tag" title={up}>Upset · won at {chancePct(pUp!)}</span>}</div>
      <div className="lk"><a className="hl" href={safeUrl(m.highlights)} target="_blank" rel="noopener noreferrer"
        aria-label={`Highlights: ${m.home} ${m.hg}–${m.ag} ${m.away} (opens YouTube)`} title="Highlights"><PlayIcon /></a></div>
    </div></div>
  );
}

/** One fixture to come: the model's likeliest score (dashed, not a result), win chances and expected goals. */
export function FixtureRow({ u, self }: { u: Upcoming; self?: string }) {
  return (
    <div className="mrw"><div className="mr fx">
      <div className="meta"><b>{short(u.date)}</b>{stageShort(u)}</div>
      <Side team={u.home} home self={self} />
      <div className="sc mute-sc" title="The model's most likely score, not a result">{u.likely.replace("-", "–")}<small>likely</small></div>
      <Side team={u.away} home={false} self={self} />
      <Chance home={u.home} away={u.away} ph={u.p_home} pd={u.p_draw} pa={u.p_away} />
      <div className="xg" title="Goals the model expects each side to score; not shot-based xG"><span>Exp. goals</span> <b>{u.xg_home.toFixed(1)}–{u.xg_away.toFixed(1)}</b></div>
    </div></div>
  );
}
