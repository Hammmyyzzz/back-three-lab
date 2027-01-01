import type { PosGroup, RatedGroup } from "../types";
import { clubName, playerHref } from "../data";
import { GROUP_PLURAL } from "./ratingUtil";
import { Kit, Info } from "./ui";

interface Candidate { id: string; player: string; clubs: string[]; groups: Partial<Record<PosGroup, RatedGroup>> }

/** How alike two profiles are: 100 less the mean gap between their percentiles, over the stats both have. Null when
 *  they share under three-quarters of the stats (a season with no chances created, say). */
export function likeness(a: RatedGroup, b: RatedGroup, keys: string[]): number | null {
  let sum = 0, n = 0;
  for (const k of keys) {
    const x = a.pct[k], y = b.pct[k];
    if (x == null || y == null) continue;
    sum += Math.abs(x - y); n++;
  }
  return n >= Math.max(3, Math.ceil(0.75 * keys.length)) ? 100 - sum / n : null;
}

/** The players in the same role whose stat profile is nearest his: the shape of his game, not how good he is. */
export function Similar({ me, g, keys, pool, top = 5 }: { me: Candidate; g: PosGroup; keys: string[]; pool: Candidate[]; top?: number }) {
  const mine = me.groups[g];
  if (!mine) return null;
  const near = pool.filter((p) => p.id !== me.id && p.groups[g])
    .map((p) => ({ p, s: likeness(mine, p.groups[g]!, keys) }))
    .filter((x): x is { p: Candidate; s: number } => x.s != null)
    .sort((x, y) => y.s - x.s || x.p.player.localeCompare(y.p.player)).slice(0, top);
  if (!near.length) return null;
  return (
    <div className="similar">
      <h3 className="head-row">Plays like
        <Info label="About plays like">The {GROUP_PLURAL[g]} whose ranks on the rated stats are closest to his, stat by stat: the same
          {" "}kind of game, not the same level. The figure is 100 less the average gap between the two players' ranks (out of 100),
          {" "}so 90 means they are 10 places apart on an average stat. Only players in the same role and the same matches (all seasons or this season) are compared.</Info></h3>
      <ol className="similar-list">
        {near.map(({ p, s }) => {
          const club = p.clubs[p.clubs.length - 1];
          return (
            <li key={p.id}>
              <a href={playerHref(p.id)}>{p.player}</a>{club && <small className="muted"> <Kit team={clubName(club)} />{clubName(club)}</small>}
              <span className="similar-score" title="How alike, out of 100">{Math.round(s)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
