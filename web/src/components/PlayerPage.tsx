import { useEffect, useMemo, useState } from "react";
import type { AppData, PlayerAdvanced, PlayerRatings, PosGroup, ProvisionalPlayer, RatedPlayer } from "../types";
import { clubName, fmtDate, loadProvisional, num, playerHref, plural, teamHref } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { GROUP_ONE, GROUP_PLURAL, SEPARATE_ROLES, fmtStat, statUnit, SMALL_GROUP, asRated, byJobs, cap, cardSource, groupsOf, headlineOf, likely, pctOrd, place, population, rangeEnd } from "./ratingUtil";
import { Jobs } from "./Jobs";
import { Radar, radarSpokes } from "./Radar";
import { Similar } from "./Similar";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";
import { Info, Kit, Rk } from "./ui";
import { href } from "../paths";

/** Counts shown per 90 minutes when the switch is on; minutes, save % and the season itself stay as they are. */
const COUNTS = ["goals", "assists", "shots", "shots_on_target", "tackles_won", "interceptions", "yellow", "red", "saves"] as const;
const FB_COLUMNS: Column<PlayerAdvanced>[] = [
  { key: "season", label: "Season", value: (p) => p.season, className: "pin" },
  { key: "team", label: "Club", value: (p) => clubName(p.team) },
  { key: "minutes", label: "Minutes", value: (p) => p.minutes, numeric: true },
  { key: "goals", label: "Goals", value: (p) => p.goals ?? -1, numeric: true },
  { key: "assists", label: "Assists", value: (p) => p.assists ?? -1, numeric: true },
  { key: "shots", label: "Shots", value: (p) => p.shots ?? -1, numeric: true },
  { key: "shots_on_target", label: "On target", value: (p) => p.shots_on_target ?? -1, numeric: true },
  { key: "tackles_won", label: "Tackles won", value: (p) => p.tackles_won ?? -1, numeric: true },
  { key: "interceptions", label: "Interceptions", value: (p) => p.interceptions ?? -1, numeric: true },
  { key: "yellow", label: "Yellow", value: (p) => p.yellow ?? -1, numeric: true },
  { key: "red", label: "Red", value: (p) => p.red ?? -1, numeric: true },
  { key: "saves", label: "Saves", value: (p) => p.saves ?? -1, numeric: true },
  { key: "save_pct", label: "Save %", value: (p) => p.save_pct ?? -1, numeric: true },
];
const dash = (v: number | null | undefined) => (v == null ? "–" : v);

/** "a, b and c" */
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The FBref sentence for one season, worded for the player's position: goals, assists and
 * shots for attackers; tackles and interceptions first for defenders; saves and clean sheets
 * for keepers. Zero and missing figures are left out rather than written as "0 tackles".
 */
function seasonSentence(f: PlayerAdvanced, current: string, withClub: boolean) {
  const code = (f.position ?? "").slice(0, 2);
  const when = (f.season === current ? `In ${f.season} so far` : `In ${f.season}`) + (withClub ? `, with ${clubName(f.team)}` : "");
  const has = (v: number | null | undefined): v is number => v != null && v > 0;
  const per90 = (v: number) => (f.minutes >= 270 ? (v / (f.minutes / 90)).toFixed(2) : null);
  const mins = `${f.minutes.toLocaleString()} minutes`;
  if (code === "GK") {
    const saves = f.saves != null ? `${plural(f.saves, "save")}${f.save_pct != null ? ` at ${/^(8|11|18)/.test(String(f.save_pct)) ? "an" : "a"} ${f.save_pct}% save rate` : ""}` : null;
    const cs = f.clean_sheets == null ? null : f.clean_sheets === 0 ? "no clean sheets" : plural(f.clean_sheets, "clean sheet");
    return `${when}: ${andList([mins, ...[saves, cs].filter((x): x is string => !!x)])}.`;
  }
  const g = f.goals ?? 0, a = f.assists ?? 0;
  const attack = [has(f.goals) || code === "FW" ? plural(g, "goal") : null, has(f.assists) ? plural(a, "assist") : null];
  const shots = has(f.shots) ? `${plural(f.shots, "shot")}${has(f.shots_on_target) ? ` (${f.shots_on_target} on target)` : ""}` : null;
  const defend = [has(f.tackles_won) ? plural(f.tackles_won, "tackle") + " won" : null, has(f.interceptions) ? plural(f.interceptions, "interception") : null];
  const keep = (xs: (string | null)[]) => xs.filter((x): x is string => !!x);
  if (code === "DF") {
    const list = andList([mins, ...keep(defend), ...keep(attack)]);
    const rate = per90((f.tackles_won ?? 0) + (f.interceptions ?? 0));
    return `${when}: ${list}.${rate && (f.tackles_won || f.interceptions) ? ` That is ${rate} tackles won and interceptions per 90 minutes.` : ""}`;
  }
  const items = code === "MF" ? [...keep(attack), ...keep(defend)] : [...keep(attack), ...keep([shots])];
  const rate = per90(g + a);
  return `${when}: ${andList([mins, ...items])}.${rate && g + a > 0 ? ` That is ${rate} goals and assists per 90 minutes.` : ""}`;
}

