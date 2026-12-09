import { useEffect, useMemo, useState } from "react";
import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { clubName, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUPS, GROUP_PLURAL, cap, compareHref, fmtStat } from "./ratingUtil";

interface Row { p: RatedPlayer; rating: number | null; second: boolean }

export function Ratings({ data, args }: { data: PlayerRatings; args: string[] }) {
  const [group, setGroup] = useState<PosGroup>(() => (GROUPS.includes(args[0] as PosGroup) ? (args[0] as PosGroup) : "MF"));
  const [withSecond, setWithSecond] = useState(false);
  useEffect(() => { history.replaceState(null, "", `#ratings/${group}`); }, [group]);

  const rows = useMemo<Row[]>(() => data.players
    .filter((p) => p.main === group || (withSecond && p.alt === group))
    .map((p) => ({ p, rating: p.groups[group]?.rating ?? null, second: p.main !== group })), [data, group, withSecond]);
  const feats = data.features[group];
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.p.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => r.p.clubs.map(clubName).join(", ") },
    { key: "minutes", label: "Minutes", value: (r) => r.p.minutes, numeric: true },
    { key: "rating", label: "Rating", value: (r) => r.rating ?? -1, numeric: true },
    ...feats.map((k): Column<Row> => {
      const low = data.stats[k].lower_is_better;
      return { key: k, label: data.stats[k].label, numeric: true, ascending: low,
        value: (r) => r.p.per90[k] ?? (low ? Infinity : -Infinity) };
    }),
  ], [data, feats]);
  const sort = useSort(rows, columns, "rating");
  const ranked = rows.filter((r) => r.rating != null && !r.second).sort((x, y) => y.rating! - x.rating!);
  const top = ranked[0], w = data.weights[group];
  const leader = ranked[0]?.p.player;

  return (
    <section>
      <p className="kicker">Statistical rating by position</p>
      <h1>{top ? `${top.p.player} has the highest statistical rating among ${GROUP_PLURAL[group]}` : `Statistical rating: ${GROUP_PLURAL[group]}`}</h1>
      <p className="lede">
        A score from FBref numbers alone, for the {ranked.length} {GROUP_PLURAL[group]} with {data.min_minutes}+ minutes in the
        new format, adjusted for how strong their club's opponents were. It is a statistical rating, not a verdict on who is
        best: it cannot see passing, positioning or anything FBref does not publish.
        {" "}{w.method === "trained"
          ? `The weights were learned from UEFA's Team of the Season picks and beat equal weights when tested on a season they had not seen.`
          : `Every stat counts the same: weights learned from UEFA's Team of the Season did no better than equal weights when tested.`}
      </p>
      <div className="controls">
        {GROUPS.map((g) => <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>{cap(GROUP_PLURAL[g])}</button>)}
        <span className="sep" />
        <button className="chip" aria-pressed={withSecond} onClick={() => setWithSecond(!withSecond)}>Include second-role players</button>
      </div>
      <Scroll>
        <table>
          <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
          <tbody>
            {sort.sorted.map((r, i) => (
              <tr key={r.p.player}>
                <td className="n">{i + 1}</td>
                <td className="team pin"><a href={playerHref(r.p.player)}>{r.p.player}</a>{r.second && <small className="muted"> second role</small>}</td>
                <td>{r.p.clubs.map(clubName).join(", ")}</td>
                <td className="n">{r.p.minutes.toLocaleString()}</td>
                <td className="n strong">{r.rating == null ? "–" : Math.round(r.rating)}</td>
                {feats.map((k) => <td key={k} className="n">{fmtStat(k, r.p.per90[k])}</td>)}
                <td className="n">{leader && leader !== r.p.player && <a className="small" href={compareHref(leader, r.p.player)}>Compare</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="note">
        Rating: the player's weighted stat percentiles, shown as a percentile among {GROUP_PLURAL[group]} (0 to 100). Stat columns
        are raw per-90 figures{group === "GK" ? " (save % per shot on target)" : ""}; a dash means FBref has no figure.
        Positions are each player's main FBref position in his busiest season; "Include second-role players" adds those FBref
        also lists as {GROUP_PLURAL[group]}, rated against the same group. Weights and test results are on the <a href="#methods">Methods</a> page.
      </p>
    </section>
  );
}
