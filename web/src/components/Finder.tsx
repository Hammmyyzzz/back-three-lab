import { useEffect, useMemo, useState } from "react";
import type { PlayerRatings, PosGroup, RatedGroup } from "../types";
import { clubName, numOr, playerHref } from "../data";
import { Scroll } from "./Scroll";
import { SortHeaders, useSort, type Column } from "./sortable";
import { GROUP_CODE, GROUP_ONE, GROUP_PLURAL, SMALL_GROUP, cap, compareHref, groupList, jobLabel, pctOrd, toGroup } from "./ratingUtil";
import { radarSpokes } from "./Radar";
import { DataCredit } from "./DataCredit";
import { Club, Info, PageHead, Rk } from "./ui";
import { href } from "../paths";

type Scope = "all" | "season";
/** A filter: a job (scores) or a single stat (pct), at least `min` out of 100 among the role. */
interface Filter { kind: "job" | "stat"; key: string; min: number }
interface Row { id: string; player: string; clubs: string[]; minutes: number | null; grp: RatedGroup; rating: number | null; second: boolean }

const STEPS = [50, 60, 70, 80, 90];
const MINUTES = [0, 900, 1350, 1800, 2700];

/** "finder/CB/all/900/j.passing.80/s.aerial_pct.70": role, scope, minutes floor, then the filters. */
function parseArgs(data: PlayerRatings, args: string[]) {
  const g = toGroup(data, args[0]);
  const scope: Scope = args[1] === "season" ? "season" : "all";
  const minutes = Number(args[2]) || 0;
  const filters: Filter[] = args.slice(3).map((a) => a.split(".")).filter((x) => x.length === 3 && (x[0] === "j" || x[0] === "s"))
    .map(([k, key, m]) => ({ kind: k === "j" ? "job" as const : "stat" as const, key, min: Math.max(0, Math.min(99, Number(m) || 0)) }));
  return { g, scope, minutes, filters };
}

