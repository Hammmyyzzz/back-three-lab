import { useEffect, useRef, useState } from "react";
import type { PlayerRatings, PosGroup, Range, RatedPlayer, Season } from "../types";
import { clubName, fmtDate, fromSlug, num, numOr, pctile, playerHref } from "../data";
import { CREATIVE_NOTE, GROUP_ONE, GROUP_PLURAL, byJobs, jobLabel, toGroup, clearestHeadline, compareHref, fmtRange, fmtStat, groupsOf, noOverall, pctOrd, population, scoreItems as scoreList, scoreVerdict, statUnit, verdict, cardSource, cardVerdict } from "./ratingUtil";
import { Scores } from "./Scores";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";
import { Jobs } from "./Jobs";
import { Club, HeroNum, Info, PageHead, Rk } from "./ui";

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

function Side({ p, group, setGroup, tone, data, sharedNone }: {
  p: RatedPlayer; group: PosGroup; setGroup: (g: PosGroup) => void; tone: "a" | "b"; data: PlayerRatings; sharedNone: boolean;
}) {
  const roles = groupsOf(p);
  return (
    <div className={`cmp-head ${tone}`}>
      <h2><a href={playerHref(p.id)}>{p.player}</a></h2>
      <p className="muted">{p.clubs.map((c, i) => <span key={c}>{i > 0 && " "}<Club team={clubName(c)} link={false} /></span>)} · {p.seasons.join(", ")}</p>
      {roles.length > 1 && (
        <div className="controls tight">
          {roles.map((g) => (
            <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>
              As {article(GROUP_ONE[g])}{g === p.main ? "" : " (second role)"}
            </button>
          ))}
        </div>
      )}
      {noOverall(data, group) && !sharedNone && <p className="cmp-none">{noOverall(data, group)}</p>}
      <Scores data={data} p={p} group={group} note={false} />
      {byJobs(data, group) && <Jobs data={data} p={p} group={group} />}
      <dl className="cmp-mins">
        <div><dt>All matches</dt><dd>{numOr(p.minutes)} min</dd></div>
        <div><dt>Vs top-{data.big_games?.top_n ?? 8} Elo</dt>
          <dd>{p.big == null || p.big.minutes == null ? "–" : `${num(p.big.minutes)} min, ${p.big.matches} ${p.big.matches === 1 ? "match" : "matches"}`}</dd></div>
      </dl>
    </div>
  );
}

/** When the match reports behind the top-8 lines were fetched, and whether the season in progress has
 *  results they do not include yet: those lines go stale between local refreshes. */
function Freshness({ data, topN }: { data: PlayerRatings; topN: number }) {
  const bg = data.big_games;
  const what = data.source === "Sportmonks" ? "Sportmonks match statistics" : "FBref match reports";
  if (bg == null) return <p className="freshness behind">Top-{topN} lines: no {what} yet.</p>;
  const live = (Object.keys(bg.coverage) as Season[]).sort().at(-1)!;
  const c = bg.coverage[live], when = bg.fetched[live];
  const missing = c.played - c.reports;
  return (
    <p className={`freshness${missing > 0 ? " behind" : ""}`}>
      <span>Top-{topN} lines: <b>{c.reports} of {c.played}</b> {live} matches{missing > 0 ? `, latest ${missing} not in yet` : ""}</span>
      <Info label="About the top-8 lines">{what}{when ? <> fetched {fmtDate(when)}</> : null}: {c.reports} of {c.played} played {live} matches
        {missing > 0 ? `, so the ${missing} latest ${missing === 1 ? "match is" : "matches are"} not in them yet` : ", all of them"}.</Info>
    </p>
  );
}

const article = (s: string) => `${/^[aeiou]/.test(s) ? "an" : "a"} ${s}`;

/** The roles a pair starts in: a role both are rated in (the first player's main one, else the second's,
 *  else any shared), and only where they share none each in his own main role. */