/** Which ratings the page shows: every new-format season, or the season in progress on its own (spec B8, round 3). */
type Scope = "all" | "season";
/** One player's ratings in one scope, in the rated-player shape: the full list, a provisional rating or this season. */
interface View {
  p: RatedPlayer; role: PosGroup; roles: PosGroup[]; minutes: number | null; provisional: boolean; scope: Scope;
  /** Players in a role's group: the place "4 of 77" is out of this. */
  n: (g: PosGroup) => number;
}

/** The views a player has: All seasons (rated, else provisional) and This season, each only where he has one.
 *  `provisional` is the list from provisional.json (players.json carries it empty), null until it arrives. */
function viewsOf(PR: PlayerRatings, id: string, provisional: ProvisionalPlayer[] | null): Partial<Record<Scope, View>> {
  const out: Partial<Record<Scope, View>> = {};
  const full = (g: PosGroup) => PR.pop_size?.[g] ?? population(PR, g).length;
  const rated = PR.players.find((p) => p.id === id);
  const roles = (p: RatedPlayer) => groupsOf(p).filter((g) => p.groups[g]);
  if (rated) out.all = { p: rated, role: headlineOf(rated), roles: roles(rated), minutes: rated.minutes, provisional: false, scope: "all", n: full };
  else {
    const prov = provisional?.find((p) => p.id === id);
    if (prov) {
      const p = asRated(prov);
      out.all = { p, role: p.main, roles: [p.main], minutes: prov.minutes, provisional: true, scope: "all", n: full };
    }
  }
  const sp = PR.season?.players.find((p) => p.id === id);
  if (sp && PR.season) {
    const p = asRated(sp), sizes = PR.season.pop_size;
    out.season = { p, role: sp.headline, roles: roles(p), minutes: sp.minutes, provisional: false, scope: "season", n: (g) => sizes[g] ?? 0 };
  }
  return out;
}