export function Finder({ data, args }: { data: PlayerRatings; args: string[] }) {
  const GROUPS = groupList(data).filter((g) => g !== "GK" || (data.scores?.GK && Object.keys(data.scores.GK).length));
  const init = useMemo(() => parseArgs(data, args), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [group, setGroup] = useState<PosGroup>(init.g ?? "CB");
  const [scope, setScope] = useState<Scope>(init.scope);
  const [minMinutes, setMinMinutes] = useState(init.minutes);
  const [filters, setFilters] = useState<Filter[]>(init.filters);
  const [withSecond, setWithSecond] = useState(true);
  const season = data.season;
  const sc: Scope = scope === "season" && season ? "season" : "all";
  const jobs = Object.entries(data.scores?.[group] ?? {});
  const stats = radarSpokes(data, group).flatMap((s) => s.stats);
  // Filters only for this role's jobs and stats: switching role keeps the ones that still apply.
  const valid = filters.filter((f) => (f.kind === "job" ? jobs.some(([k]) => k === f.key) : stats.includes(f.key)));
  useEffect(() => {
    const parts = [group, sc, String(minMinutes), ...valid.map((f) => `${f.kind === "job" ? "j" : "s"}.${f.key}.${f.min}`)];
    history.replaceState(null, "", href(`finder/${parts.map(encodeURIComponent).join("/")}`));
  }, [group, sc, minMinutes, valid.map((f) => f.kind + f.key + f.min).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const pool = useMemo<Row[]>(() => {
    const list = sc === "season" ? season?.players ?? [] : data.players;
    return list.filter((p) => (p.main === group || (withSecond && p.alt === group)) && p.groups[group])
      .map((p) => ({ id: p.id, player: p.player, clubs: p.clubs, minutes: p.minutes, grp: p.groups[group]!,
        rating: p.groups[group]!.rating ?? null, second: p.main !== group }));
  }, [data, sc, group, withSecond, season]);
  const value = (r: Row, f: Filter) => (f.kind === "job" ? r.grp.scores?.[f.key] : r.grp.pct[f.key]) ?? null;
  const rows = pool.filter((r) => (r.minutes ?? 0) >= minMinutes && valid.every((f) => { const v = value(r, f); return v != null && v >= f.min; }));

  const statCols = valid.filter((f) => f.kind === "stat").map((f) => f.key);
  const columns = useMemo<Column<Row>[]>(() => [
    { key: "player", label: "Player", value: (r) => r.player, className: "pin" },
    { key: "club", label: "Club", value: (r) => clubName(r.clubs[r.clubs.length - 1] ?? ""), className: "hide-narrow" },
    { key: "minutes", label: "Minutes", value: (r) => r.minutes ?? -1, numeric: true },
    { key: "rating", label: "Rating", value: (r) => r.rating ?? -1, numeric: true },
    ...jobs.map(([s]): Column<Row> => ({ key: `job_${s}`, label: jobLabel(data, group, s).replace(/ \(.*\)$/, ""), numeric: true,
      className: "job-col", value: (r) => r.grp.scores?.[s] ?? -1 })),
    ...statCols.map((k): Column<Row> => ({ key: `st_${k}`, label: data.stats[k]?.label ?? k, numeric: true, value: (r) => r.grp.pct[k] ?? -1 })),
  ], [data, group, jobs.map(([k]) => k).join(), statCols.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const sort = useSort(rows, columns, "rating");

  const setMin = (kind: Filter["kind"], key: string, min: number) => setFilters((fs) => {
    const rest = fs.filter((f) => !(f.kind === kind && f.key === key));
    return min > 0 ? [...rest, { kind, key, min }] : rest;
  });
  const minOf = (kind: Filter["kind"], key: string) => valid.find((f) => f.kind === kind && f.key === key)?.min ?? 0;
  const [addStat, setAddStat] = useState("");
  const n = (sc === "season" ? season?.pop_size[group] : data.pop_size?.[group]) ?? pool.length;
  const best = sort.sorted[0];

  return (
    <section>
      <PageHead><h1>Player finder</h1></PageHead>
      <p className="lede head-row">Set a floor on any job or stat and see who clears it: {rows.length} of {pool.length} {GROUP_PLURAL[group]}.
        <Info label="About the finder">Every figure is out of 100 against the {n} {GROUP_PLURAL[group]}{sc === "season" ? ` in ${season!.season}` : ""}: 80 means
          {" "}better than 80% of them. A job is the average of its stats' ranks; stats where lower is better (dribbled past, say) are already turned
          {" "}round. Figures are adjusted for opponents and possession as in the ratings. Minutes are FBref's.</Info>
      </p>
      <DataCredit source={data.source} minutes={data.samples?.minutes} through={data.through} league={!!data.league_prior?.used} />
      {n < SMALL_GROUP && <p className="freshness behind"><span><b>A small group: {n} {GROUP_PLURAL[group]}.</b>{" "}One player's figures move everyone's ranks a lot here.</span></p>}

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
        <button className="chip" aria-pressed={!withSecond} onClick={() => setWithSecond(!withSecond)}>Hide second roles</button>
        <label className="finder-field">Minutes
          <select value={minMinutes} onChange={(e) => setMinMinutes(Number(e.target.value))}>
            {MINUTES.map((m) => <option key={m} value={m}>{m ? `${m.toLocaleString()}+` : "Any"}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="finder-filters">
        <legend>At least, out of 100</legend>
        {jobs.map(([k]) => (
          <label key={k} className="finder-field">{jobLabel(data, group, k).replace(/ \(.*\)$/, "")}
            <select value={minOf("job", k)} onChange={(e) => setMin("job", k, Number(e.target.value))}>
              <option value={0}>Any</option>
              {STEPS.map((s) => <option key={s} value={s}>{s}+</option>)}
            </select>
          </label>
        ))}
        {valid.filter((f) => f.kind === "stat").map((f) => (
          <label key={f.key} className="finder-field">{data.stats[f.key]?.label ?? f.key}
            <select value={f.min} onChange={(e) => setMin("stat", f.key, Number(e.target.value))}>
              <option value={0}>Remove</option>
              {STEPS.map((s) => <option key={s} value={s}>{s}+</option>)}
            </select>
          </label>
        ))}
        <label className="finder-field">Add a stat
          <select value={addStat} onChange={(e) => { if (e.target.value) setMin("stat", e.target.value, 70); setAddStat(""); }}>
            <option value="">Choose…</option>
            {stats.filter((k) => !statCols.includes(k)).map((k) => <option key={k} value={k}>{data.stats[k]?.label ?? k}</option>)}
          </select>
        </label>
        {valid.length > 0 && <button className="chip" onClick={() => setFilters([])}>Clear filters</button>}
      </fieldset>

      <Scroll>
        <table className="role-list jobs-open">
          <thead><tr><th className="n" scope="col">#</th><SortHeaders columns={columns} {...sort} /><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
          <tbody>
            {sort.sorted.map((r, i) => {
              const latest = r.clubs[r.clubs.length - 1];
              const mate = r.id === best?.id ? sort.sorted[1] : best;
              return (
                <tr key={r.id}>
                  <td className="n">{i + 1}</td>
                  <td className="team pin"><a href={playerHref(r.id)}>{r.player}</a>{r.second && <small className="muted"> second role</small>}</td>
                  <td className="hide-narrow">{latest && <Club team={clubName(latest)} link={false} />}</td>
                  <td className="n">{numOr(r.minutes)}</td>
                  <td className="n strong"><Rk v={r.rating}>{r.rating == null ? "–" : pctOrd(r.rating)}</Rk></td>
                  {jobs.map(([s]) => { const v = r.grp.scores?.[s] ?? null; return <td key={s} className="n job-col"><Rk v={v}>{v == null ? "–" : pctOrd(v)}</Rk></td>; })}
                  {statCols.map((k) => { const v = r.grp.pct[k] ?? null; return <td key={k} className="n"><Rk v={v}>{v == null ? "–" : pctOrd(v)}</Rk></td>; })}
                  <td className="n">{mate && <a className="small" href={compareHref(r.id, mate.id, [group, group])}>Compare</a>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      {!rows.length && <p className="note">No {GROUP_ONE[group]} clears every floor. Lower one, or clear the filters.</p>}
      <p className="note">Each figure is out of 100 within the role. A player listed in his second role is measured against that role's group.
        {" "}The address keeps your filters, so the search can be shared.</p>
    </section>
  );
}