function defaultRoles(A: RatedPlayer, B: RatedPlayer): [PosGroup, PosGroup] {
  const ga = groupsOf(A), gb = groupsOf(B);
  const shared = [A.main, B.main, ...ga].find((g) => ga.includes(g) && gb.includes(g));
  return shared ? [shared, shared] : [A.main, B.main];
}

/** The areas a role's jobs fall in, in this order; a job not listed is an area of its own. */
const AREAS: [string, string[]][] = [
  ["Defending", ["defending", "box", "duels"]], ["Passing", ["passing", "link", "distribution"]],
  ["Creating", ["creating"]], ["Carrying", ["carrying"]], ["Scoring", ["scoring"]],
];
/** Rated stats grouped by area: each under the first role's job that has it, else the second role's.
 *  Positions rated without jobs (FBref) come as one list. */
function statAreas(data: PlayerRatings, keys: string[], ga: PosGroup, gb: PosGroup) {
  if (!byJobs(data, ga) && !byJobs(data, gb)) return [{ area: "Rated stats", stats: keys }];
  const jobOf = (k: string) => {
    for (const g of [ga, gb]) for (const [j, d] of Object.entries(data.scores?.[g] ?? {})) if (d.stats.includes(k)) return { j, label: d.label };
    return { j: "other", label: "Other" };
  };
  const out = new Map<string, string[]>();
  const order = AREAS.map(([n]) => n);
  for (const k of keys) {
    const { j, label } = jobOf(k);
    const area = AREAS.find(([, js]) => js.includes(j))?.[0] ?? label;
    if (!order.includes(area)) order.push(area);
    out.set(area, [...(out.get(area) ?? []), k]);
  }
  return order.filter((n) => out.has(n)).map((area) => ({ area, stats: out.get(area)! }));
}

