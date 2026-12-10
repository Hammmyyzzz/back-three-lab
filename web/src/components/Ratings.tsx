import { useEffect, useMemo, useState } from "react";
import type { Passing, PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { clubName, passingShown, playerHref } from "../data";
import { PassingTable, PassingTag, fmtPass } from "./Passing";
import { ModeChips } from "./Compare";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUPS, GROUP_PLURAL, cap, compareHref, fmtStat, noOverall, scoreLabel } from "./ratingUtil";

interface Row { p: RatedPlayer; rating: number | null; second: boolean }

export function Ratings({ data, args, passing }: { data: PlayerRatings; args: string[]; passing?: Passing }) {
  const [group, setGroup] = useState<PosGroup>(() => (GROUPS.includes(args[0] as PosGroup) ? (args[0] as PosGroup) : "MF"));
  const [withSecond, setWithSecond] = useState(false);
  // "#ratings/MF/passing": the 2024/25 passing view, shown once that season is complete.
  const show = passingShown(passing);
  const [mode, setMode] = useState<"rating" | "passing">(() => (show && args[1] === "passing" ? "passing" : "rating"));
  useEffect(() => { history.replaceState(null, "", `#ratings/${group}${mode === "passing" ? "/passing" : ""}`); }, [group, mode]);
  const groupChips = GROUPS.map((g) => <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>{cap(GROUP_PLURAL[g])}</button>);

  const rows = useMemo<Row[]>(() => data.players
    .filter((p) => p.main === group || (withSecond && p.alt === group))
    .map((p) => ({ p, rating: p.groups[group]?.rating ?? null, second: p.main !== group })), [data, group, withSecond]);
  const feats = data.features[group];
  // No overall rating for some positions (midfielders: no passing data); their separate scores
  // take its place. The first score keeps the column key "rating", so it stays the default sort.
  const none = noOverall(data, group);
  const scoreKeys = none ? Object.keys(data.scores?.[group] ?? {}) : [];
  const score = (r: Row, s: string) => r.p.groups[group]?.scores?.[s] ?? null;
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.p.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => r.p.clubs.map(clubName).join(", ") },
    { key: "minutes", label: "Minutes", value: (r) => r.p.minutes, numeric: true },
    ...(scoreKeys.length
      ? scoreKeys.map((s, i): Column<Row> => ({ key: i === 0 ? "rating" : `score_${s}`, label: data.scores![group]![s].label, numeric: true, value: (r) => score(r, s) ?? -1 }))
      : [{ key: "rating", label: "Rating", value: (r: Row) => r.rating ?? -1, numeric: true }]),
    ...feats.map((k): Column<Row> => {
      const low = data.stats[k].lower_is_better;
      return { key: k, label: data.stats[k].label, numeric: true, ascending: low,
        value: (r) => r.p.per90[k] ?? (low ? Infinity : -Infinity) };
    }),
  ], [data, feats, group]);
  const sort = useSort(rows, columns, "rating");
  const lead = (r: Row) => (scoreKeys.length ? score(r, scoreKeys[0]) : r.rating);
  const ranked = rows.filter((r) => lead(r) != null && !r.second).sort((x, y) => lead(y)! - lead(x)!);
  const top = ranked[0], w = data.weights[group];
  const leader = ranked[0]?.p.player;

  if (mode === "passing" && show) {
    const P = passing!;
    const mine = P.players.filter((x) => x.position === group);
    const most = mine.slice().sort((x, y) => (y.per90.passes ?? 0) - (x.per90.passes ?? 0))[0];
    return (
      <section>
        <p className="kicker">{P.season} passing by position</p>
        <h1>{most ? `${most.player} made the most passes per 90 among ${GROUP_PLURAL[group]} in ${P.season}: ${fmtPass("passes", most.per90.passes)}` : `${P.season} passing: ${GROUP_PLURAL[group]}`}</h1>
        <ModeChips mode={mode} setMode={setMode} />
        <PassingTag p={P} />
        <p className="lede">
          The {mine.length} {GROUP_PLURAL[group]} with {P.min_minutes}+ minutes of detailed {P.season} match statistics from
          API-Football: passes, pass accuracy, key passes, successful dribbles and duels won. Raw figures, not adjusted for
          opponents, and not part of the three-season rating. Hover a figure for its 90% range.
        </p>
        <div className="controls">{groupChips}</div>
        <PassingTable p={P} group={group} compareLink={(a, b) => `${compareHref(a, b)}/passing`} />
        <p className="note">
          Positions are FBref's for {P.season}, at the club where the player played most. Pass % is accurate passes over all
          passes; the others are per 90 minutes of matches with detailed stats. Names are matched to FBref by club; how empty
          fields and unmatched names are handled is on <a href="#methods">Methods</a>.
        </p>
      </section>
    );
  }

  return (
    <section>
      <p className="kicker">Statistical rating by position</p>
      <h1>{none
        ? (top ? `${top.p.player} leads ${GROUP_PLURAL[group]} on ${data.scores![group]![scoreKeys[0]].label.toLowerCase()}` : cap(GROUP_PLURAL[group]))
        : top ? `${top.p.player} has the highest statistical rating among ${GROUP_PLURAL[group]}` : `Statistical rating: ${GROUP_PLURAL[group]}`}</h1>
      {none && <p className="freshness behind"><b>{none}.</b> {cap(GROUP_PLURAL[group])} get two separate scores instead:
        {" "}{scoreKeys.map((s) => scoreLabel(data, group, s)).join(" and ")}, each 0 to 100 among the {ranked.length} {GROUP_PLURAL[group]}.</p>}
      <p className="lede">
        A score from FBref numbers alone, for the {ranked.length} {GROUP_PLURAL[group]} with {data.min_minutes}+ minutes in the
        new format, adjusted for how strong their club's opponents were. It is a statistical rating, not a verdict on who is
        best: it cannot see passing, positioning or anything FBref does not publish.
        {" "}{none ? null : w.method === "trained"
          ? `The weights were learned from UEFA's Team of the Season picks and beat equal weights when tested on a season they had not seen.`
          : `Every stat counts the same: weights learned from UEFA's Team of the Season did no better than equal weights when tested.`}
      </p>
      {show && <ModeChips mode={mode} setMode={setMode} />}
      <div className="controls">
        {groupChips}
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
                {scoreKeys.length
                  ? scoreKeys.map((s) => <td key={s} className="n strong">{score(r, s) == null ? "–" : Math.round(score(r, s)!)}</td>)
                  : <td className="n strong">{r.rating == null ? "–" : Math.round(r.rating)}</td>}
                {feats.map((k) => <td key={k} className="n">{fmtStat(k, r.p.per90[k])}</td>)}
                <td className="n">{leader && leader !== r.p.player && <a className="small" href={compareHref(leader, r.p.player)}>Compare</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="note">
        {none
          ? <>{scoreKeys.map((s) => scoreLabel(data, group, s)).join(" and ")}: the average of those stats' opponent-adjusted
            percentiles, equally weighted, shown as a percentile among {GROUP_PLURAL[group]} (0 to 100). Stat columns</>
          : <>Rating: the player's weighted stat percentiles, shown as a percentile among {GROUP_PLURAL[group]} (0 to 100). Stat columns</>}
        are raw per-90 figures{group === "GK" ? " (save % per shot on target)" : ""}; a dash means FBref has no figure.
        Positions are each player's main FBref position in his busiest season; "Include second-role players" adds those FBref
        also lists as {GROUP_PLURAL[group]}, rated against the same group. Weights and test results are on the <a href="#methods">Methods</a> page.
      </p>
    </section>
  );
}
