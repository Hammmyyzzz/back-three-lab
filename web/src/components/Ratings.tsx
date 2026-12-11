import { useEffect, useMemo, useState } from "react";
import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { clubName, numOr, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { CREATIVE_NOTE, GROUP_PLURAL, byJobs, cap, compareHref, fmtStat, groupList, noOverall, pctOrd, population, scoreLabel, sideScores, toGroup } from "./ratingUtil";
import { DataCredit } from "./DataCredit";
import { Club, HeroNum, Info, PageHead, Rk } from "./ui";

interface Row { p: RatedPlayer; rating: number | null; second: boolean }

export function Ratings({ data, args }: { data: PlayerRatings; args: string[] }) {
  const GROUPS = groupList(data);
  const [group, setGroup] = useState<PosGroup>(() => toGroup(data, args[0]) ?? (data.roles ? "CM" : "MF"));
  // Players whose main position this is; "Second roles" adds, marked, those listed here as a second one.
  const [withSecond, setWithSecond] = useState(false);
  useEffect(() => { history.replaceState(null, "", `#ratings/${group}`); }, [group]);
  const groupChips = GROUPS.map((g) => <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>{cap(GROUP_PLURAL[g])}</button>);

  const rows = useMemo<Row[]>(() => data.players
    .filter((p) => p.main === group || (withSecond && p.alt === group))
    .map((p) => ({ p, rating: p.groups[group]?.rating ?? null, second: p.main !== group })), [data, group, withSecond]);
  const jobs = byJobs(data, group);
  // Role ratings: the jobs are the columns (each stat is on the player's page and on Compare).
  const feats = jobs ? [] : data.features[group];
  // No overall rating for some positions (midfielders: no passing data); their separate scores
  // take its place. The first score keeps the column key "rating", so it stays the default sort.
  const none = noOverall(data, group);
  const scoreKeys = none ? Object.keys(data.scores?.[group] ?? {}) : [];
  const score = (r: Row, s: string) => (s === "assists_pct" ? r.p.groups[group]?.pct.assists : r.p.groups[group]?.scores?.[s]) ?? null;
  // Midfielders: Shooting, then assists per 90 as a percentile of its own, then Defensive work.
  const pctCols = scoreKeys.length && data.features[group].includes("assists") ? [scoreKeys[0], "assists_pct", ...scoreKeys.slice(1)] : scoreKeys;
  const pctLabel = (s: string) => (s === "assists_pct" ? "Assists" : data.scores![group]![s].label);
  const ord = (v: number | null) => (v == null ? "–" : pctOrd(v));
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.p.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => r.p.clubs.map(clubName).join(", ") },
    { key: "minutes", label: "Minutes", value: (r) => r.p.minutes ?? -1, numeric: true },
    ...(scoreKeys.length
      ? pctCols.map((s, i): Column<Row> => ({ key: i === 0 ? "rating" : `score_${s}`, label: pctLabel(s), numeric: true, value: (r) => score(r, s) ?? -1 }))
      : [{ key: "rating", label: "Rating", value: (r: Row) => r.rating ?? -1, numeric: true },
         ...sideScores(data, group).map((s): Column<Row> => ({ key: `score_${s}`, label: `${data.scores![group]![s].label}${(data.weights[group]?.components?.[s] ?? 0) > Math.min(...Object.values(data.weights[group]?.components ?? { x: 0 })) + 1e-9 ? " ×2" : ""}`, numeric: true, value: (r) => score(r, s) ?? -1 }))]),
    ...feats.map((k): Column<Row> => {
      const low = data.stats[k].lower_is_better;
      return { key: k, label: `${data.stats[k].label}${pctCols.includes(`${k}_pct`) ? " per 90" : ""}`, numeric: true, ascending: low,
        value: (r) => r.p.per90[k] ?? (low ? Infinity : -Infinity) };
    }),
  ], [data, feats, group, pctCols]);
  const sort = useSort(rows, columns, "rating");
  const lead = (r: Row) => (scoreKeys.length ? score(r, scoreKeys[0]) : r.rating);
  // The headline names the first row of the table as it opens (sorted by the first score), so the two always agree.
  const ranked = rows.filter((r) => lead(r) != null).sort((x, y) => lead(y)! - lead(x)!);
  const top = ranked[0], w = data.weights[group];
  const leader = ranked[0]?.p;
  const nMain = population(data, group).length, nSecond = rows.filter((r) => r.second).length;
  const topName = top ? `${top.p.player}${top.second ? " (in his second role)" : ""}` : "";

  return (
    <section>
      <PageHead num={top && lead(top) != null && <HeroNum value={pctOrd(lead(top)!)} label={none ? `${top.p.player}, percentile` : `${top.p.player}, rating percentile`} />}>
      <h1>{none
        ? (top ? `${topName} leads ${GROUP_PLURAL[group]} on ${data.scores![group]![scoreKeys[0]].label.toLowerCase()}` : cap(GROUP_PLURAL[group]))
        : top ? `${topName} rates highest among ${GROUP_PLURAL[group]}` : `Statistical rating: ${GROUP_PLURAL[group]}`}</h1>
      </PageHead>
      {none && <p className="freshness behind"><span><b>{none}.</b> Separate scores instead.</span>
        <Info label="About the separate scores">{cap(GROUP_PLURAL[group])} get two separate scores instead,
        {" "}{scoreKeys.map((s) => scoreLabel(data, group, s)).join(" and ")}, with assists per 90 beside them, each a percentile
        {" "}among the {nMain} {GROUP_PLURAL[group]}. {CREATIVE_NOTE}</Info></p>}
      <p className="lede head-row">{nMain} {GROUP_PLURAL[group]}, opponent-adjusted. A statistical rating, not a verdict.
        <Info label="About the rating">
        A score from {data.source} numbers alone, for the {nMain} {GROUP_PLURAL[group]} with {data.min_minutes}+ minutes in the
        new format{withSecond && nSecond ? `, plus ${nSecond} listed here as a second role (marked)` : ""}, adjusted for how strong their club's opponents were. It is a statistical rating, not a verdict on who is
        best: {data.source === "Sportmonks"
          ? "it cannot see positioning, pressing or chance quality (Sportmonks has no xG)."
          : "it cannot see passing, positioning or anything FBref does not publish."}
        {" "}{none ? null : jobs
          ? `Players are compared with others in the same role, from where they started in each match. Each role is rated on its jobs (the columns, each 0 to 100 among the role), its main jobs counting double (×2), with defensive and passing numbers adjusted for possession. Every player in the role is rated the same way.`
          : w.method !== "equal"
          ? `The weights were learned from UEFA's Team of the Season picks${w.method === "nonneg" ? ", none below zero," : ""} and beat equal weights when tested on a season they had not seen.`
          : `Every stat counts the same: weights learned from UEFA's Team of the Season did no better than equal weights when tested.`}
        {sideScores(data, group).map((s) => <span key={s}>{" "}The {data.scores![group]![s].label.toLowerCase()} weighs all {data.scores![group]![s].stats.length} rated
          {" "}stats equally instead, so no single stat dominates (in the trained weights goals count most). It credits players whose
          {" "}game is spread across passing, creating and defending; it is not tested against UEFA's picks, which it predicts less well.</span>)}
        </Info>
      </p>
      <DataCredit source={data.source} minutes={data.samples?.minutes} />
      <div className="controls">
        {groupChips}
        <span className="sep" />
        <button className="chip" aria-pressed={withSecond} onClick={() => setWithSecond(!withSecond)}>Second roles</button>
      </div>
      <Scroll>
        <table>
          <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
          <tbody>
            {sort.sorted.map((r, i) => (
              <tr key={r.p.id}>
                <td className="n">{i + 1}</td>
                <td className="team pin"><a href={playerHref(r.p.id)}>{r.p.player}</a>{r.second && <small className="muted"> second role</small>}</td>
                <td>{r.p.clubs.map((c, k) => <span key={c}>{k > 0 && " "}<Club team={clubName(c)} link={false} /></span>)}</td>
                <td className="n">{numOr(r.p.minutes)}</td>
                {scoreKeys.length
                  ? pctCols.map((s) => <td key={s} className="n strong"><Rk v={score(r, s)}>{ord(score(r, s))}</Rk></td>)
                  : <><td className="n strong"><Rk v={r.rating}>{ord(r.rating)}</Rk></td>
                    {sideScores(data, group).map((s) => <td key={s} className="n"><Rk v={score(r, s)}>{ord(score(r, s))}</Rk></td>)}</>}
                {feats.map((k) => <td key={k} className="n">{fmtStat(k, r.p.per90[k])}</td>)}
                <td className="n">{leader && leader.id !== r.p.id && <a className="small" href={compareHref(leader.id, r.p.id)}>Compare</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="note head-row">
        <span>Percentiles within the position (0–100). A dash: no figure in {data.source}.</span>
        <Info label="Column notes">
        {none
          ? <>{scoreKeys.map((s) => scoreLabel(data, group, s)).join(" and ")}: the average of those stats' opponent-adjusted
            percentiles, equally weighted, shown as a percentile among {GROUP_PLURAL[group]}; Assists is the assists-per-90
            percentile on its own. {CREATIVE_NOTE} The other stat columns</>
          : jobs ? <>Rating: the role's jobs, weighted as on the <a href="#methods">Methods</a> page, shown as a percentile among
            {" "}{GROUP_PLURAL[group]} (0 to 100); each job is the average of its stats' percentiles among the role. A dash means
            {" "}{data.source} has no figure. Roles come from the line-ups: each player's is the one he started the most minutes in;
            &ldquo;Second roles&rdquo; adds those with a quarter of their starting minutes in this role, rated against the same players.</>
          : <>Rating: the player's weighted stat percentiles ({data.features[group].map((k) => data.stats[k].label.toLowerCase()).join(", ")}), shown as a percentile among {GROUP_PLURAL[group]}. Stat columns</>}
        {!jobs && <>{" "}are raw per-90 figures{group === "GK" ? " (save % per shot on target)" : ""}{feats.includes("pass_pct") ? " (pass accuracy: share of passes completed)" : ""}; a dash means {data.source} has no figure.
        Positions are each player's main {data.source} position in his busiest season; "Second roles" adds those {data.source}
        {" "}also lists as {GROUP_PLURAL[group]}, rated against the same group and marked. Weights and test results are on the <a href="#methods">Methods</a> page.</>}
        </Info>
      </p>
    </section>
  );
}
