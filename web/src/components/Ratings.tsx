import { useEffect, useMemo, useState } from "react";
import type { PlayerCI, PlayerRatings, PosGroup, RatedGroup } from "../types";
import { clubName, numOr, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUP_CODE, GROUP_PLURAL, SEPARATE_ROLES, SMALL_GROUP, byJobs, cap, compareHref, groupList, jobLabel, pctOrd, rangeEnd, toGroup } from "./ratingUtil";
import { DataCredit } from "./DataCredit";
import { Club, HeroNum, Info, PageHead, Rk } from "./ui";
import { href } from "../paths";

/** All seasons (opens here, spec C1 round 3) or the season in progress on its own. */
type Scope = "all" | "season";
/** One row: a player in this role, from either list. `second`: listed here in his second role. */
interface Row {
  id: string; player: string; clubs: string[]; minutes: number | null; main: PosGroup;
  grp: RatedGroup | undefined; rating: number | null; ci: PlayerCI | null; second: boolean;
}

/** The list for a role, in the chosen scope: the role's players, plus (marked) those with it as a second role. */
function rowsFor(data: PlayerRatings, scope: Scope, group: PosGroup, withSecond: boolean): Row[] {
  const list = scope === "season" ? data.season?.players ?? [] : data.players;
  return list
    .filter((p) => p.main === group || (withSecond && p.alt === group))
    .map((p) => ({ id: p.id, player: p.player, clubs: p.clubs, minutes: p.minutes, main: p.main,
      grp: p.groups[group], rating: p.groups[group]?.rating ?? null, ci: p.ci, second: p.main !== group }));
}

/** "Earlier: Bayer Leverkusen": the clubs before his latest, for the hover on his kit (spec C5 round 3). */
const earlier = (clubs: string[]) => (clubs.length > 1 ? `Earlier: ${clubs.slice(0, -1).map(clubName).join(", ")}` : undefined);

