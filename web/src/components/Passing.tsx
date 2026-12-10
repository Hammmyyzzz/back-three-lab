import { useMemo } from "react";
import type { Passing, PassingKey, PassingPlayer, PosGroup } from "../types";
import { clubName, ordinal, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUP_PLURAL, verdict } from "./ratingUtil";

export const PASSING_KEYS: PassingKey[] = ["passes", "pass_pct", "key_passes", "dribbles_won", "duels_won"];
export const fmtPass = (k: PassingKey, v: number | null | undefined) =>
  v == null ? "–" : k === "pass_pct" ? `${v.toFixed(1)}%` : k === "passes" ? v.toFixed(1) : v.toFixed(2);
export const passUnit = (k: PassingKey) => (k === "pass_pct" ? "of passes completed" : "per 90");

/** The label every passing view carries: one season, and where the figures come from. */
export function PassingTag({ p }: { p: Passing }) {
  return (
    <p className={`freshness${p.preview ? " behind" : ""}`}>
      <b>{p.season} only, source: API-Football.</b> Not part of the three-season statistical rating.
      {p.preview && <> PREVIEW, local only and not on the live site: {p.matches} of {p.of} matches, so these per-90 figures
        are skewed towards the league phase.</>}
    </p>
  );
}

/** Two players' 2024/25 passing figures side by side, with 90% ranges and a verdict per stat. */
export function PassingCompare({ p, a, b }: { p: Passing; a: string; b: string }) {
  const by = new Map(p.players.map((x) => [x.player, x]));
  const A = by.get(a), B = by.get(b);
  const missing = [a, b].filter((n) => !by.has(n));
  if (missing.length) return (
    <p className="lede">No {p.season} API-Football figures for {missing.join(" or ")}: a player needs {p.min_minutes}+ minutes
      with detailed stats in {p.season} and a name matched to FBref by club.</p>
  );
  const same = A!.position === B!.position;
  const line = (x: PassingPlayer, k: PassingKey, tone: "a" | "b") => {
    const pc = x.pct[k], ci = x.ci.pct[k], r = x.ci.per90[k];
    return (
      <div className={`cmp-side ${tone}`} role="cell">
        <div className="cmp-line" title={r ? `90% range ${fmtPass(k, r[0])}–${fmtPass(k, r[1])}` : undefined}>
          <span className="k">{p.season}</span>
          <span className="v">{fmtPass(k, x.per90[k])}</span>
          <span className="track">
            {pc != null && <i style={{ width: `${pc}%` }} />}
            {pc != null && ci && <s className="ci" style={{ [tone === "a" ? "right" : "left"]: `${ci[0]}%`, width: `${Math.max(ci[1] - ci[0], 0.6)}%` }} />}
          </span>
          <span className="p">{pc == null ? "–" : ordinal(Math.round(pc))}</span>
        </div>
      </div>
    );
  };
  return (
    <>
      <dl className="cmp-mins pass-mins">
        {[A!, B!].map((x) => (
          <div key={x.player}><dt><a href={playerHref(x.player)}>{x.player}</a></dt>
            <dd>{x.minutes.toLocaleString()} min in {x.matches} matches, {x.clubs.map(clubName).join(", ")}{x.position ? `, ${GROUP_PLURAL[x.position as PosGroup].slice(0, -1)}` : ""}</dd></div>
        ))}
      </dl>
      <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, ${p.season} passing`}>
        {PASSING_KEYS.map((k) => {
          const v = verdict({ name: a, range: A!.ci.per90[k] ?? undefined }, { name: b, range: B!.ci.per90[k] ?? undefined }, false,
            `${A!.ci.matches} v ${B!.ci.matches} matches`);
          return (
            <div className="cmp-row" role="row" key={k}>
              {line(A!, k, "a")}
              <div className="cmp-label" role="rowheader">{p.stats[k].label}<small>{passUnit(k)}</small></div>
              {line(B!, k, "b")}
              <p className="cmp-verdict" role="cell"><span><b className={v.edge ?? ""}>{v.text}</b></span></p>
            </div>
          );
        })}
      </div>
      <p className="note">
        Percentiles: share of {same && A!.position ? GROUP_PLURAL[A!.position as PosGroup] : "each player's position"} with
        {" "}{p.min_minutes}+ recorded {p.season} minutes that the player beats ({same && A!.position ? `${p.peers?.[A!.position as PosGroup] ?? "–"} players` : "positions differ"}),
        by FBref 2024/25 position. The thin line is the 90% range from resampling the player's matches {p.bootstrap?.resamples.toLocaleString() ?? "2,000"} times.
        Raw figures, not adjusted for opponents. How empty fields and names are handled is on <a href="#methods">Methods</a>.
      </p>
    </>
  );
}

/** The verdicts behind a passing comparison, for the share card. */
export function passingVerdicts(p: Passing, a: string, b: string) {
  const by = new Map(p.players.map((x) => [x.player, x]));
  const A = by.get(a), B = by.get(b);
  if (!A || !B) return null;
  return PASSING_KEYS.map((k) => ({
    k, A, B, v: verdict({ name: a, range: A.ci.per90[k] ?? undefined }, { name: b, range: B.ci.per90[k] ?? undefined }, false, ""),
  }));
}

/** By position: every player with enough 2024/25 minutes, sortable on each passing figure. */
export function PassingTable({ p, group, compareLink }: { p: Passing; group: PosGroup; compareLink: (a: string, b: string) => string }) {
  const rows = useMemo(() => p.players.filter((x) => x.position === group), [p, group]);
  const columns = useMemo<Column<PassingPlayer>[]>(() => [
    { key: "player", label: "Player", value: (x) => x.player, className: "pin" },
    { key: "club", label: "Club", value: (x) => x.clubs.map(clubName).join(", ") },
    { key: "minutes", label: "Minutes", value: (x) => x.minutes, numeric: true },
    ...PASSING_KEYS.map((k): Column<PassingPlayer> => ({
      key: k, label: k === "pass_pct" ? "Pass %" : `${p.stats[k].label} /90`, numeric: true, value: (x) => x.per90[k] ?? -Infinity,
    })),
  ], [p]);
  const sort = useSort(rows, columns, "passes");
  const leader = rows.slice().sort((x, y) => (y.per90.passes ?? 0) - (x.per90.passes ?? 0))[0]?.player;
  return (
    <Scroll>
      <table>
        <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
        <tbody>
          {sort.sorted.map((x, i) => (
            <tr key={x.player}>
              <td className="n">{i + 1}</td>
              <td className="team pin"><a href={playerHref(x.player)}>{x.player}</a></td>
              <td>{x.clubs.map(clubName).join(", ")}</td>
              <td className="n">{x.minutes.toLocaleString()}</td>
              {PASSING_KEYS.map((k) => (
                <td key={k} className="n" title={x.ci.per90[k] ? `90% range ${fmtPass(k, x.ci.per90[k]![0])}–${fmtPass(k, x.ci.per90[k]![1])}` : undefined}>{fmtPass(k, x.per90[k])}</td>
              ))}
              <td className="n">{leader && leader !== x.player && <a className="small" href={compareLink(leader, x.player)}>Compare</a>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
