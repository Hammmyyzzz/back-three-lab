import { useEffect, useMemo, useState } from "react";
import type { AppData, LeagueFile, LeagueGroup, LeagueIndex, PosGroup } from "../types";
import { numOr, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUP_CODE, GROUP_PLURAL, SEPARATE_ROLES, SMALL_GROUP, cap, pctOrd, rangeEnd } from "./ratingUtil";
import { HeroNum, Info, PageHead, Rk, Skeleton } from "./ui";
import { asset, href } from "../paths";

/** Top-5 league ratings (16 Dec 2026, the user): the Champions League method within each league and role, from
 *  web/public/leagues/ (pipeline/league_ratings.py). index.json first, then one league's file when it is opened.
 *  Minutes and matches are Sportmonks' own: its league terms allow them as the sample size behind a rating. */
type Scope = "all" | "season";
const ORDER: PosGroup[] = ["GK", "CB", "FB", "CM", "AM", "W", "ST"];
const SPORTMONKS = "https://www.sportmonks.com";

interface Row {
  id: string; player: string; club: string; clubs: string[]; minutes: number; matches: number;
  grp: LeagueGroup | undefined; rating: number | null; second: boolean;
}

let indexCache: Promise<LeagueIndex> | null = null;
const fileCache = new Map<string, Promise<LeagueFile>>();
const getJson = <T,>(path: string): Promise<T> =>
  fetch(asset(path)).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json() as Promise<T>; });
const loadIndex = () => (indexCache ??= getJson<LeagueIndex>("leagues/index.json"));
const loadLeague = (id: string) => {
  if (!fileCache.has(id)) fileCache.set(id, getJson<LeagueFile>(`leagues/${encodeURIComponent(id)}.json`));
  return fileCache.get(id)!;
};

const fmtDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const plain = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function Leagues({ args, clPlayers }: { args: string[]; clPlayers?: AppData["players"]["all"] }) {
  // Players with a Champions League page (same id) link to it.
  const clIds = useMemo(() => new Set((clPlayers ?? []).map((p) => p.id)), [clPlayers]);
  const [index, setIndex] = useState<LeagueIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [league, setLeague] = useState<string>(args[0] ?? "premier-league");
  const [file, setFile] = useState<LeagueFile | null>(null);
  const [group, setGroup] = useState<PosGroup>((args[1] as PosGroup) ?? "CM");
  const [scope, setScope] = useState<Scope>("all");
  const [withSecond, setWithSecond] = useState(true);
  const [showJobs, setShowJobs] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => { loadIndex().then(setIndex, (e) => setError(String(e))); }, []);
  useEffect(() => {
    if (!index) return;
    const id = index.leagues[league] ? league : Object.keys(index.leagues)[0];
    if (id !== league) { setLeague(id); return; }
    setFile(null);
    let live = true;
    loadLeague(id).then((f) => { if (live) setFile(f); }, (e) => setError(String(e)));
    return () => { live = false; };
  }, [index, league]);
  // A new link while the page is open ("#leagues/serie-a/CB") switches to it.
  useEffect(() => { if (args[0]) setLeague(args[0]); if (args[1]) setGroup(args[1] as PosGroup); }, [args[0], args[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { history.replaceState(null, "", href(`leagues/${league}/${group}`)); }, [league, group]);

  const sc = file?.[scope];
  const groups = useMemo(() => ORDER.filter((g) => index?.method.jobs[g] && !(sc?.unrated_roles ?? []).includes(g)), [index, sc]);
  const g: PosGroup = groups.includes(group) ? group : groups.includes("CM") ? "CM" : groups[0];
  const jobs = Object.entries(index?.method.jobs[g] ?? {});
  const minWeight = Math.min(...jobs.map(([, j]) => j.weight));
  const rows = useMemo<Row[]>(() => (sc?.players ?? [])
    .filter((p) => p.main === g || (withSecond && p.alt === g))
    .map((p) => ({ id: p.id, player: p.player, club: p.club, clubs: p.clubs, minutes: p.minutes, matches: p.matches,
      grp: p.groups[g], rating: p.groups[g]?.rating ?? null, second: p.main !== g })), [sc, g, withSecond]);
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => r.club, className: "hide-narrow" },
    { key: "minutes", label: "Minutes", value: (r) => r.minutes, numeric: true },
    { key: "matches", label: "Matches", value: (r) => r.matches, numeric: true, className: "hide-narrow" },
    { key: "rating", label: "Rating", value: (r) => r.rating ?? -1, numeric: true },
    ...jobs.map(([k, j]): Column<Row> => ({ key: `job_${k}`, label: j.label + ((index?.method.flex?.[g] ?? ([] as string[])).includes(k) ? " ×2*" : j.weight > 1.5 * minWeight ? " ×2" : ""),
      numeric: true, className: "job-col", value: (r) => r.grp?.jobs[k] ?? -1 })),
  ], [g, jobs.map(([k]) => k).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const sort = useSort(rows, columns, "rating");

  if (error) return <section><h1>Leagues</h1><p className="note">The league ratings could not be loaded ({error}).</p></section>;
  if (!index) return <Skeleton rows={8} />;
  const m = index.method, scopeInfo = m.scopes[scope];
  const n = sc?.pop_size[g] ?? 0;
  const ranked = rows.filter((r) => r.rating != null).sort((a, b) => b.rating! - a.rating! || a.player.localeCompare(b.player));
  const top = ranked[0];
  const name = index.leagues[league]?.name ?? "";
  const want = plain(q.trim());
  const shown = sort.sorted.map((r, i) => ({ r, i })).filter(({ r }) => !want || plain(r.player).includes(want) || plain(r.club).includes(want));
  const nSecond = rows.filter((r) => r.second).length;

  return (
    <section>
      <PageHead num={top && <HeroNum value={pctOrd(top.rating!)} label={`${top.player}, rating out of 100`} />}>
        <h1>{top ? `${top.player} rates highest among ${name} ${GROUP_PLURAL[g]}` : `${name} ${GROUP_PLURAL[g] ?? ""}`}</h1>
      </PageHead>
      <p className="lede head-row">
        Out of 100, against {n} {name} {GROUP_PLURAL[g]} with {scopeInfo.min_minutes}+ league minutes
        {scope === "season" ? ` in ${scopeInfo.season}` : " since 2024/25"}.
        <Info label="About the league ratings">
          The same method as the Champions League ratings, inside one league at a time: each role is rated on its jobs, every
          {" "}count is adjusted for the strength of the opponent (an Elo over the league's own results), matches against the
          {" "}league's top {m.top_n} count {m.big_weight} times, and players with few minutes are pulled towards the role's average,
          {" "}halfway at {scopeInfo.halfway_minutes} minutes.
          {scopeInfo.sample_halfway ? <>{" "}The all-seasons rating also weighs how many league minutes are behind it: the score is
          {" "}pulled towards the role's average, keeping minutes ÷ (minutes + {scopeInfo.sample_halfway.toLocaleString("en-GB")}) of the gap, so
          {" "}a player with 2,000 minutes in the league keeps {Math.round(200000 / (2000 + scopeInfo.sample_halfway))}% and a regular with 7,000
          {" "}keeps {Math.round(700000 / (7000 + scopeInfo.sample_halfway))}%. A player who moved league has fewer minutes in each.</> : null}
          {" "}A rating compares a player only with his own league: 90 in Ligue 1 and
          {" "}90 in the Premier League are not the same level. {SEPARATE_ROLES} Under each rating, its likely range: where 90% of
          {" "}resamples of his matches put it. Split each player's matches in half at random and the all-seasons ratings from
          {" "}the two halves agree far better than the Champions League ones do, because a league regular plays three or four
          {" "}times as many matches.
        </Info>
      </p>
      <p className="data-credit">
        <a href={SPORTMONKS} target="_blank" rel="noopener noreferrer">{index.credit}</a>
        {file && <>{" "}· League matches through {fmtDate(file.through)}</>}
      </p>
      <div className="controls" role="group" aria-label="League">
        {Object.entries(index.leagues).map(([id, l]) => (
          <button key={id} className="chip" aria-pressed={id === league} onClick={() => setLeague(id)}>{l.name}</button>
        ))}
      </div>
      <div className="controls" role="group" aria-label="Role">
        {groups.map((x) => (
          <button key={x} className="chip" aria-pressed={x === g} onClick={() => setGroup(x)} title={cap(GROUP_PLURAL[x])}>
            <span className="name-wide">{cap(GROUP_PLURAL[x])}</span><span className="name-narrow" aria-hidden="true">{GROUP_CODE[x]}</span>
          </button>
        ))}
      </div>
      <div className="controls">
        <button className="chip" aria-pressed={scope === "all"} onClick={() => setScope("all")}>All seasons</button>
        <button className="chip" aria-pressed={scope === "season"} onClick={() => setScope("season")}>{m.scopes.season.season ?? "This season"}</button>
        <span className="sep" />
        <button className="chip" aria-pressed={!withSecond} onClick={() => setWithSecond(!withSecond)}>
          Hide second roles{nSecond || !withSecond ? "" : " (none)"}
        </button>
        {jobs.length > 0 && <button className="chip show-narrow" aria-pressed={showJobs} onClick={() => setShowJobs(!showJobs)}>Show jobs</button>}
        <input type="search" placeholder="Search a player or club" aria-label="Search a player or club" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {sc && sc.unrated_roles.length > 0 && <p className="note">Not rated {scope === "season" ? `in ${m.scopes.season.season}` : ""}: {sc.unrated_roles
        .map((x) => GROUP_PLURAL[x]).join(", ")}: too few players with enough minutes to rate.</p>}
      {sc && n > 0 && n < SMALL_GROUP && <p className="freshness behind"><span><b>A small group: {n} {GROUP_PLURAL[g]}.</b>{" "}
        One player's figures move everyone's rating a lot here.</span></p>}
      {!file ? <Skeleton rows={10} /> : (
        <Scroll>
          <table className={`role-list${showJobs ? " jobs-open" : ""}`}>
            <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /></tr></thead>
            <tbody>
              {shown.map(({ r, i }) => {
                const rg = r.grp?.rating_ci;
                return (
                  <tr key={r.id}>
                    <td className="n">{i + 1}</td>
                    <td className="team pin">{clIds.has(r.id) ? <a href={playerHref(r.id)} title="Champions League player page">{r.player}</a> : r.player}{r.second && <small className="muted"> second role</small>}</td>
                    <td className="hide-narrow" title={r.clubs.length > 1 ? `Also: ${r.clubs.filter((c) => c !== r.club).join(", ")}` : undefined}>
                      {r.club}{r.clubs.length > 1 && <small className="muted"> +{r.clubs.length - 1}</small>}</td>
                    <td className="n">{numOr(r.minutes)}</td>
                    <td className="n hide-narrow">{r.matches}</td>
                    <td className="n strong"><Rk v={r.rating}>{r.rating == null ? "–" : pctOrd(r.rating)}</Rk>
                      {rg && <small className="muted range-under">{rangeEnd(rg[0])}–{rangeEnd(rg[1])}</small>}</td>
                    {jobs.map(([k]) => { const v = r.grp?.jobs[k] ?? null; return <td key={k} className="n job-col"><Rk v={v}>{v == null ? "–" : pctOrd(v)}</Rk></td>; })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      )}
      {file && !shown.length && <p className="note">{q ? `No player matches “${q}”.` : "No rated players in this role."}</p>}
      <p className="note head-row">
        <span>Ratings out of 100 within the league and role, with the likely range under each. Minutes and matches are league
          {" "}matches only, {scope === "season" ? m.scopes.season.season : "2024/25 on"}.</span>
        <Info label="Column notes">Each job is the average of its stats' ranks among the role, out of 100; ×2 marks a job that counts double, and ×2* a pair where
          {" "}the player's stronger one counts double (an attacking midfielder's creating or scoring).
          {" "}Roles come from the line-ups: a player's role is where he started the most minutes, and players with a
          {" "}quarter of their starting minutes in this role are listed too, marked &ldquo;second role&rdquo;. The jobs and their
          {" "}stats are the Champions League ones, on the <a href={href("methods")}>Methods</a> page.</Info>
      </p>
    </section>
  );
}
