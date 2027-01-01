import { useEffect, useMemo, useRef, useState } from "react";
import type { PlayerRatings, PosGroup, RatedPlayer, Season } from "../types";
import { clubName, fmtDate, fromSlug, num, numOr, playerHref } from "../data";
import { GROUP_ONE, GROUP_PLURAL, asRated, byJobs, cap, jobLabel, toGroup, clearestHeadline, compareHref, fmtRange, fmtStat, groupsOf, headlineOf, pctOrd, place, rangeEnd, statUnit, verdict, cardSource, cardVerdict } from "./ratingUtil";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";
import { Radar } from "./Radar";
import { Club, Info, PageHead, Rk } from "./ui";
import { href } from "../paths";

/** All seasons, or the season in progress on its own (spec B5, round 4). */
type Scope = "all" | "season";
/** All matches, or only those against the season's top 8: one column at a time (spec B2, round 4). */
type Lens = "all" | "big";

/** Pick one player by typing: the list offers every rated player; only an exact name is taken. */
function Picker({ label, value, names, onPick, tone }: { label: string; value: string; names: string[]; onPick: (n: string) => void; tone: "a" | "b" }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `pick-${label.replace(/\W/g, "")}`;
  return (
    <label className={`picker ${tone}`}>
      <span>{label}</span>
      <input list={`${id}-list`} value={text} aria-label={label} autoComplete="off"
        onChange={(e) => { setText(e.target.value); if (names.includes(e.target.value)) onPick(e.target.value); }}
        onBlur={() => setText(value)} />
      <datalist id={`${id}-list`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

const article = (s: string) => `${/^[aeiou]/.test(s) ? "an" : "a"} ${s}`;

/** One player's head: name, clubs, a role switch where he has two, and his rating in that role with its range. */
function Side({ p, group, setGroup, tone, n }: { p: RatedPlayer; group: PosGroup; setGroup: (g: PosGroup) => void; tone: "a" | "b"; n: number }) {
  const roles = groupsOf(p).filter((g) => p.groups[g]);
  const v = p.groups[group]?.rating, r = p.ci?.rating?.[group];
  return (
    <div className={`cmp-head ${tone}`}>
      <h2><a href={playerHref(p.id)}>{p.player}</a></h2>
      <p className="muted">{p.clubs.map((c, i) => <span key={c}>{i > 0 && " "}<Club team={clubName(c)} link={false} /></span>)} · {numOr(p.minutes)} min</p>
      <p className="rating-big">{cap(GROUP_ONE[group])} · <b>{v == null ? "–" : pctOrd(v)}</b></p>
      <p className="rating-under">{r ? `likely ${rangeEnd(r[0])}–${rangeEnd(r[1])}, ` : ""}against {n} {GROUP_PLURAL[group]}</p>
      {roles.length > 1 && (
        <div className="controls tight">
          {roles.map((g) => (
            <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>
              As {article(GROUP_ONE[g])}{g === p.main ? "" : " (second role)"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The roles a pair starts in: a role both are rated in (either's headline role first), else each in his own
 *  headline role (spec C3, round 1). */
function defaultRoles(A: RatedPlayer, B: RatedPlayer): [PosGroup, PosGroup] {
  const ga = groupsOf(A), gb = groupsOf(B);
  const shared = [headlineOf(A), headlineOf(B), A.main, B.main, ...ga].find((g) => ga.includes(g) && gb.includes(g));
  return shared ? [shared, shared] : [headlineOf(A), headlineOf(B)];
}

/** The rated stats grouped by job (spec B4, round 4): the first role's jobs, then any stat only the second role
 *  is rated on under its job. Positions rated without jobs (FBref) come as one list. */
function jobGroups(data: PlayerRatings, ga: PosGroup, gb: PosGroup) {
  if (!byJobs(data, ga) && !byJobs(data, gb)) return [{ key: "rated", label: "Rated stats", stats: [...new Set([...data.features[ga], ...data.features[gb]])] }];
  const seen = new Set<string>(), out: { key: string; label: string; stats: string[] }[] = [];
  for (const g of [...new Set([ga, gb])]) {
    for (const [j, d] of Object.entries(data.scores?.[g] ?? {})) {
      const stats = d.stats.filter((k) => !seen.has(k));
      stats.forEach((k) => seen.add(k));
      if (!stats.length) continue;
      const have = out.find((x) => x.key === j);
      if (have) have.stats.push(...stats); else out.push({ key: j, label: d.label, stats });
    }
  }
  return out;
}

export function Compare({ data, args, generated }: { data: PlayerRatings; args: string[]; generated: string }) {
  const season = data.season;
  const [scope, setScope] = useState<Scope>("all");
  const [lens, setLens] = useState<Lens>("all");
  // This season: the season list read as rated players (no top-8 lines or seasonal extras there).
  const seasonList = useMemo(() => (season?.players ?? []).map((p) => asRated({ ...p, seasons: [season!.season] })), [season]);
  const seasonIds = useMemo(() => new Set(seasonList.map((p) => p.id)), [seasonList]);
  // Picked by label (unique: the club is added where two players share a name); links carry ids.
  const byName = new Map(data.players.map((p) => [p.player, p]));
  const byId = new Map(data.players.map((p) => [p.id, p.player]));
  const names = [...byName.keys()].sort((x, y) => x.localeCompare(y));
  const pick = (n: string | undefined, fallback: string) =>
    (n && (byId.get(n) ?? byId.get(decodeURIComponent(n)))) ?? fromSlug(n, names) ?? (byName.has(fallback) ? fallback : names[0]);
  const [a, setA] = useState(() => pick(args[0], "Vitinha"));
  const [b, setB] = useState(() => pick(args[1], "Declan Rice"));
  const A0 = byName.get(a)!, B0 = byName.get(b)!;
  // This season only where both have a This season rating (270+ minutes in it).
  const canSeason = !!season && seasonIds.has(A0.id) && seasonIds.has(B0.id);
  const sc: Scope = scope === "season" && canSeason ? "season" : "all";
  const A = sc === "season" ? seasonList.find((p) => p.id === A0.id)! : A0;
  const B = sc === "season" ? seasonList.find((p) => p.id === B0.id)! : B0;
  const nOf = (g: PosGroup) => (sc === "season" ? season?.pop_size[g] : data.pop_size?.[g]) ?? data.players.filter((p) => p.main === g).length;
  // A link names the two roles ("#compare/A/B/CM/AM"); without them, the default roles.
  const [ga0, gb0] = defaultRoles(A, B);
  const role = (p: RatedPlayer, g: string | undefined, fallback: PosGroup) => {
    const r = toGroup(data, g);
    return r && groupsOf(p).includes(r) ? r : fallback;
  };
  const [gaPick, setGa] = useState<PosGroup>(() => role(A, args[2], ga0)), [gbPick, setGb] = useState<PosGroup>(() => role(B, args[3], gb0));
  // A role he has no rating in this scope (This season can differ) falls back to the default.
  const ga = A.groups[gaPick] ? gaPick : ga0, gb = B.groups[gbPick] ? gbPick : gb0;
  // A new pair of players (by id: the data can be rebuilt) starts in its default roles again.
  const pairId = `${A0.id}/${B0.id}`, first = useRef(pairId);
  useEffect(() => {
    if (pairId === first.current) return;
    first.current = pairId;
    const [x, y] = defaultRoles(A0, B0);
    setGa(x); setGb(y);
  }, [pairId, A0, B0]);
  // Keep the exact view in the address so it can be shared, without the jump to the top a hash change makes.
  useEffect(() => { history.replaceState(null, "", compareHref(A.id, B.id, [ga, gb])); }, [ga, gb, A.id, B.id]);

  const topN = data.big_games?.top_n ?? 8, minBig = data.big_games?.min_minutes ?? 270;
  const big = lens === "big" && sc === "all" && data.big_games != null;
  const groups = jobGroups(data, ga, gb);
  const keys = groups.flatMap((x) => x.stats);
  const ra = A.groups[ga]?.rating, rb = B.groups[gb]?.rating;
  const same = ga === gb;
  const mins = (x: number | null, y: number | null) => `${numOr(x)} v ${numOr(y)} min`;
  const rv = verdict({ name: a, range: A.ci?.rating[ga] }, { name: b, range: B.ci?.rating[gb] }, false,
    `${A.ci?.matches ?? "–"} v ${B.ci?.matches ?? "–"} matches`);
  // The figures behind the verdict: in one role the rating and its jobs; across two roles the per-90 stats both have.
  const statItems = keys.filter((k) => A.per90[k] != null && B.per90[k] != null).map((k) => {
    const v = verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, data.stats[k].lower_is_better, "");
    const x = A.per90[k]!, y = B.per90[k]!;
    const gap = same ? Math.abs((A.groups[ga]?.pct[k] ?? 50) - (B.groups[gb]?.pct[k] ?? 50))
      : Math.max(x, y) > 0 ? (100 * Math.abs(x - y)) / Math.max(x, y) : 0;
    return { key: k, label: data.stats[k].label, edge: v.edge, gap, v };
  });
  const jobItems = (same ? Object.keys(data.scores?.[ga] ?? {}) : []).map((s) => {
    const x = A.groups[ga]?.scores?.[s] ?? null, y = B.groups[gb]?.scores?.[s] ?? null;
    const v = verdict({ name: a, range: A.ci?.scores?.[ga]?.[s] }, { name: b, range: B.ci?.scores?.[gb]?.[s] }, false, "");
    return { key: s, label: data.scores?.[ga]?.[s]?.label ?? s, edge: v.edge, gap: x != null && y != null ? Math.abs(x - y) : 0, v, x, y };
  });
  const ratingItems = same && ra != null && rb != null ? [{ key: "rating", label: "rating", edge: rv.edge, gap: Math.abs(ra - rb) }] : [];
  const jobs = same && byJobs(data, ga);
  const title = clearestHeadline(a, b, jobs ? [...ratingItems, ...jobItems] : [...ratingItems, ...statItems],
    jobs ? "the rating or any part of it" : "any stat");
  // Notes that change how to read the pair: different roles, a keeper against an outfielder, very uneven minutes.
  const notes = [
    !same && "Different roles: each rated against his own role, not like for like.",
    (ga === "GK") !== (gb === "GK") && "A goalkeeper and an outfield player share almost no stats.",
    (() => {
      const [x, y] = [A.minutes, B.minutes];
      if (x == null || y == null || Math.min(x, y) >= Math.max(x, y) / 2) return null;
      const [lo, hi] = x < y ? [A, B] : [B, A];
      return `${lo.player} has under half ${hi.player}'s minutes (${num(lo.minutes!)} v ${num(hi.minutes!)}), so his figures are less certain.`;
    })(),
  ].filter((t): t is string => !!t);
  // One button for each role either player is rated in; it needs both to be rated there.
  const bothAs = [...new Set([...groupsOf(A), ...groupsOf(B)])].filter((g) => A.groups[g] || B.groups[g]).map((g) => ({
    g, missing: [A, B].filter((p) => !p.groups[g]).map((p) => p.player),
  }));

  // The card: the verdict as headline; the two ratings, then the jobs (or stats) where the two differ most.
  const card = (): CardSpec => {
    const pair = (x: string, y: string) => [{ text: x, tone: "a" as const }, { text: " v ", tone: "mute" as const }, { text: y, tone: "b" as const }];
    const ord = (v: number | null | undefined) => (v == null ? "–" : pctOrd(v));
    const head = ratingItems.length ? [{ value: pair(ord(ra), ord(rb)), label: `Rating out of 100, against ${nOf(ga)} ${GROUP_PLURAL[ga]}: ${cardVerdict(rv, ratingItems[0].gap)}` }]
      : [{ value: pair(ord(ra), ord(rb)), label: `Ratings out of 100: ${a} among ${GROUP_PLURAL[ga]}, ${b} among ${GROUP_PLURAL[gb]}` }];
    const jobCards = jobs ? jobItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 3)
      .map((i) => ({ value: pair(ord(i.x), ord(i.y)), label: `${jobLabel(data, ga, i.key)}, out of 100: ${cardVerdict(i.v, i.gap)}` })) : [];
    const picks = jobs ? [] : statItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 3);
    return {
      kicker: cardSource(data).kicker + `Compare players · ${same ? `as ${GROUP_PLURAL[ga]}` : `${GROUP_ONE[ga]} v ${GROUP_ONE[gb]}`}${sc === "season" ? ` · ${season!.season}` : ""}`,
      headline: title,
      note: same ? undefined : "Different roles: each rated against his own role, not like for like",
      stats: [...head, ...jobCards, ...picks.map(({ key: k, v, gap }) => ({
        value: pair(fmtStat(k, A.per90[k] ?? null), fmtStat(k, B.per90[k] ?? null)),
        label: `${data.stats[k].label} ${statUnit(k)}: ${cardVerdict(v, gap)}`,
      }))],
      sample: `${a} ${numOr(A.minutes)} min, ${b} ${numOr(B.minutes)}${sc === "season" ? `, ${season!.season}` : `, ${[...new Set([...A.seasons, ...B.seasons])].sort()[0] ?? "2024/25"} on`}`,
      date: `data to ${fmtDate(generated)}${cardSource(data).date}`,
      file: same ? `${a} v ${b} as ${GROUP_PLURAL[ga]}` : `${a} (${GROUP_ONE[ga]}) v ${b} (${GROUP_ONE[gb]})`,
    };
  };

  /** One player's figure for a stat: the per 90, and under it his place among his role (all matches) or his
   *  rank out of 100 against the top 8 (spec B3, round 4). */
  const figure = (p: RatedPlayer, g: PosGroup, k: string, tone: "a" | "b") => {
    if (big) {
      const bg = p.big, pc = bg?.pct[g]?.[k];
      const why = bg == null || bg.minutes === 0 ? `no top-${topN} matches` : !bg.pct[g] ? `under ${minBig} min` : null;
      return (
        <div className={`cmp-side ${tone}`} role="cell" title={bg?.ci?.per90[k] ? `90% range ${fmtRange(k, bg.ci.per90[k] ?? undefined)} ${statUnit(k)}` : undefined}>
          <b className="cmp-v">{fmtStat(k, bg?.per90[k] ?? null)}</b>
          <small className="cmp-place">{why ?? (pc == null ? "–" : <Rk v={pc}>{pctOrd(pc)} out of 100</Rk>)}</small>
        </div>
      );
    }
    const grp = p.groups[g], pc = grp?.pct[k];
    return (
      <div className={`cmp-side ${tone}`} role="cell" title={p.ci?.per90[k] ? `90% range ${fmtRange(k, p.ci.per90[k] ?? undefined)} ${statUnit(k)}` : undefined}>
        <b className="cmp-v">{fmtStat(k, p.per90[k] ?? null)}</b>
        <small className="cmp-place"><Rk v={pc ?? null}>{place(grp?.rank?.[k], nOf(g))}</Rk></small>
      </div>
    );
  };
  const statRow = (k: string, rated: boolean) => {
    const s = data.stats[k];
    const only = rated && !same ? [ga, gb].filter((g) => data.features[g].includes(k)) : [];
    const v = big
      ? (A.big?.minutes === 0 || B.big?.minutes === 0
        ? { text: `No top-${topN} matches for ${[A, B].filter((p) => p.big?.minutes === 0).map((p) => p.player).join(" or ")}`, edge: null }
        : verdict({ name: a, range: A.big?.ci?.per90[k] }, { name: b, range: B.big?.ci?.per90[k] }, s.lower_is_better, mins(A.big?.minutes ?? 0, B.big?.minutes ?? 0)))
      : verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, s.lower_is_better, mins(A.minutes, B.minutes));
    return (
      <div className="cmp-row" role="row" key={k}>
        {figure(A, ga, k, "a")}
        <div className="cmp-label" role="rowheader">{s.label}<small>{[s.label.includes(statUnit(k)) ? "" : statUnit(k), s.lower_is_better ? "lower is better" : ""].filter(Boolean).join(", ")}</small>
          {only.length === 1 && <small className="cmp-only">rated for {GROUP_PLURAL[only[0]]} only</small>}</div>
        {figure(B, gb, k, "b")}
        <p className="cmp-verdict" role="cell"><b className={v.edge ?? ""}>{v.text}</b></p>
      </div>
    );
  };
  // Stats shown but not rated: everything outside both roles' rated stats. Keeper stats only for keepers, and for
  // keepers only the passing and handling outfield stats.
  const anyGK = ga === "GK" || gb === "GK";
  const GK_EXTRA = ["passes", "pass_pct", "long_balls_won", "touches", "clearances", "aerials_won"];
  const other = Object.keys(data.stats).filter((k) => !keys.includes(k)
    && (anyGK ? GK_EXTRA.includes(k) : !data.features.GK.includes(k)) && (A.per90[k] != null || B.per90[k] != null));
  const extraKeys = anyGK || sc === "season" || big ? [] : Object.keys(data.extra_stats ?? {});
  const extraRow = (k: string) => {
    const e = data.extra_stats![k];
    const cell = (p: RatedPlayer, g: PosGroup, tone: "a" | "b") => {
      const x = p.extra?.[k], pc = x?.pct[g];
      return (
        <div className={`cmp-side ${tone}`} role="cell" title={x?.ci ? `90% range ${x.ci[0].toFixed(2)}–${x.ci[1].toFixed(2)} per 90` : undefined}>
          <b className="cmp-v">{fmtStat(k, x?.per90 ?? null)}</b>
          <small className="cmp-place">{x == null ? `under ${e.min_minutes} min` : pc == null ? "–" : <Rk v={pc}>{pctOrd(pc)} out of 100</Rk>}</small>
        </div>
      );
    };
    const xa = A.extra?.[k], xb = B.extra?.[k];
    const v = verdict({ name: a, range: xa?.ci ?? undefined }, { name: b, range: xb?.ci ?? undefined }, false,
      `${xa?.matches ?? "–"} v ${xb?.matches ?? "–"} matches, ${e.seasons.length > 1 ? `${e.seasons[0]} to ${e.seasons.at(-1)}` : e.seasons[0]}`);
    return (
      <div className="cmp-row" role="row" key={k}>
        {cell(A, ga, "a")}
        <div className="cmp-label" role="rowheader">{e.label}<small>per 90, {e.seasons[0]} on</small></div>
        {cell(B, gb, "b")}
        <p className="cmp-verdict" role="cell"><b className={v.edge ?? ""}>{v.text}</b></p>
      </div>
    );
  };
  const freshness = (() => {
    const bg = data.big_games;
    if (!big || !bg) return null;
    const live = (Object.keys(bg.coverage) as Season[]).sort().at(-1)!;
    const c = bg.coverage[live], missing = c.played - c.reports;
    return missing > 0 ? <p className="freshness behind"><span>Top-{topN} figures: {c.reports} of {c.played} {live} matches so far; the latest {missing} are not in yet.</span></p> : null;
  })();

  return (
    <section>
      <PageHead><h1>{a} v {b}</h1></PageHead>
      <DataCredit source={data.source} minutes={data.samples?.minutes} through={data.through} league={!!data.league_prior?.used} />
      <div className="controls">
        <Picker label="First player" value={a} names={names} onPick={setA} tone="a" />
        <Picker label="Second player" value={b} names={names} onPick={setB} tone="b" />
      </div>
      {season && (
        <div className="controls" role="group" aria-label="Which matches">
          <button className="chip" aria-pressed={sc === "all"} onClick={() => setScope("all")}>All seasons</button>
          <button className="chip" aria-pressed={sc === "season"} disabled={!canSeason} onClick={() => setScope("season")}
            title={canSeason ? undefined : `Needs ${season.min_minutes}+ minutes in ${season.season} for both`}>This season</button>
        </div>
      )}

      <div className="cmp-heads">
        <Side p={A} group={ga} setGroup={setGa} tone="a" n={nOf(ga)} />
        <Side p={B} group={gb} setGroup={setGb} tone="b" n={nOf(gb)} />
      </div>
      <p className="cmp-verdict-line head-row"><b>{title}.</b>
        <Info label="How the verdict is reached">A clear edge only when the two likely ranges do not overlap: each range is where 90% of
          {" "}resamples of the player's matches put the figure. {same ? `Both are rated against the same ${nOf(ga)} ${GROUP_PLURAL[ga]}.` : "Across two roles the ratings rest on different groups, so the verdict uses the per-90 figures."}</Info></p>
      {notes.map((t) => <p key={t} className="note cmp-note">{t}</p>)}

      <div className="cmp-roles">
        {(bothAs.length > 1 || !same) && (
          <div className="controls tight">
            {bothAs.map(({ g, missing }) => (
              <button key={g} className="chip" aria-pressed={same && ga === g} disabled={missing.length > 0}
                title={missing.length ? `${missing.join(" and ")}: no rating as ${article(GROUP_ONE[g])}` : undefined}
                onClick={() => { setGa(g); setGb(g); }}>
                Both as {GROUP_PLURAL[g]}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="controls" role="group" aria-label="Opponents">
        <button className="chip" aria-pressed={!big} onClick={() => setLens("all")}>All matches</button>
        <button className="chip" aria-pressed={big} disabled={sc === "season" || !data.big_games} onClick={() => setLens("big")}
          title={sc === "season" ? "All seasons only" : undefined}>Against the top {topN}</button>
      </div>
      {freshness}
      {same && (() => {
        const pa = big ? A.big?.pct[ga] : A.groups[ga]?.pct, pb = big ? B.big?.pct[gb] : B.groups[gb]?.pct;
        return pa && pb ? <div className="cmp-radar"><Radar data={data} g={ga} series={[{ name: a, pct: pa, tone: "a" }, { name: b, pct: pb, tone: "b" }]}
          caption={`Out of 100 among ${GROUP_PLURAL[ga]}${big ? ` with ${minBig}+ minutes against the top ${topN}, in those matches` : ""}: the edge is the best in the role, the middle ring the average.`} /></div> : null;
      })()}

      {groups.map(({ key, label, stats }) => {
        const j = jobItems.find((x) => x.key === key);
        return (
          <div key={key}>
            <h3 className="cmp-area">{label}
              {j && <span className="cmp-job"> <Rk v={j.x}>{j.x == null ? "–" : pctOrd(j.x)}</Rk> v <Rk v={j.y}>{j.y == null ? "–" : pctOrd(j.y)}</Rk></span>}</h3>
            <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, ${label.toLowerCase()}, per 90 minutes`}>
              {stats.map((k) => statRow(k, true))}
            </div>
          </div>
        );
      })}

      {(other.length > 0 || extraKeys.length > 0) && (
        <details className="more-stats">
          <summary>Not in the rating ({other.length + extraKeys.length})</summary>
          <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, stats not in the rating`}>
            {other.map((k) => statRow(k, false))}
            {extraKeys.map((k) => extraRow(k))}
          </div>
        </details>
      )}

      <p className="note head-row">
        <span>Per 90 as recorded, with each player's place in his role underneath; a dash means no figure.</span>
        <Info label="Method notes">
          The place is among the {same ? `${nOf(ga)} ${GROUP_PLURAL[ga]}` : `${GROUP_PLURAL[ga]} (left) and ${GROUP_PLURAL[gb]} (right)`} with
          {" "}{sc === "season" ? `${season!.min_minutes}+ minutes in ${season!.season}` : `${data.min_minutes}+ minutes`}, 1 being the best, already turned round where lower
          {" "}is better. Against the top {topN}: matches against each season's {topN} highest clubs by Elo, ranked out of 100 against the
          {" "}role's players with {minBig}+ such minutes. The per-90 figures are raw; the rating also adjusts for possession and
          {" "}opponents. {data.source} has no expected goals, so chance quality shows only through shots, key passes and goals
          {" "}(see <a href={href("methods")}>Methods</a>).
        </Info>
      </p>
      <Share card={card} />
    </section>
  );
}