export function PlayerPage({ data, id }: { data: AppData; id: string }) {
  const P = data.players, PR = data.player_ratings;
  // Every source is matched on the player's id, never his name, so two people with one name stay apart.
  const total = P.all.find((p) => p.id === id);
  const seasons = useMemo(() => (["2024/25", "2025/26", "2026/27"] as const).filter((s) => P[s].some((p) => p.id === id)), [P, id]);
  const fb = useMemo(() => (P.advanced ?? []).filter((p) => p.id === id), [P.advanced, id]);
  // The provisional ratings come in their own file; a failed fetch only leaves them out (an empty list).
  const [provisional, setProvisional] = useState<ProvisionalPlayer[] | null>(null);
  useEffect(() => { loadProvisional().then(setProvisional, () => setProvisional([])); }, []);
  const views = useMemo(() => viewsOf(PR, id, provisional), [PR, id, provisional]);
  const [pick, setPick] = useState<Scope>("all");
  const scope: Scope | null = views[pick] ? pick : views.all ? "all" : views.season ? "season" : null;
  const view = scope ? views[scope]! : null;
  const rated = PR.players.find((p) => p.id === id);
  // The label: his name, with his club where another player has the same name.
  const player = rated?.player ?? view?.p.player ?? fb[0]?.player ?? total?.player ?? id;
  const [per90, setPer90] = useState(false);
  const scale = (p: PlayerAdvanced, k: string) => {
    const v = (p as unknown as Record<string, number | null>)[k];
    return v == null || !per90 || !(COUNTS as readonly string[]).includes(k) ? v : p.minutes ? v / (p.minutes / 90) : null;
  };
  const columns = useMemo<Column<PlayerAdvanced>[]>(() => FB_COLUMNS.map((c) =>
    (COUNTS as readonly string[]).includes(c.key) ? { ...c, value: (p: PlayerAdvanced) => scale(p, c.key) ?? -1 } : c), [per90]); // eslint-disable-line react-hooks/exhaustive-deps
  const fbSort = useSort(fb, columns, "season");

  // A player with nothing else may still have a provisional rating: wait for that file before saying "No player".
  if (!total && !seasons.length && !fb.length && !view && provisional === null) return null;
  if (!total && !seasons.length && !fb.length && !view) {
    // An old link by a name two players share ("#player/Alisson"): offer both.
    const plain = (t: string) => t.replace(/ /g, "-").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const want = plain(decodeURIComponent(id));
    const same = [...new Map([...PR.players, ...(P.advanced ?? [])]
      .filter((p) => plain(p.player.replace(/ \([^)]*\)$/, "")) === want).map((p) => [p.id, p.player])).entries()];
    if (same.length) {
      return <section><h1>Which {same[0][1].replace(/ \([^)]*\)$/, "")}?</h1>
        <p className="lede">{same.map(([i, n], k) => <span key={i}>{k > 0 && " or "}<a href={playerHref(i)}>{n}</a></span>)}</p></section>;
    }
    return <section><h1>No player “{player}”</h1><p className="lede"><a href={href("players")}>Back to the player leaders</a></p></section>;
  }

  const latest = fb.slice().sort((a, b) => b.season.localeCompare(a.season))[0];
  const fbMinutes = fb.reduce((s, p) => s + p.minutes, 0);
  const club = total?.club ?? (latest ? clubName(latest.team) : undefined);
  const clubs = [...new Set(fb.length ? fb.map((f) => clubName(f.team)) : club ? [club] : [])];
  const current = Object.keys(data.seasons).sort().slice(-1)[0];
  // FBref's figures for the season in progress stop at Matchday 5 or 6 depending on the club: say where.
  const cov = P.coverage;
  const fbNow = fb.find((f) => f.season === cov.season);
  const fbClub = fbNow ? clubName(fbNow.team) : null;
  const fbThrough = fbClub ? cov.stats[fbClub] : undefined;
  // Each season's row names its source: FBref for finished seasons, UEFA's feed for the one in progress.
  const srcOf = (f: { source?: string }) => f.source ?? "FBref";
  const fbSrc = [...new Set(fb.map(srcOf))].join(" and ") || cov.stats_source;
  const sources = fbThrough ? `For ${cov.season}, ${fbNow ? srcOf(fbNow) : cov.stats_source} runs through Matchday ${fbThrough.matchday} for ${fbClub} (${fmtDate(fbThrough.date)}).` : null;

  const head = total
    ? { value: total.goals, label: `Goals · ${plural(total.assists, "assist")}` }
    : { value: fbMinutes.toLocaleString(), label: `Minutes, ${fbSrc}` };

  // The card: his record as the headline, then goals, assists, his headline rating and minutes.
  const card = (): CardSpec => {
    const since = `since ${[...seasons, ...fb.map((f) => f.season)].sort()[0] ?? "2024/25"}`;
    const goals = total?.goals ?? fb.reduce((x, f) => x + (f.goals ?? 0), 0);
    const assists = total?.assists ?? fb.reduce((x, f) => x + (f.assists ?? 0), 0);
    const matches = total?.matches;
    const headline = matches != null
      ? `${player}: ${plural(goals, "goal")} and ${plural(assists, "assist")} in ${plural(matches, "Champions League match", "Champions League matches")} ${since}`
      : `${player}: ${fbMinutes.toLocaleString()} Champions League minutes ${since}`;
    const stats: CardSpec["stats"] = [{ value: String(goals), label: "goals" }, { value: String(assists), label: "assists" }];
    const v = view?.p.groups[view.role]?.rating, r = view?.p.ci?.rating?.[view.role];
    if (view && v != null) {
      stats.push({ value: [{ text: pctOrd(v), tone: "a" }],
        label: `${GROUP_ONE[view.role]} rating${view.provisional ? " (provisional)" : ""}${scope === "season" ? `, ${PR.season?.season}` : ""}, out of 100 against ${view.n(view.role)} ${GROUP_PLURAL[view.role]}${r ? `, ${likely(r)}` : ""}` });
    }
    stats.push({ value: fbMinutes ? fbMinutes.toLocaleString() : "–", label: `minutes, from ${fbSrc}` });
    return {
      kicker: `${cardSource(PR).kicker}Scouting report${club ? ` · ${club}` : ""}${view ? ` · ${GROUP_ONE[view.role]}` : ""}`,
      headline, stats,
      sample: [matches != null ? plural(matches, "match", "matches") : null,
        view ? `rating from ${PR.source} statistics` : null,
        fb.length ? [...new Set(fb.map(srcOf))].map((src) => `${src} ${[...new Set(fb.filter((f) => srcOf(f) === src).map((f) => f.season))].sort().join(", ")}`).join(" · ") : null].filter(Boolean).join(" · "),
      date: `data to ${fmtDate(data.generated)}${cardSource(PR).date}`,
      file: player,
    };
  };

  return (
    <>
      <div className="report-head">
        <div>
          <p className="crumb"><a href={href("players")}>Players</a>{club && <> / <Kit team={club} /><a href={teamHref(club)}>{club}</a></>}</p>
          <h1>{player}</h1>
        </div>
        <div className="headline-stat"><b>{head.value}</b><span>{head.label}<Info label="About this figure" end>Champions League, new format only{total ? ", UEFA's official figures" : `, from ${fbSrc}`}.</Info></span></div>
      </div>

      <div className="summary">
        {total ? <p>{plural(total.matches, "match", "matches")} for {andList(clubs.length ? clubs : [total.club])}.</p>
          : clubs.length > 0 && <p>For {andList(clubs)}.</p>}
        {view && (
          <>
            <RatingHead PR={PR} view={view} scope={scope!} views={views} onPick={setPick} />
            <RoleRatings view={view} />
            {byJobs(PR, view.role) && (
              <details className="worked-out">
                <summary>How this is worked out</summary>
                <p className="note">The rating is the weighted mean of these jobs, each out of 100 against the {GROUP_PLURAL[view.role]}. <a href={href("methods")}>Methods</a></p>
                <Jobs data={PR} p={view.p} group={view.role} />
              </details>
            )}
          </>
        )}
        {sources && <p className="sources">{sources}</p>}
      </div>
      <DataCredit source={PR.source} minutes={PR.samples?.minutes} through={PR.through} league={!!PR.league_prior?.used} />
      <Share card={card} />

      {view && <PlayerStats PR={PR} view={view} />}

      {fb.length > 0 && (
        <section>
          <h2 className="section-rule head-row">Season by season
            {latest && <Info label="Latest season in words">{seasonSentence(latest, current, clubs.length > 1)}</Info>}</h2>
          <div className="controls" role="group" aria-label="Figures">
            <button className="chip" aria-pressed={!per90} onClick={() => setPer90(false)}>Totals</button>
            <button className="chip" aria-pressed={per90} onClick={() => setPer90(true)}>Per 90</button>
          </div>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={columns} {...fbSort} /></tr></thead>
              <tbody>
                {fbSort.sorted.map((p) => (
                  <tr key={p.season + p.team}>
                    <td className="team pin">{p.season}</td><td className="team"><a href={teamHref(clubName(p.team))}>{clubName(p.team)}</a></td>
                    <td className="n">{num(p.minutes)}</td>
                    {(["goals", "assists", "shots", "shots_on_target", "tackles_won", "interceptions", "yellow", "red", "saves"] as const).map((k) => {
                      const v = scale(p, k);
                      return <td key={k} className="n">{v == null ? "–" : per90 ? v.toFixed(2) : v}</td>;
                    })}
                    <td className="n">{dash(p.save_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note head-row"><span>Champions League only. {[...new Set(fb.map(srcOf))].map((src) => `${src}: ${[...new Set(fb.filter((f) => srcOf(f) === src).map((f) => f.season))].sort().join(", ")}`).join("; ")}. A dash means no figure{fb.some((f) => srcOf(f) === "UEFA") ? " (UEFA's feed has no tackles won in FBref's sense or interceptions)" : ""}.</span><Info label="About names">Two players who share a name are kept apart.</Info></p>
        </section>
      )}
    </>
  );
}


/** The headline: "Central midfielder · 91", the likely range and the group under it, and the All seasons / This
 *  season switch (spec B2, B8 round 3; A4 round 4 for a provisional rating). */
function RatingHead({ PR, view, scope, views, onPick }: { PR: PlayerRatings; view: View; scope: Scope;
  views: Partial<Record<Scope, View>>; onPick: (s: Scope) => void }) {
  const g = view.role, v = view.p.groups[g]?.rating, r = view.p.ci?.rating?.[g], n = view.n(g);
  const range = r ? `likely ${rangeEnd(r[0])}–${rangeEnd(r[1])}` : null;
  const under = view.provisional
    ? [`small sample: ${view.minutes != null ? `${view.minutes.toLocaleString()} minutes` : "under 900 minutes"}`, range].filter(Boolean).join(", ")
    : [range, `against ${n} ${GROUP_PLURAL[g]}`].filter(Boolean).join(", ");
  const season = PR.season;
  return (
    <div className="rating-head">
      {views.all && views.season && (
        <div className="controls" role="group" aria-label="Which matches">
          <button className="chip" aria-pressed={scope === "all"} onClick={() => onPick("all")}>All seasons</button>
          <button className="chip" aria-pressed={scope === "season"} onClick={() => onPick("season")}>This season</button>
        </div>
      )}
      <p className="rating-big">
        <a href={href(`ratings/${g}`)}>{cap(GROUP_ONE[g])}</a> · <b>{v == null ? "–" : pctOrd(v)}</b>
        {view.provisional && <span className="muted"> (provisional)</span>}
      </p>
      <p className="rating-under head-row"><span>{under}{n < SMALL_GROUP ? " (a small group)" : ""}</span>
        <Info label="About this rating">
          {v == null ? "No figure for this role in Sportmonks. " : ""}
          Out of 100 against the {GROUP_PLURAL[g]} with {scope === "season" ? `${season?.min_minutes}+ minutes in ${season?.season}` : `${PR.min_minutes}+ minutes`};
          {" "}the likely range is where 90% of resamples of his matches put it.
          {view.provisional ? ` Provisional: under ${PR.min_minutes} minutes, so it is measured against the rated players without joining them.` : ""}
          {g !== view.p.main ? ` Shown in his best-rated role; his main role by minutes is ${GROUP_ONE[view.p.main]}.` : ""}
        </Info></p>
    </div>
  );
}


/** Every role he is rated in, each linking to that role's list: "Attacking midfielder 69 (main role) · Central
 *  midfielder 81 (second role)". Each is worked out separately (SEPARATE_ROLES). */
/** Role fit: how his numbers would rate in the outfield roles he has not played, best first. */
function RoleFit({ fit }: { fit: RatedPlayer["fit"] }) {
  const parts = Object.entries(fit ?? {}).filter((x): x is [PosGroup, number] => x[1] != null).sort((a, b) => b[1] - a[1]);
  if (!parts.length) return null;
  return (
    <p className="muted role-share head-row">
      <span>Measured in other roles: {parts.map(([g, v], i) => <span key={g}>{i > 0 && " · "}{cap(GROUP_ONE[g])} <Rk v={v}>{pctOrd(v)}</Rk></span>)}</span>
      <Info label="About role fit">His own matches rated against each other role's players, the way a second role is: the same stats, adjustments
        {" "}and sample-size discount. He has not played there, so it shows how his numbers would rank in that group, not how he would
        {" "}handle the position (a winger's tackling says little about defending a penalty box).</Info>
    </p>
  );
}

function RoleRatings({ view }: { view: View }) {
  if (!view.roles.length) return null;
  return (
    <div className="role-ratings">
      <p className="head-row"><b>Ratings by role</b>
        <Info label="About ratings by role">{SEPARATE_ROLES} A second role is one he started at least a quarter of his
        {" "}starting minutes in.</Info></p>
      <ul>
        {view.roles.map((g) => {
          const v = view.p.groups[g]!.rating, r = view.p.ci?.rating?.[g], n = view.n(g);
          return (
            <li key={g}>
              <a href={href(`ratings/${g}`)}>{cap(GROUP_ONE[g])}</a>{" "}
              <b>{v == null ? "–" : pctOrd(v)}</b>
              {r && <small className="muted"> {rangeEnd(r[0])}–{rangeEnd(r[1])} likely</small>}
              <small className="muted"> ({g === view.p.main ? "main role" : "second role"}, of {n}{n < SMALL_GROUP ? ", a small group" : ""})</small>
            </li>
          );
        })}
      </ul>
      <RoleShare share={view.p.role_share} />
      {view.scope === "all" && !view.provisional && <RoleFit fit={view.p.fit} />}
      {view.p.league_prior && <p className="muted role-share">Pulled towards his top-5 league figures, not the role's average (see Methods).</p>}
    </div>
  );
}

/** The minutes behind his roles, as shares of his starting minutes (a share, not minutes: Sportmonks' terms). */
function RoleShare({ share }: { share?: RatedPlayer["role_share"] }) {
  const parts = Object.entries(share ?? {}).filter(([, v]) => v != null && v > 0) as [PosGroup, number][];
  if (!parts.length) return null;
  return (
    <p className="muted role-share">
      Where he started, by share of his starting minutes: {parts.map(([g, v]) => `${cap(GROUP_ONE[g])} ${v}%`).join(" · ")}.
    </p>
  );
}


/** His stats per 90, each with his place among the role ("4 of 77"): the rated stats under the job they belong to,
 *  then the rest folded away (spec B4, B5 round 3). The numbers the rating is built from, in one readable table. */
function PlayerStats({ PR, view }: { PR: PlayerRatings; view: View }) {
  const g = view.role, grp = view.p.groups[g], p = view.p;
  if (!grp) return null;
  const jobs = Object.entries(PR.scores?.[g] ?? {});
  const inJobs = new Set(jobs.flatMap(([, j]) => j.stats));
  const keeper = g === "GK";
  // the rest: what a reader expects for the role, skipping keeper stats for outfielders and figures he has none of
  const rest = Object.keys(PR.stats).filter((k) => !inJobs.has(k) && p.per90[k] != null
    && (keeper || !["save_pct", "goals_against", "clean_sheets"].includes(k)));
  const n = view.n(g);
  // The unit (unless per 90, or the label already says it) and whether lower is better.
  const note = (k: string) => {
    const u = statUnit(k), st = PR.stats[k];
    return [u !== "per 90" && !st.label.includes(u) ? u : "", st.lower_is_better ? "lower is better" : ""].filter(Boolean).join(", ");
  };
  const row = (k: string) => {
    const pc = grp.pct[k], st = PR.stats[k];
    return (
      <tr key={k}>
        <td className="pin">{st.label}{note(k) && <small className="muted"> {note(k)}</small>}</td>
        <td className="n">{fmtStat(k, p.per90[k])}</td>
        <td className="n"><Rk v={pc ?? null}>{place(grp.rank?.[k], n)}</Rk></td>
      </tr>
    );
  };
  const headRow = <thead><tr><th scope="col">Stat</th><th scope="col" className="n">Per 90</th><th scope="col" className="n">Place</th></tr></thead>;
  return (
    <section>
      <h2 className="section-rule head-row">Stats per 90
        <Info label="About these stats">Per 90 minutes over
        {" "}the matches this rating uses, from {PR.source} statistics, as recorded (before the adjustments the rating makes);
        {" "}percentages are rates. The place is among the {n} {GROUP_PLURAL[g]}, 1 being the best, already turned round
        {" "}where lower is better.{view.provisional ? " He is not in that group, so the place is where he would stand." : ""}</Info></h2>
      <div className="profile-grid">
        <Radar data={PR} g={g} series={[{ name: p.player, pct: grp.pct, tone: "a" }]} />
        <Similar me={p} g={g} keys={radarSpokes(PR, g).flatMap((j) => j.stats)}
          pool={view.scope === "season" ? (PR.season?.players ?? []) : PR.players} />
      </div>
      <Scroll>
        <table className="player-stats">
          {headRow}
          {jobs.filter(([, j]) => j.stats.length).map(([key, j]) => (
            <tbody key={key}>
              <tr className="group-row"><th colSpan={3} scope="rowgroup">{j.label}</th></tr>
              {j.stats.map(row)}
            </tbody>
          ))}
        </table>
      </Scroll>
      {rest.length > 0 && (
        <details className="more-stats">
          <summary>Other stats, not in the rating ({rest.length})</summary>
          <Scroll>
            <table className="player-stats">{headRow}<tbody>{rest.map(row)}</tbody></table>
          </Scroll>
        </details>
      )}
    </section>
  );
}
