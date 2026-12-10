import { useEffect, useRef, useState } from "react";
import type { PlayerRatings, PosGroup, Range, RatedPlayer, Season } from "../types";
import { clubName, fmtDate, fromSlug, ordinal, playerHref } from "../data";
import { GROUP_ONE, GROUP_PLURAL, byJobs, jobLabel, toGroup, clearestHeadline, compareHref, fmtRange, fmtStat, groupsOf, noOverall, population, scoreLabel, statUnit, verdict, cardSource, cardVerdict } from "./ratingUtil";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";
import { Jobs } from "./Jobs";

/** Pick one player by typing: the list offers every rated player; only an exact name is taken. */
function Picker({ label, value, names, onPick }: { label: string; value: string; names: string[]; onPick: (n: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `pick-${label.replace(/\W/g, "")}`;
  return (
    <label className="picker">
      <span>{label}</span>
      <input list={`${id}-list`} value={text} aria-label={label} autoComplete="off"
        onChange={(e) => { setText(e.target.value); if (names.includes(e.target.value)) onPick(e.target.value); }}
        onBlur={() => setText(value)} />
      <datalist id={`${id}-list`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

function Side({ p, group, setGroup, tone, data }: {
  p: RatedPlayer; group: PosGroup; setGroup: (g: PosGroup) => void; tone: "a" | "b"; data: PlayerRatings;
}) {
  const r = p.groups[group];
  return (
    <div className={`cmp-head ${tone}`}>
      <h2><a href={playerHref(p.id)}>{p.player}</a></h2>
      <p className="muted">{p.clubs.map(clubName).join(", ")} · {p.minutes.toLocaleString()} minutes, {p.seasons.join(", ")}</p>
      <div className="controls tight">
        {groupsOf(p).map((g) => (
          <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>
            As {/^[aeiou]/.test(GROUP_ONE[g]) ? "an" : "a"} {GROUP_ONE[g]}{g === p.main ? "" : " (second role)"}
          </button>
        ))}
      </div>
      {noOverall(data, group) ? (
        <>
          <p className="cmp-none">{noOverall(data, group)}</p>
          {Object.keys(data.scores?.[group] ?? {}).map((s) => {
            const v = r?.scores?.[s], ci = p.ci?.scores?.[group]?.[s];
            return (
              <p key={s} className="cmp-rating cmp-score"><b>{v == null ? "–" : Math.round(v)}</b>
                <span>{scoreLabel(data, group, s)}, 0 to 100 among {population(data, group).length} {GROUP_PLURAL[group]}</span>
                {ci && <span className="ci-text">90% range {Math.round(ci[0])}–{Math.round(ci[1])}, from {p.ci!.matches} matches</span>}</p>
            );
          })}
        </>
      ) : (
        <p className="cmp-rating"><b>{r?.rating == null ? "–" : Math.round(r.rating)}</b>
          <span>{byJobs(data, group) ? "rating" : "statistical rating"} among {population(data, group).length} {GROUP_PLURAL[group]}, 0 to 100</span>
          {p.ci?.rating[group] && <span className="ci-text">90% range {Math.round(p.ci.rating[group]![0])}–{Math.round(p.ci.rating[group]![1])}, from {p.ci.matches} matches</span>}</p>
      )}
      {byJobs(data, group) && <Jobs data={data} p={p} group={group} />}
      <dl className="cmp-mins">
        <div><dt>All matches</dt><dd>{p.minutes.toLocaleString()} min</dd></div>
        <div><dt>Vs top-{data.big_games?.top_n ?? 8} Elo</dt>
          <dd>{p.big == null ? "–" : `${p.big.minutes.toLocaleString()} min, ${p.big.matches} ${p.big.matches === 1 ? "match" : "matches"}`}</dd></div>
      </dl>
    </div>
  );
}

/** When the match reports behind the top-8 lines were fetched, and whether the season in progress has
 *  results they do not include yet: those lines go stale between local refreshes. */
function Freshness({ data, topN }: { data: PlayerRatings; topN: number }) {
  const bg = data.big_games;
  const what = data.source === "Sportmonks" ? "Sportmonks match statistics" : "FBref match reports";
  if (bg == null) return <p className="freshness behind">Top-{topN} lines: no {what} fetched yet.</p>;
  const live = (Object.keys(bg.coverage) as Season[]).sort().at(-1)!;
  const c = bg.coverage[live], when = bg.fetched[live];
  const missing = c.played - c.reports;
  return (
    <p className={`freshness${missing > 0 ? " behind" : ""}`}>
      Top-{topN} lines use {what}{when ? <> fetched <b>{fmtDate(when)}</b></> : null}:
      {" "}{c.reports} of {c.played} played {live} matches
      {missing > 0 ? `, so the ${missing} latest ${missing === 1 ? "match is" : "matches are"} not in them yet` : ", all of them"}.
    </p>
  );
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
  // A link may name a second role ("#compare/A/B/DF/MF"); otherwise each player starts in his main one.
  const role = (p: RatedPlayer, g: string | undefined) => {
    const r = toGroup(data, g);
    return r && groupsOf(p).includes(r) ? r : p.main;
  };
  const [ga, setGa] = useState<PosGroup>(() => role(A, args[2])), [gb, setGb] = useState<PosGroup>(() => role(B, args[3]));
  const firstA = useRef(A), firstB = useRef(B);
  useEffect(() => { if (A !== firstA.current) setGa(A.main); firstA.current = A; }, [A]);
  useEffect(() => { if (B !== firstB.current) setGb(B.main); firstB.current = B; }, [B]);
  // Keep the exact view in the address so it can be shared, without the jump to the top a hash change makes.
  useEffect(() => {
    history.replaceState(null, "", compareHref(A.id, B.id, ga === A.main && gb === B.main ? undefined : [ga, gb]));
  }, [a, b, ga, gb, A, B]);

  const topN = data.big_games?.top_n ?? 8, minBig = data.big_games?.min_minutes ?? 270;
  const keys = [...new Set([...data.features[ga], ...data.features[gb]])];
  const ra = A.groups[ga]?.rating, rb = B.groups[gb]?.rating;
  const same = ga === gb;
  const mins = (x: number, y: number) => `${x.toLocaleString()} v ${y.toLocaleString()} min`;
  const rv = verdict({ name: a, range: A.ci?.rating[ga] }, { name: b, range: B.ci?.rating[gb] }, false,
    `${A.ci?.matches ?? "–"} v ${B.ci?.matches ?? "–"} matches`);
  // No overall rating where our sources miss the core of the role (midfielders: no passing data).
  const none = noOverall(data, ga) ?? noOverall(data, gb);
  // Every figure with a verdict, for the headline: the stats both are measured on, plus the overall
  // rating where both have one in the same position, or the separate scores where there is none.
  const shared = keys.filter((k) => data.features[ga].includes(k) && data.features[gb].includes(k) && A.per90[k] != null && B.per90[k] != null);
  const statItems = shared.map((k) => {
    const v = verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, data.stats[k].lower_is_better, "");
    return { key: k, label: data.stats[k].label, edge: v.edge, gap: Math.abs((A.groups[ga]?.pct[k] ?? 50) - (B.groups[gb]?.pct[k] ?? 50)), v };
  });
  const scoreItems = (same ? Object.keys(data.scores?.[ga] ?? {}) : []).map((s) => {
    const x = A.groups[ga]?.scores?.[s] ?? null, y = B.groups[gb]?.scores?.[s] ?? null;
    const v = verdict({ name: a, range: A.ci?.scores?.[ga]?.[s] }, { name: b, range: B.ci?.scores?.[gb]?.[s] }, false, "");
    return { key: s, label: data.scores?.[ga]?.[s]?.label ?? s, edge: v.edge, gap: x != null && y != null ? Math.abs(x - y) : 0, v, x, y };
  });
  const ratingItems = same && !none && ra != null && rb != null ? [{ key: "rating", label: "overall rating", edge: rv.edge, gap: Math.abs(ra - rb) }] : [];
  // The headline uses single stats (and an overall rating where there is one), not the separate scores,
  // which only repeat the stats they are made of.
  const jobs = same && byJobs(data, ga);
  const title = clearestHeadline(a, b, jobs ? [...ratingItems, ...scoreItems.map((i) => ({ ...i, label: data.scores![ga]![i.key].label }))]
    : [...ratingItems, ...statItems], jobs ? "the rating or any part of it" : "any stat");
  const kicker = `Compare players${same ? ` · as ${GROUP_PLURAL[ga]}` : ""}`;

  // The card: the clearest verdicts as headline; the rating or the separate scores, then the stats
  // where the two differ most (clear edges first), each with its own verdict.
  const card = (): CardSpec => {
    const pair = (x: string, y: string) => [{ text: x, tone: "a" as const }, { text: " v ", tone: "mute" as const }, { text: y, tone: "b" as const }];
    const round = (v: number | null | undefined) => (v == null ? "–" : String(Math.round(v)));
    const head = [
      ...(ratingItems.length ? [{ value: pair(round(ra), round(rb)), label: `Statistical rating, 0 to 100, among ${population(data, ga).length} ${GROUP_PLURAL[ga]}: ${cardVerdict(rv, ratingItems[0].gap)}` }] : []),
      ...(jobs ? [] : scoreItems.map((i) => ({ value: pair(round(i.x), round(i.y)), label: `${scoreLabel(data, ga, i.key)}: ${cardVerdict(i.v, i.gap)}` }))),
    ];
    // Role ratings: the parts of the rating where the two differ most, clear edges first.
    const jobCards = jobs ? scoreItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 4 - head.length)
      .map((i) => ({ value: pair(round(i.x), round(i.y)), label: `${jobLabel(data, ga, i.key)}, 0 to 100: ${cardVerdict(i.v, i.gap)}` })) : [];
    const picks = jobs ? [] : statItems.slice().sort((x, y) => Number(!!y.edge) - Number(!!x.edge) || y.gap - x.gap).slice(0, 4 - head.length);
    return {
      kicker: cardSource(data).kicker + kicker, headline: title, note: none ?? undefined,
      stats: [
        ...head,
        ...jobCards,
        ...picks.map(({ key: k, v, gap }) => ({
          value: pair(fmtStat(k, A.per90[k] ?? null), fmtStat(k, B.per90[k] ?? null)),
          label: `${data.stats[k].label} ${statUnit(k)}: ${cardVerdict(v, gap)}`,
        })),
      ],
      sample: `${a} ${A.minutes.toLocaleString()} min in ${A.ci?.matches ?? "–"} matches, ${b} ${B.minutes.toLocaleString()} in ${B.ci?.matches ?? "–"}, ${[...new Set([...A.seasons, ...B.seasons])].sort()[0]} on`,
      date: `data to ${fmtDate(generated)}${cardSource(data).date}`,
      file: `${a} v ${b}`,
    };
  };

  const statRow = (k: string, rated: boolean) => {
      const s = data.stats[k];
      const line = (tag: string, v: number | null | undefined, pc: number | null | undefined, inGroup: boolean,
        ci: Range | undefined, ci90: Range | undefined, tone: "a" | "b", why?: string) => (
        <div className="cmp-line" title={ci90 ? `90% range ${fmtRange(k, ci90)} ${statUnit(k)}` : undefined}>
          <span className="k">{tag}</span>
          <span className="v">{fmtStat(k, v ?? null)}</span>
          <span className="track">
            {inGroup && pc != null && <i style={{ width: `${pc}%` }} />}
            {inGroup && pc != null && ci && <s className="ci" style={{ [tone === "a" ? "right" : "left"]: `${ci[0]}%`, width: `${Math.max(ci[1] - ci[0], 0.6)}%` }} />}
          </span>
          <span className="p">{!inGroup ? "not in this role" : pc == null ? (why ?? "–") : ordinal(Math.round(pc))}</span>
        </div>
      );
      const cell = (p: RatedPlayer, g: PosGroup, tone: "a" | "b") => {
        const inGroup = rated ? data.features[g].includes(k) : p.groups[g]?.pct[k] !== undefined;
        const big = p.big;
        const short = big != null && big.minutes < minBig;
        return (
          <div className={`cmp-side ${tone}`} role="cell">
            {line("All", p.per90[k], p.groups[g]?.pct[k], inGroup, p.ci?.pct[g]?.[k], p.ci?.per90[k], tone)}
            {line(`Top ${topN}`, big?.per90[k], big?.pct[g]?.[k], inGroup, big?.ci?.pct[g]?.[k], big?.ci?.per90[k], tone,
              big?.minutes === 0 ? `no top-${topN} matches` : short ? `under ${minBig} min` : rated ? undefined : "per 90 only")}
          </div>
        );
      };
      const vAll = verdict({ name: a, range: A.ci?.per90[k] }, { name: b, range: B.ci?.per90[k] }, s.lower_is_better, mins(A.minutes, B.minutes));
      const vBig = A.big?.minutes === 0 || B.big?.minutes === 0
        ? { text: `No top-${topN} matches for ${[A, B].filter((p) => p.big?.minutes === 0).map((p) => p.player).join(" or ")}`, edge: null }
        : verdict({ name: a, range: A.big?.ci?.per90[k] }, { name: b, range: B.big?.ci?.per90[k] }, s.lower_is_better,
            mins(A.big?.minutes ?? 0, B.big?.minutes ?? 0));
      return (
        <div className="cmp-row" role="row" key={k}>
          {cell(A, ga, "a")}
          <div className="cmp-label" role="rowheader">{s.label}<small>{statUnit(k)}{s.lower_is_better ? ", lower is better" : ""}</small></div>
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
            <span className="k">{x ? `${x.minutes.toLocaleString()}′` : ""}</span>
            <span className="v">{fmtStat(k, x?.per90 ?? null)}</span>
            <span className="track">{pc != null && <i style={{ width: `${pc}%` }} />}</span>
            <span className="p">{x == null ? `under ${e.min_minutes} min` : pc == null ? "–" : ordinal(Math.round(pc))}</span>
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

  return (
    <section>
      <p className="kicker">{kicker}</p>
      <h1>{title}</h1>
      <DataCredit source={data.source} />
      <Share card={card} />
      <p className="lede">
        Per-90 figures from {data.source} across every new-format season, each set against players of the same {data.roles ? "role" : "position"} with
        {" "}{data.min_minutes}+ minutes. The bar is the percentile: 90 means better than 90% of that group. Each stat shows all
        matches and, below, only matches against the {topN} strongest clubs by Elo: how a player does in big games. The thin
        line on each bar is its 90% range from resampling the player's matches; a clear edge needs ranges that do not overlap.
      </p>
      <div className="controls">
        <Picker label="First player" value={a} names={names} onPick={setA} />
        <Picker label="Second player" value={b} names={names} onPick={setB} />
      </div>

      <div className="cmp-heads">
        <Side p={A} group={ga} setGroup={setGa} tone="a" data={data} />
        <Side p={B} group={gb} setGroup={setGb} tone="b" data={data} />
      </div>

      <Freshness data={data} topN={topN} />

      <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, per 90 minutes and percentile`}>
        {keys.map((k) => statRow(k, true))}
      </div>

      {other.length > 0 && <>
        <h2 className="cmp-section">Not in the rating</h2>
        <p className="note">
          Recorded in every match but not in this position's rating: either not the core of the role, or adding them did not
          {" "}make the rating better at picking the Team of the Season (see <a href="#methods">Methods</a>). Percentiles are against
          {" "}the same position as above; top-{topN} lines give the per 90 only.
        </p>
        <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, stats not in the rating`}>
          {other.map((k) => statRow(k, false))}
        </div>
      </>}

      {extraKeys.length > 0 && <>
        <h2 className="cmp-section">Chance creation, recorded in fewer matches</h2>
        <p className="note">
          {extraKeys.map((k) => extraNote(k)).join(" ")} Percentiles are against the same position with
          {" "}{data.extra_stats![extraKeys[0]].min_minutes}+ minutes in those seasons; there are no top-{topN} lines.
        </p>
        <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, chance creation`}>
          {extraKeys.map((k) => extraRow(k))}
        </div>
      </>}

      <p className="note">
        Percentiles: share of {same ? GROUP_PLURAL[ga] : `${GROUP_PLURAL[ga]} (left) and ${GROUP_PLURAL[gb]} (right)`} with
        {" "}{data.min_minutes}+ new-format minutes that the player beats, {data.roles
          ? "grouped by the role each started the most minutes in (from the line-ups). A player with a quarter of his starts in a second role can be switched to it. The per-90 figures here are raw; the rating also adjusts for possession and opponent strength"
          : `grouped by main ${data.source} position. A player ${data.source} lists in two roles can be switched to the second. The per-90 figures here are raw; the statistical rating also adjusts for opponent strength`}
        {" "}(see <a href="#methods">Methods</a>).
        {data.source === "Sportmonks"
          ? " Sportmonks has no expected goals (xG), so chance quality is seen only through shots, key passes and goals."
          : " FBref has no passing, carrying, aerial or clearance data, so those parts of the game are missing, which matters most for deep midfielders and centre-backs."}
      </p>
      <p className="note">
        {data.big_games == null
          ? `Big-game figures need ${data.source === "Sportmonks" ? "Sportmonks match statistics" : "FBref match reports"}, which have not been fetched, so they show a dash.`
          : <>Top {topN}: matches against each season's {topN} highest clubs by Elo at the end of the season (Elo to date for
            2026/27), from {data.big_games.matches} {data.source === "Sportmonks" ? "matches of Sportmonks statistics" : "FBref match reports"}. Its percentile is against the same position's rated
            players with {minBig}+ such minutes ({same ? `${data.big_games.peers[ga]} ${GROUP_PLURAL[ga]}` : `${data.big_games.peers[ga]} ${GROUP_PLURAL[ga]} and ${data.big_games.peers[gb]} ${GROUP_PLURAL[gb]}`});
            {" "}below that the per-90 is shown without one. A player's own club never counts as his opponent, so a player at a
            top-{topN} club faces fewer of them. The clubs: {Object.entries(data.big_games.clubs).map(([s, c]) => `${s} ${c.map(clubName).join(", ")}`).join("; ")}.</>}
      </p>
    </section>
  );
}