export function Compare({ data, args, generated }: { data: PlayerRatings; args: string[]; generated: string }) {
  // Picked by label (unique: the club is added where two players share a name); links carry ids.
  const byName = new Map(data.players.map((p) => [p.player, p]));
  const byId = new Map(data.players.map((p) => [p.id, p.player]));
  const names = [...byName.keys()].sort((x, y) => x.localeCompare(y));
  const pick = (n: string | undefined, fallback: string) =>
    (n && (byId.get(n) ?? byId.get(decodeURIComponent(n)))) ?? fromSlug(n, names) ?? (byName.has(fallback) ? fallback : names[0]);
  const [a, setA] = useState(() => pick(args[0], "Vitinha"));
  const [b, setB] = useState(() => pick(args[1], "Declan Rice"));
  const A = byName.get(a)!, B = byName.get(b)!;
  // A link names the two roles ("#compare/A/B/CM/AM"); without them the two are compared in a role they
  // share (the first player's main one, else the second's), and only where they share none each in his own.
  const [ga0, gb0] = defaultRoles(A, B);
  const role = (p: RatedPlayer, g: string | undefined, fallback: PosGroup) => {
    const r = toGroup(data, g);
    return r && groupsOf(p).includes(r) ? r : fallback;
  };
  const [ga, setGa] = useState<PosGroup>(() => role(A, args[2], ga0)), [gb, setGb] = useState<PosGroup>(() => role(B, args[3], gb0));
  // A new pair of players (by id: the data can be rebuilt) starts in its default roles again.
  const pairId = `${A.id}/${B.id}`, first = useRef(pairId);
  useEffect(() => {
    if (pairId === first.current) return;
    first.current = pairId;
    const [x, y] = defaultRoles(A, B);
    setGa(x); setGb(y);
  }, [pairId, A, B]);
  // Keep the exact view in the address so it can be shared, without the jump to the top a hash change makes.
  useEffect(() => { history.replaceState(null, "", compareHref(A.id, B.id, [ga, gb])); }, [ga, gb, A, B]);

  const topN = data.big_games?.top_n ?? 8, minBig = data.big_games?.min_minutes ?? 270;
  // The stats either role is rated on, grouped by area (defending, passing, creating, carrying, scoring).
  const keys = [...new Set([...data.features[ga], ...data.features[gb]])];
  const areas = statAreas(data, keys, ga, gb);
  const ra = A.groups[ga]?.rating, rb = B.groups[gb]?.rating;
  const same = ga === gb;
  const mins = (x: number | null, y: number | null) => `${numOr(x)} v ${numOr(y)} min`;
  const rv = verdict({ name: a, range: A.ci?.rating[ga] }, { name: b, range: B.ci?.rating[gb] }, false,
    `${A.ci?.matches ?? "–"} v ${B.ci?.matches ?? "–"} matches`);
  // No overall rating where our sources miss the core of the role (midfielders: no passing data).
  const none = noOverall(data, ga) ?? noOverall(data, gb);
  // Every figure with a verdict, for the headline: the stats both are measured on, plus the overall
  // rating where both have one in the same position, or the separate scores where there is none.
  // In one role the gap is in percentile points against the same players; across two roles the percentiles are
  // against different groups, so the gap is the per-90 difference as a share of the larger (0-100).
  const statItems = keys.filter((k) => A.per90[k] != null && B.per90[k] != null).map((k) => {
    const v = verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, data.stats[k].lower_is_better, "");
    const x = A.per90[k]!, y = B.per90[k]!;
    const gap = same ? Math.abs((A.groups[ga]?.pct[k] ?? 50) - (B.groups[gb]?.pct[k] ?? 50))
      : Math.max(x, y) > 0 ? (100 * Math.abs(x - y)) / Math.max(x, y) : 0;
    return { key: k, label: data.stats[k].label, edge: v.edge, gap, v };
  });
  const scoreItems = (same ? Object.keys(data.scores?.[ga] ?? {}) : []).map((s) => {
    const x = A.groups[ga]?.scores?.[s] ?? null, y = B.groups[gb]?.scores?.[s] ?? null;
    const v = verdict({ name: a, range: A.ci?.scores?.[ga]?.[s] }, { name: b, range: B.ci?.scores?.[gb]?.[s] }, false, "");
    return { key: s, label: data.scores?.[ga]?.[s]?.label ?? s, edge: v.edge, gap: x != null && y != null ? Math.abs(x - y) : 0, v, x, y };
  });
  const ratingItems = same && !none && ra != null && rb != null ? [{ key: "rating", label: "statistical rating", edge: rv.edge, gap: Math.abs(ra - rb) }] : [];
  // Each composite score (and, for midfielders, assists per 90) with its verdict, by the same overlap rule as the
  // stat rows: shown under the two players and on the card.
  const composite = same ? scoreList(data, A, ga).map((x) => {
    const y = scoreList(data, B, gb).find((i) => i.key === x.key);
    const sv = scoreVerdict(x.name, { name: a, range: x.range }, { name: b, range: y?.range });
    return { ...x, y: y?.value ?? null, sv, gap: x.value != null && y?.value != null ? Math.abs(x.value - y.value) : 0 };
  }) : [];
  // The headline uses single stats (and an overall rating where there is one), not the separate scores,
  // which only repeat the stats they are made of.
  const jobs = same && byJobs(data, ga);
  const title = clearestHeadline(a, b, jobs ? [...ratingItems, ...scoreItems.map((i) => ({ ...i, label: data.scores![ga]![i.key].label }))]
    : [...ratingItems, ...statItems], jobs ? "the rating or any part of it" : "any stat");
  const kicker = `Compare players · ${same ? `as ${GROUP_PLURAL[ga]}` : `${a} as ${article(GROUP_ONE[ga])}, ${b} as ${article(GROUP_ONE[gb])}`}`;
  const rolesNote = same ? `Compared as ${GROUP_PLURAL[ga]}`
    : `Different roles: ${a} rated among ${GROUP_PLURAL[ga]}, ${b} among ${GROUP_PLURAL[gb]}`;
  // One button for each role either player is rated in; it needs both to be rated there.
  const bothAs = [...new Set([...groupsOf(A), ...groupsOf(B)])].map((g) => ({
    g, missing: [A, B].filter((p) => !groupsOf(p).includes(g)).map((p) => p.player),
  }));

  // The card: the clearest verdicts as headline; the rating or the separate scores, then the stats
  // where the two differ most (clear edges first), each with its own verdict.
  const card = (): CardSpec => {
    const pair = (x: string, y: string) => [{ text: x, tone: "a" as const }, { text: " v ", tone: "mute" as const }, { text: y, tone: "b" as const }];
    const round = (v: number | null | undefined) => (v == null ? "–" : String(Math.round(v)));
    const ord = (v: number | null) => (v == null ? "–" : pctOrd(v));
    // Composite scores as percentiles among the position, each with its verdict.
    const head = jobs ? (ratingItems.length ? [{ value: pair(ord(ra ?? null), ord(rb ?? null)), label: `Rating, percentile among ${population(data, ga).length} ${GROUP_PLURAL[ga]}: ${cardVerdict(rv, ratingItems[0].gap)}` }] : [])
      : composite.map((i) => ({ value: pair(ord(i.value), ord(i.y)),
        label: `${i.name}${i.stats ? ` (${i.stats})` : ""}, percentile among ${population(data, ga).length} ${GROUP_PLURAL[ga]}: ${cardVerdict(i.sv.v, i.gap)}` }));
    // Role ratings: the parts of the rating where the two differ most, clear edges first.
    const jobCards = jobs ? scoreItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 4 - head.length)
      .map((i) => ({ value: pair(round(i.x), round(i.y)), label: `${jobLabel(data, ga, i.key)}, 0 to 100: ${cardVerdict(i.v, i.gap)}` })) : [];
    const picks = jobs ? [] : statItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 4 - head.length);
    return {
      // The card has one line for each: the roles in short, and the page's notice.
      kicker: cardSource(data).kicker + (same ? kicker : `Compare players · ${GROUP_ONE[ga]} v ${GROUP_ONE[gb]}`), headline: title,
      note: none ?? (same ? undefined : rolesNote),
      stats: [
        ...head,
        ...jobCards,
        ...picks.map(({ key: k, v, gap }) => ({
          value: pair(fmtStat(k, A.per90[k] ?? null), fmtStat(k, B.per90[k] ?? null)),
          label: `${data.stats[k].label} ${statUnit(k)}: ${cardVerdict(v, gap)}`,
        })),
      ],
      sample: `${a} ${numOr(A.minutes)} min in ${A.ci?.matches ?? "–"} matches, ${b} ${numOr(B.minutes)} in ${B.ci?.matches ?? "–"}, ${[...new Set([...A.seasons, ...B.seasons])].sort()[0]} on`,
      date: `data to ${fmtDate(generated)}${cardSource(data).date}`,
      file: same ? `${a} v ${b} as ${GROUP_PLURAL[ga]}` : `${a} (${GROUP_ONE[ga]}) v ${b} (${GROUP_ONE[gb]})`,
    };
  };

  const statRow = (k: string, rated: boolean) => {
      const s = data.stats[k];
      // Every row has both players' per 90 and each one's percentile against his own group. A stat his own role
      // is not rated on still has its percentile there, drawn paler (the top-8 line then gives the per 90 only).
      const line = (tag: string, v: number | null | undefined, pc: number | null | undefined, off: boolean,
        ci: Range | undefined, ci90: Range | undefined, tone: "a" | "b", why?: string) => (
        <div className="cmp-line" title={ci90 ? `90% range ${fmtRange(k, ci90)} ${statUnit(k)}` : undefined}>
          <span className="k">{tag}</span>
          <span className="v">{fmtStat(k, v ?? null)}</span>
          <span className={`track${off ? " off" : ""}`}>
            {pc != null && <i style={{ width: `${pc}%` }} />}
            {pc != null && ci && <s className="ci" style={{ [tone === "a" ? "right" : "left"]: `${ci[0]}%`, width: `${Math.max(ci[1] - ci[0], 0.6)}%` }} />}
          </span>
          <span className="p">{pc == null ? (why ?? "–") : <Rk v={pc}>{pctile(pc)}</Rk>}</span>
        </div>
      );
      const cell = (p: RatedPlayer, g: PosGroup, tone: "a" | "b") => {
        const off = rated && !data.features[g].includes(k);
        const big = p.big;
        // Under the big-game minimum: no percentile among the role (decided on the rated source's minutes)
        const short = big != null && big.minutes !== 0 && !big.pct[g];
        return (
          <div className={`cmp-side ${tone}`} role="cell">
            {line("All", p.per90[k], p.groups[g]?.pct[k], off, p.ci?.pct[g]?.[k], p.ci?.per90[k], tone)}
            {line(`Top ${topN}`, big?.per90[k], big?.pct[g]?.[k], off, big?.ci?.pct[g]?.[k], big?.ci?.per90[k], tone,
              big?.minutes === 0 ? `no top-${topN} matches` : short ? `under ${minBig} min` : "per 90 only")}
          </div>
        );
      };
      // Across two roles, say which role's rating a stat belongs to when it is only one of them.
      const only = rated && !same ? ([ga, gb].filter((g) => data.features[g].includes(k))) : [];
      const vAll = verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, s.lower_is_better, mins(A.minutes, B.minutes));
      const vBig = A.big?.minutes === 0 || B.big?.minutes === 0
        ? { text: `No top-${topN} matches for ${[A, B].filter((p) => p.big?.minutes === 0).map((p) => p.player).join(" or ")}`, edge: null }
        : verdict({ name: a, range: A.big?.ci?.per90[k] }, { name: b, range: B.big?.ci?.per90[k] }, s.lower_is_better,
            mins(A.big?.minutes ?? 0, B.big?.minutes ?? 0));
      return (
        <div className="cmp-row" role="row" key={k}>
          {cell(A, ga, "a")}
          <div className="cmp-label" role="rowheader">{s.label}<small>{statUnit(k)}{s.lower_is_better ? ", lower is better" : ""}</small>
            {only.length === 1 && <small className="cmp-only">rated for {GROUP_PLURAL[only[0]]} only</small>}</div>
          {cell(B, gb, "b")}
          <p className="cmp-verdict" role="cell">
            <span>All: <b className={vAll.edge ?? ""}>{vAll.text}</b></span>
            <span>Top {topN}: <b className={vBig.edge ?? ""}>{vBig.text}</b></span>
          </p>
        </div>
      );
  };
  // Stats shown but not rated: everything the source has outside both players' rated features. Keeper
  // stats only for keepers, and for keepers only the passing and handling outfield stats.
  const anyGK = ga === "GK" || gb === "GK";
  const GK_EXTRA = ["passes", "pass_pct", "long_balls_won", "touches", "clearances", "aerials_won"];
  const other = Object.keys(data.stats).filter((k) => !keys.includes(k)
    && (anyGK ? GK_EXTRA.includes(k) : !data.features.GK.includes(k)) && (A.per90[k] != null || B.per90[k] != null));
  const extraKeys = anyGK ? [] : Object.keys(data.extra_stats ?? {});
  const extraNote = (k: string) => {
    const e = data.extra_stats![k];
    const left = (Object.keys(e.matches) as Season[]).filter((s) => !e.seasons.includes(s));
    return e.mode === "recorded"
      ? `${e.label}: ${e.seasons.join(" and ")} only${left.length ? ` (${left.map((s) => `${s} has it in ${e.matches[s]![0]} of ${e.matches[s]![1]} matches`).join(", ")})` : ""}.`
      : `${e.label}: Sportmonks lists one only when a player makes one, so a match without any counts as none.`;
  };
  const extraRow = (k: string) => {
    const e = data.extra_stats![k];
    const cell = (p: RatedPlayer, g: PosGroup, tone: "a" | "b") => {
      const x = p.extra?.[k], pc = x?.pct[g];
      return (
        <div className={`cmp-side ${tone}`} role="cell">
          <div className="cmp-line" title={x?.ci ? `90% range ${x.ci[0].toFixed(2)}–${x.ci[1].toFixed(2)} per 90` : undefined}>
            <span className="k">{x && x.minutes != null ? `${num(x.minutes)}′` : ""}</span>
            <span className="v">{fmtStat(k, x?.per90 ?? null)}</span>
            <span className="track">{pc != null && <i style={{ width: `${pc}%` }} />}</span>
            <span className="p">{x == null ? `under ${e.min_minutes} min` : pc == null ? "–" : <Rk v={pc}>{pctile(pc)}</Rk>}</span>
          </div>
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
        <p className="cmp-verdict" role="cell"><span><b className={v.edge ?? ""}>{v.text}</b></span></p>
      </div>
    );
  };

  const noneA = noOverall(data, ga), sharedNone = noneA && noneA === noOverall(data, gb) ? noneA : null;

  return (
    <section>
      <PageHead num={<HeroNum value={statItems.filter((i) => i.edge).length} label={`Clear edges in ${statItems.length} stats`} />}>
      <h1>{title}</h1>
      <p className="lede head-row">
        Per 90 and percentile, all matches and v the top {topN}.
        <Info label="How to read Compare">
          Per-90 figures from {data.source} across every new-format season, each set against players of the same {data.roles ? "role" : "position"} with
          {" "}{data.min_minutes}+ minutes. The bar is the percentile: 90 means better than 90% of that group. Each stat shows all
          matches and, below, only matches against the {topN} strongest clubs by Elo: how a player does in big games. The thin
          line on each bar is its 90% range from resampling the player's matches; a clear edge needs ranges that do not overlap.
        </Info>
      </p>
      </PageHead>
      <DataCredit source={data.source} minutes={data.samples?.minutes} />
      <Share card={card} />
      <div className="controls">
        <Picker label="First player" value={a} names={names} onPick={setA} tone="a" />
        <Picker label="Second player" value={b} names={names} onPick={setB} tone="b" />
      </div>

      <div className="cmp-roles">
        <p className={`head-row ${same ? "cmp-same" : "cmp-diff"}`}><b>{rolesNote}.</b>{sharedNone && <> No overall rating: {data.no_overall![ga]}.</>}{!same && <Info label="Different roles">Each is rated and ranked against his own group, so the ratings are not set side by side and the verdicts rest on the per-90 figures and their 90% ranges.</Info>}</p>
        {bothAs.length > 1 || !same ? (
          <div className="controls tight">
            {bothAs.map(({ g, missing }) => (
              <button key={g} className="chip" aria-pressed={same && ga === g} disabled={missing.length > 0}
                title={missing.length ? `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not rated as ${article(GROUP_ONE[g])}: under a quarter of ${missing.length > 1 ? "their" : "his"} starts there` : undefined}
                onClick={() => { setGa(g); setGb(g); }}>
                Compare both as {GROUP_PLURAL[g]}
              </button>
            ))}
          </div>
        ) : null}
        {bothAs.filter((x) => x.missing.length).map(({ g, missing }) => (
          <p key={g} className="note tight">{missing.join(" and ")}: no rating as {article(GROUP_ONE[g])} (under a quarter of starts).</p>
        ))}
      </div>

      <div className="cmp-heads">
        <Side p={A} group={ga} setGroup={setGa} tone="a" data={data} sharedNone={!!sharedNone} />
        <Side p={B} group={gb} setGroup={setGb} tone="b" data={data} sharedNone={!!sharedNone} />
      </div>
      {(composite.length > 0 || noOverall(data, ga) || noOverall(data, gb)) && (
        <div className="cmp-verdicts">
          {composite.map((i) => {
            const [name, rest] = [i.sv.text.slice(0, i.name.length + 1), i.sv.text.slice(i.name.length + 1)];
            return <p key={i.key}>{name}{i.sv.edge ? <b className={i.sv.edge}>{rest}</b> : rest}</p>;
          })}
          {(noOverall(data, ga) || noOverall(data, gb)) && <p className="note">{CREATIVE_NOTE}</p>}
        </div>
      )}

      <Freshness data={data} topN={topN} />

      {areas.map(({ area, stats }) => (
        <div key={area}>
          {areas.length > 1 && <h3 className="cmp-area">{area}</h3>}
          <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, ${area.toLowerCase()}, per 90 minutes and percentile`}>
            {stats.map((k) => statRow(k, true))}
          </div>
        </div>
      ))}

      {other.length > 0 && <>
        <h2 className="section-rule gap head-row">Not in the rating
          <Info label="Why these are not rated">
            Recorded in every match but not in this position's rating: either not the core of the role, or adding them did not
            {" "}make the rating better at picking the Team of the Season (see <a href="#methods">Methods</a>). Percentiles are against
            {" "}the same position as above; top-{topN} lines give the per 90 only.
          </Info></h2>
        <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, stats not in the rating`}>
          {other.map((k) => statRow(k, false))}
        </div>
      </>}

      {extraKeys.length > 0 && <>
        <h2 className="section-rule gap head-row">Chance creation
          <Info label="About chance creation">
            Recorded in fewer matches. {extraKeys.map((k) => extraNote(k)).join(" ")} Percentiles are against the same position with
            {" "}{data.extra_stats![extraKeys[0]].min_minutes}+ minutes in those seasons; there are no top-{topN} lines.
          </Info></h2>
        <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, chance creation`}>
          {extraKeys.map((k) => extraRow(k))}
        </div>
      </>}

      <p className="note head-row">
        <span>{data.source === "Sportmonks" ? "Sportmonks has no xG." : "FBref has no passing, carrying, aerial or clearance data."} Big-game lines: v the top {topN} by Elo.</span>
        <Info label="Method notes">
        Percentiles: share of {same ? GROUP_PLURAL[ga] : `${GROUP_PLURAL[ga]} (left) and ${GROUP_PLURAL[gb]} (right)`} with
        {" "}{data.min_minutes}+ new-format minutes that the player beats, {data.roles
          ? "grouped by the role each started the most minutes in (from the line-ups). A player with a quarter of his starts in a second role can be switched to it. The per-90 figures here are raw; the rating also adjusts for possession and opponent strength"
          : `grouped by main ${data.source} position. A player ${data.source} lists in two roles can be switched to the second. The per-90 figures here are raw; the statistical rating also adjusts for opponent strength`}
        {" "}(see <a href="#methods">Methods</a>).
        {data.source === "Sportmonks"
          ? " Sportmonks has no expected goals (xG), so chance quality is seen only through shots, key passes and goals."
          : " FBref has no passing, carrying, aerial or clearance data, so those parts of the game are missing, which matters most for deep midfielders and centre-backs."}
        {" "}
        {data.big_games == null
          ? `Big-game figures need ${data.source === "Sportmonks" ? "Sportmonks match statistics" : "FBref match reports"}, which have not been fetched, so they show a dash.`
          : <>Top {topN}: matches against each season's {topN} highest clubs by Elo at the end of the season (Elo to date for
            2026/27), from {data.big_games.matches} {data.source === "Sportmonks" ? "matches of Sportmonks statistics" : "FBref match reports"}. Its percentile is against the same position's rated
            players with {minBig}+ such minutes ({same ? `${data.big_games.peers[ga]} ${GROUP_PLURAL[ga]}` : `${data.big_games.peers[ga]} ${GROUP_PLURAL[ga]} and ${data.big_games.peers[gb]} ${GROUP_PLURAL[gb]}`});
            {" "}below that the per-90 is shown without one. A player's own club never counts as his opponent, so a player at a
            top-{topN} club faces fewer of them. The clubs: {Object.entries(data.big_games.clubs).map(([s, c]) => `${s} ${c.map(clubName).join(", ")}`).join("; ")}.</>}
        </Info>
      </p>
    </section>
  );
}
