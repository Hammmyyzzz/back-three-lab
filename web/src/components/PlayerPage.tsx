import { useMemo } from "react";
import type { AppData, PlayerAdvanced, Season } from "../types";
import { clubName, fmtDate, fmtPos, num, playerHref, plural, teamHref } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { GROUP_ONE, GROUP_PLURAL, byJobs, cardSource, noOverall, population, scoreLabel, sideScores } from "./ratingUtil";
import { Jobs } from "./Jobs";
import type { CardSpec } from "./card";
import { Share } from "./Share";
import { DataCredit } from "./DataCredit";

interface BoardRow { season: Season; club: string; matches: number | null; goals: number | null; assists: number | null }
const BOARD_COLUMNS: Column<BoardRow>[] = [
  { key: "season", label: "Season", value: (r) => r.season, className: "pin" },
  { key: "club", label: "Club", value: (r) => r.club },
  { key: "matches", label: "Matches", value: (r) => r.matches ?? -1, numeric: true },
  { key: "goals", label: "Goals", value: (r) => r.goals ?? -1, numeric: true },
  { key: "assists", label: "Assists", value: (r) => r.assists ?? -1, numeric: true },
];
const FB_COLUMNS: Column<PlayerAdvanced>[] = [
  { key: "season", label: "Season", value: (p) => p.season, className: "pin" },
  { key: "team", label: "Club", value: (p) => clubName(p.team) },
  { key: "position", label: "Pos.", value: (p) => p.position ?? "" },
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
const POS: Record<string, string> = { FW: "forward", MF: "midfielder", DF: "defender", GK: "goalkeeper" };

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

export function PlayerPage({ data, id }: { data: AppData; id: string }) {
  const P = data.players;
  // Every source is matched on the player's id, never his name, so two people with one name stay apart.
  const total = P.all.find((p) => p.id === id);
  const board = useMemo<BoardRow[]>(() => {
    const out: BoardRow[] = [];
    const a = P["2024/25"].find((p) => p.id === id);
    if (a) out.push({ season: "2024/25", club: a.club, matches: a.apps, goals: a.goals, assists: a.assists });
    const b = P["2025/26"].find((p) => p.id === id);
    if (b) out.push({ season: "2025/26", club: b.club, matches: b.matches, goals: b.goals, assists: b.assists });
    const c = P["2026/27"].find((p) => p.id === id);
    if (c) out.push({ season: "2026/27", club: c.club, matches: c.matches, goals: c.goals, assists: c.assists });
    return out;
  }, [P, id]);
  const fb = useMemo(() => (P.advanced ?? []).filter((p) => p.id === id), [P.advanced, id]);
  const rated = data.player_ratings.players.find((p) => p.id === id);
  // The label: his name, with his club where another player has the same name.
  const player = rated?.player ?? fb[0]?.player ?? total?.player ?? id;
  const boardSort = useSort(board, BOARD_COLUMNS, "season");
  const fbSort = useSort(fb, FB_COLUMNS, "season");

  if (!total && !board.length && !fb.length) {
    // An old link by a name two players share ("#player/Alisson"): offer both.
    const plain = (t: string) => t.replace(/ /g, "-").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const want = plain(decodeURIComponent(id));
    const same = [...new Map([...data.player_ratings.players, ...(P.advanced ?? [])]
      .filter((p) => plain(p.player.replace(/ \([^)]*\)$/, "")) === want).map((p) => [p.id, p.player])).entries()];
    if (same.length) {
      return <section><h1>Which {same[0][1].replace(/ \([^)]*\)$/, "")}?</h1>
        <p className="lede">{same.map(([i, n], k) => <span key={i}>{k > 0 && " or "}<a href={playerHref(i)}>{n}</a></span>)}</p></section>;
    }
    return <section><h1>No player “{player}”</h1><p className="lede"><a href="#players">Back to the player leaders</a></p></section>;
  }

  const latest = fb.slice().sort((a, b) => b.season.localeCompare(a.season))[0];
  const fbMinutes = fb.reduce((s, p) => s + p.minutes, 0);
  const code = (latest?.position ?? "").slice(0, 2);
  const position = total?.position?.toLowerCase() ?? POS[code];
  const club = total?.club ?? (latest ? clubName(latest.team) : board[board.length - 1]?.club);

  const clubs = [...new Set(board.length ? board.map((b) => b.club) : fb.map((f) => clubName(f.team)))];
  const current = Object.keys(data.seasons).sort().slice(-1)[0];
  // The two sources stop at different points in the season in progress; say where, so a
  // leaderboard total and an FBref total that disagree by a match are explained.
  const cov = P.coverage;
  const lb = board.some((b) => b.season === cov.season) ? cov.leaderboards : null;
  const fbNow = fb.find((f) => f.season === cov.season);
  const fbClub = fbNow ? clubName(fbNow.team) : null;
  const fbThrough = fbClub ? cov.stats[fbClub] : undefined;
  const parts = [
    lb && `the leaderboards run through Matchday ${lb.matchday} (${fmtDate(lb.date)})`,
    fbThrough && `${cov.stats_source} runs through Matchday ${fbThrough.matchday} for ${fbClub} (${fmtDate(fbThrough.date)})`,
  ].filter((x): x is string => !!x);
  const differ = lb && fbThrough && lb.matchday !== fbThrough.matchday;
  const sources = parts.length
    ? `For ${cov.season}, ${parts.join(" and ")}${differ ? ", so the two sources’ figures for this season can differ" : ""}.`
    : null;

  const head = total
    ? { value: total.goals, label: `Champions League goals in the new format, with ${plural(total.assists, "assist")}` }
    : { value: fbMinutes.toLocaleString(), label: `Champions League minutes in the new format, from ${cov.stats_source}` };

  // The card: his record as the headline, then goals, assists, minutes and his statistical rating.
  const rg = rated?.groups[rated.main];
  const card = (): CardSpec => {
    const since = `since ${[...board.map((b) => b.season), ...fb.map((f) => f.season)].sort()[0] ?? "2024/25"}`;
    const goals = total?.goals ?? fb.reduce((x, f) => x + (f.goals ?? 0), 0);
    const assists = total?.assists ?? fb.reduce((x, f) => x + (f.assists ?? 0), 0);
    const matches = total?.matches;
    const headline = matches != null
      ? `${player}: ${plural(goals, "goal")} and ${plural(assists, "assist")} in ${plural(matches, "Champions League match", "Champions League matches")} ${since}`
      : `${player}: ${fbMinutes.toLocaleString()} Champions League minutes ${since}`;
    const ci = rated?.ci?.rating[rated.main];
    // No overall rating for his position (midfielders): his separate scores instead, minutes move to the sample line.
    const none = rated ? noOverall(data.player_ratings, rated.main) : null;
    const side = rated && rg?.rating != null && !byJobs(data.player_ratings, rated.main)
      ? sideScores(data.player_ratings, rated.main).filter((s) => rg?.scores?.[s] != null) : [];
    const among = rated ? `among ${population(data.player_ratings, rated.main).length} ${GROUP_PLURAL[rated.main]}` : "";
    const stats: CardSpec["stats"] = [
      { value: String(goals), label: "goals" },
      { value: String(assists), label: "assists" },
    ];
    if (rated && none) {
      for (const s of Object.keys(data.player_ratings.scores?.[rated.main] ?? {})) {
        const v = rg?.scores?.[s], r = rated.ci?.scores?.[rated.main]?.[s];
        stats.push({ value: [{ text: v == null ? "–" : String(Math.round(v)), tone: "a" }],
          label: `${scoreLabel(data.player_ratings, rated.main, s)}, ${among}${r ? `, 90% range ${Math.round(r[0])}–${Math.round(r[1])}` : ""}` });
      }
    } else {
      // Four figures fit the card: with an all-round score beside the rating, minutes move to the sample line.
      if (!side.length) stats.push({ value: fbMinutes ? fbMinutes.toLocaleString() : "–", label: `minutes, from ${cov.stats_source}` });
      if (rated && rg?.rating != null) stats.push({
        value: [{ text: String(Math.round(rg.rating)), tone: "a" }],
        label: `statistical rating ${among}${ci ? `, 90% range ${Math.round(ci[0])}–${Math.round(ci[1])}` : ""}`,
      });
      for (const s of side) {
        const v = rg?.scores?.[s];
        if (v != null) stats.push({ value: [{ text: String(Math.round(v)), tone: "a" }],
          label: `${data.player_ratings.scores![rated!.main]![s].label.toLowerCase()}, every rated stat equally weighted` });
      }
    }
    return {
      kicker: `${cardSource(data.player_ratings).kicker}Scouting report${club ? ` · ${club}` : ""}${position ? ` · ${position}` : ""}`,
      headline, stats, note: none ?? undefined,
      sample: [matches != null ? plural(matches, "match", "matches") : null, (none || side.length) && fbMinutes ? `${fbMinutes.toLocaleString()} ${cov.stats_source} minutes` : null,
        rated?.ci ? `${none ? "scores" : "rating"} from ${rated.ci.matches} ${data.player_ratings.source === "Sportmonks" ? "matches of Sportmonks statistics" : "FBref match reports"}` : null,
        fb.length ? `${cov.stats_source} ${[...new Set(fb.map((f) => f.season))].sort().join(", ")}` : null].filter(Boolean).join(" · "),
      date: `data to ${fmtDate(data.generated)}${cardSource(data.player_ratings).date}`,
      file: player,
    };
  };

  return (
    <>
      <div className="report-head">
        <div>
          <p className="crumb"><a href="#players">Players</a>{club && <> / <a href={teamHref(club)}>{club}</a></>}</p>
          <p className="kicker">Scouting report</p>
          <h1>{player}</h1>
        </div>
        <div className="headline-stat"><b>{head.value}</b><span>{head.label}</span></div>
      </div>

      <div className="summary">
        {total ? (
          <p>
            {player} has {plural(total.goals, "goal")}{total.assists ? ` and ${plural(total.assists, "assist")}` : ""} in {plural(total.matches, "Champions League match", "Champions League matches")} for {andList(clubs)} since the new format began.
          </p>
        ) : fb.length > 0 ? (
          <p>
            {player}{position ? `, a ${position},` : ""} has played {num(fbMinutes)} minutes of Champions League football for {andList(clubs)} since the new format began.
          </p>
        ) : board.length > 0 && (
          <p>{player} is on the {andList(board.map((x) => x.season))} leaderboard{board.length > 1 ? "s" : ""} for {andList(clubs)}.</p>
        )}
        {rated && rg && (rg.rating != null ? (
          <><p>
            {byJobs(data.player_ratings, rated.main) ? <>Rated as {/^[aeiou]/.test(GROUP_ONE[rated.main]) ? "an" : "a"} {GROUP_ONE[rated.main]}{rated.alt ? ` (also ${GROUP_ONE[rated.alt]})` : ""}: </> : null}
            Statistical rating <b>{Math.round(rg.rating)}</b> out of 100 among the {population(data.player_ratings, rated.main).length}{" "}
            {GROUP_PLURAL[rated.main]} with {data.player_ratings.min_minutes}+ minutes
            {rated.ci?.rating[rated.main] ? ` (90% range ${Math.round(rated.ci.rating[rated.main]![0])}–${Math.round(rated.ci.rating[rated.main]![1])})` : ""},
            {" "}from {data.player_ratings.source} statistics adjusted for {byJobs(data.player_ratings, rated.main) ? "possession and " : ""}opponent strength.{" "}
            {!byJobs(data.player_ratings, rated.main) && sideScores(data.player_ratings, rated.main).map((s) => {
              const v = rg.scores?.[s], r = rated.ci?.scores?.[rated.main]?.[s];
              return v == null ? null : <span key={s}>{scoreLabel(data.player_ratings, rated.main, s)} <b>{Math.round(v)}</b>
                {r ? ` (90% range ${Math.round(r[0])}–${Math.round(r[1])})` : ""}.{" "}</span>;
            })}
            <a href={`#ratings/${rated.main}`}>All {GROUP_PLURAL[rated.main]}</a>
          </p>{byJobs(data.player_ratings, rated.main) && <Jobs data={data.player_ratings} p={rated} group={rated.main} />}</>
        ) : noOverall(data.player_ratings, rated.main) && (
          <p>{noOverall(data.player_ratings, rated.main)}. <a href={`#ratings/${rated.main}`}>All {GROUP_PLURAL[rated.main]}</a></p>
        ))}
        {latest && <p>{seasonSentence(latest, current, clubs.length > 1)}</p>}
        {sources && <p className="sources">{sources}</p>}
      </div>
      <DataCredit source={data.player_ratings.source} />
      <Share card={card} />

      {board.length > 0 && (
        <section>
          <h2 className="section-rule">On the leaderboards</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={BOARD_COLUMNS} {...boardSort} /></tr></thead>
              <tbody>
                {boardSort.sorted.map((r) => (
                  <tr key={r.season}>
                    <td className="team pin">{r.season}</td><td className="team"><a href={teamHref(r.club)}>{r.club}</a></td>
                    <td className="n">{dash(r.matches)}</td><td className="n">{dash(r.goals)}</td><td className="n">{dash(r.assists)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">Published scorer and assist leaderboards: MyFootballFacts for 2024/25 (the top 50 scorers, 3+ goals), ESPN for 2025/26 and 2026/27 (the top scorers and assisters, 50 or fewer each, 2026/27 through Matchday {P.coverage.leaderboards.matchday}). Each list stops part-way through the players level at its bottom count, so a dash means the player is not on that list, not that the figure is zero, and totals are “at least”.</p>
        </section>
      )}

      {fb.length > 0 && (
        <section>
          <h2 className="section-rule">{cov.stats_source}, season by season</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={FB_COLUMNS} {...fbSort} /></tr></thead>
              <tbody>
                {fbSort.sorted.map((p) => (
                  <tr key={p.season + p.team}>
                    <td className="team pin">{p.season}</td><td className="team"><a href={teamHref(clubName(p.team))}>{clubName(p.team)}</a></td>
                    <td>{fmtPos(p.position)}</td><td className="n">{num(p.minutes)}</td>
                    <td className="n">{dash(p.goals)}</td><td className="n">{dash(p.assists)}</td>
                    <td className="n">{dash(p.shots)}</td><td className="n">{dash(p.shots_on_target)}</td>
                    <td className="n">{dash(p.tackles_won)}</td><td className="n">{dash(p.interceptions)}</td>
                    <td className="n">{dash(p.yellow)}</td><td className="n">{dash(p.red)}</td>
                    <td className="n">{dash(p.saves)}</td><td className="n">{dash(p.save_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">Champions League only. Rows are matched to the leaderboards by player, not by name, so two players with one name are never merged; a leaderboard name spelled differently from {cov.stats_source} is not linked.</p>
        </section>
      )}
    </>
  );
}