export function Ratings({ data, args }: { data: PlayerRatings; args: string[] }) {
  const GROUPS = groupList(data);
  const [group, setGroup] = useState<PosGroup>(() => toGroup(data, args[0]) ?? (data.roles ? "CM" : "MF"));
  const [scope, setScope] = useState<Scope>("all");
  const [withSecond, setWithSecond] = useState(true);
  const [q, setQ] = useState("");
  // Phones: the jobs are one tap away (spec C3 round 3); wide screens always show them.
  const [showJobs, setShowJobs] = useState(false);
  // A new link to another role while the page is open ("#ratings/CB") switches to it.
  useEffect(() => { const g = toGroup(data, args[0]); if (g) setGroup(g); }, [args[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { history.replaceState(null, "", href(`ratings/${group}`)); }, [group]);
  const season = data.season;
  const sc: Scope = scope === "season" && season ? "season" : "all";
  const n = (sc === "season" ? season?.pop_size[group] : data.pop_size?.[group]) ?? data.players.filter((p) => p.main === group).length;
  const minMinutes = sc === "season" ? season!.min_minutes : data.min_minutes;

  const rows = useMemo(() => rowsFor(data, sc, group, withSecond), [data, sc, group, withSecond]);
  const jobs = byJobs(data, group) ? Object.keys(data.scores?.[group] ?? {}) : [];
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => clubName(r.clubs[r.clubs.length - 1] ?? ""), className: "hide-narrow" },
    { key: "minutes", label: "Minutes", value: (r) => r.minutes ?? -1, numeric: true },
    { key: "rating", label: "Rating", value: (r) => r.rating ?? -1, numeric: true },
    ...jobs.map((s): Column<Row> => ({ key: `job_${s}`, label: jobLabel(data, group, s).replace(" (counts double)", " ×2").replace(" (double if his stronger)", " ×2*"),
      numeric: true, className: "job-col", value: (r) => r.grp?.scores?.[s] ?? -1 })),
  ], [data, group, jobs.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const sort = useSort(rows, columns, "rating");
  // The headline names the top-rated row, which the table opens on, so the two always agree.
  const ranked = rows.filter((r) => r.rating != null).sort((x, y) => y.rating! - x.rating! || x.player.localeCompare(y.player));
  const top = ranked[0], leader = top;
  const nSecond = rows.filter((r) => r.second).length;
  // Every row links to Compare with the leader, in this role; the leader's own row with the runner-up.
  const partner = (r: Row) => (r.id === leader?.id ? ranked[1] : leader);
  const plain = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const want = plain(q.trim());
  // The place in the list stays the player's place in the whole sorted list, whatever the search hides.
  const shown = sort.sorted.map((r, i) => ({ r, i })).filter(({ r }) => !want || plain(r.player).includes(want)
    || r.clubs.some((c) => plain(clubName(c)).includes(want)));
  const topName = top ? `${top.player}${top.second ? " (in his second role)" : ""}` : "";
  const rangeOf = (r: Row) => r.ci?.rating?.[group] ?? null;

  return (
    <section>
      <PageHead num={top && <HeroNum value={pctOrd(top.rating!)} label={`${top.player}, rating out of 100`} />}>
        <h1>{top ? `${topName} rates highest among ${GROUP_PLURAL[group]}` : cap(GROUP_PLURAL[group])}</h1>
      </PageHead>
      <p className="lede head-row">Out of 100, against {n} {GROUP_PLURAL[group]}{sc === "season" ? ` in ${season!.season}` : ""}.
        <Info label="About the rating">
          A rating from {data.source} numbers alone, for the {n} {GROUP_PLURAL[group]} with {minMinutes}+ minutes
          {sc === "season" ? ` in ${season!.season}` : " in the new format"}{withSecond && nSecond ? `, plus ${nSecond} listed here in a second role (marked)` : ""}.
          {" "}Each role is rated on its jobs (the columns, each out of 100 among the role), weighted as on the Methods page, and every
          {" "}count is adjusted for the strength of the opponent; matches against the season's top 8 count {data.big_weight ?? 1.5} times.
          {" "}Players with few minutes are pulled towards {data.league_prior?.used ? "their own top-5 league figures (or the role's average if they have none)" : "the role's average"},
          {" "}halfway at {sc === "season" ? season!.halfway_minutes : data.halfway_minutes ?? 900} minutes.
          {" "}It cannot see positioning, pressing or chance quality. {SEPARATE_ROLES} Under each rating, its likely range: where 90% of
          {" "}resamples of his matches put it.
        </Info>
      </p>
      <DataCredit source={data.source} minutes={data.samples?.minutes} through={data.through} league={!!data.league_prior?.used} />
      {n < SMALL_GROUP && <p className="freshness behind"><span><b>A small group: {n} {GROUP_PLURAL[group]}.</b>{" "}
        One player's figures move everyone's rating a lot here.</span></p>}
      <div className="controls" role="group" aria-label="Role">
        {GROUPS.map((g) => (
          <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)} title={cap(GROUP_PLURAL[g])}>
            <span className="name-wide">{cap(GROUP_PLURAL[g])}</span><span className="name-narrow" aria-hidden="true">{GROUP_CODE[g]}</span>
          </button>
        ))}
      </div>
      <div className="controls">
        {season && <>
          <button className="chip" aria-pressed={sc === "all"} onClick={() => setScope("all")}>All seasons</button>
          <button className="chip" aria-pressed={sc === "season"} onClick={() => setScope("season")}>This season</button>
          <span className="sep" />
        </>}
        <button className="chip" aria-pressed={!withSecond} onClick={() => setWithSecond(!withSecond)}>
          Hide second roles{nSecond || !withSecond ? "" : " (none)"}
        </button>
        {jobs.length > 0 && <button className="chip show-narrow" aria-pressed={showJobs} onClick={() => setShowJobs(!showJobs)}>Show jobs</button>}
        <input type="search" placeholder="Search a player or club" aria-label="Search a player or club" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Scroll>
        <table className={`role-list${showJobs ? " jobs-open" : ""}`}>
          <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
          <tbody>
            {shown.map(({ r, i }) => {
              const latest = r.clubs[r.clubs.length - 1], rg = rangeOf(r), mate = partner(r);
              return (
                <tr key={r.id}>
                  <td className="n">{i + 1}</td>
                  <td className="team pin"><a href={playerHref(r.id)}>{r.player}</a>{r.second && <small className="muted"> second role</small>}</td>
                  <td className="hide-narrow">{latest && <span title={earlier(r.clubs)}><Club team={clubName(latest)} link={false} />{r.clubs.length > 1 && <small className="muted"> +{r.clubs.length - 1}</small>}</span>}</td>
                  <td className="n">{numOr(r.minutes)}</td>
                  <td className="n strong"><Rk v={r.rating}>{r.rating == null ? "–" : pctOrd(r.rating)}</Rk>
                    {rg && <small className="muted range-under">{rangeEnd(rg[0])}–{rangeEnd(rg[1])}</small>}</td>
                  {jobs.map((s) => { const v = r.grp?.scores?.[s] ?? null; return <td key={s} className="n job-col"><Rk v={v}>{v == null ? "–" : pctOrd(v)}</Rk></td>; })}
                  <td className="n">{leader && mate && <a className="small"
                    href={compareHref(leader.id, r.id === leader.id ? mate.id : r.id, [group, group])}>Compare</a>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      {!shown.length && <p className="note">No player matches “{q}”.</p>}
      <p className="note head-row">
        <span>Ratings out of 100 within the role, with the likely range under each; a dash means no figure in {data.source}.</span>
        <Info label="Column notes">Each job is the average of its stats' ranks among the role, out of 100; ×2 marks a job that counts double, and ×2* a pair where
          {" "}the player's stronger one counts double (an attacking midfielder's creating or scoring).
          {" "}Roles come from the line-ups: a player's role is where he started the most minutes, and players with a
          {" "}quarter of their starting minutes in this role are listed too, marked &ldquo;second role&rdquo;. Minutes are FBref's.
          {" "}Weights and test results are on the <a href={href("methods")}>Methods</a> page.</Info>
      </p>
    </section>
  );
}
