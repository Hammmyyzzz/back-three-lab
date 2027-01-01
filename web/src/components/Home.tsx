import { useState } from "react";
import type { AppData, SimTeam } from "../types";
import type { CoreData } from "../data";
import { fmtDate, fullName, num, pct } from "../data";
import { Dumbbell, Figure } from "./charts";
import { FixtureRow } from "./MatchRow";
import { Club, HeroNum, Info, PageHead } from "./ui";
import { href } from "../paths";

type Link = [string, string, string];
const List = ({ items }: { items: Link[] }) => (
  <ul className="index">
    {items.map(([to, title, blurb]) => <li key={to}><a href={href(to)}><b>{title}</b><span>{blurb}</span></a></li>)}
  </ul>
);
const FIXTURES_SHOWN = 6;

/** Spec round 5, A1-A2: during the season Home opens on the live season (favourite to top the table, top-eight
 *  odds, the next matchday's fixtures); the two link lists carry one live number each; the format story follows. */
export function Home({ data }: { data: CoreData }) {
  const [allFixtures, setAllFixtures] = useState(false);
  // The player part arrives a moment after the rest; until then its links keep their plain description.
  const full = data as Partial<AppData>;

  const F = data.format_effect, o = F.old_group, nw = F.new_league;
  // Same rule as the Who benefits view: clubs with 12+ matches in each format, ranked by change.
  const rows = F.clubs.filter((c) => c.old_matches >= 12 && c.new_matches >= 12)
    .map((c) => ({ ...c, d: c.new_ppg - c.old_ppg })).sort((a, b) => b.d - a.d);
  const top = rows[0], bot = rows[rows.length - 1];
  // The chart shows both ends of the ranking: the eight biggest gainers and the five biggest decliners.
  const ends = rows.length > 13 ? [...rows.slice(0, 8), ...rows.slice(-5)] : rows;
  const tones: Record<string, "accent" | "support"> = { [top.team]: "accent" };
  ends.forEach((c) => { if (c.d < 0) tones[c.team] = "support"; });
  const HO = data.predictor.report.holdout, H = HO.chosen, E = HO.elo_only, n = data.predictor.report.holdout_matches;
  const sameHits = Math.round(H.accuracy_1x2 * n) === Math.round(E.accuracy_1x2 * n);
  const first = data.match_dates[0], last = data.seasons["2026/27"].last_date;

  // The live season: odds with known absences where published, else the tested odds with the reason in one line.
  const sim = data.simulation["2026/27|live"];
  const wa = data.with_absences;
  const odds = (t: SimTeam) => wa?.live[t.team] ?? t;
  const nextRound = data.upcoming[0]?.round;
  const next = data.upcoming.filter((u) => u.round === nextRound);
  const live = !!sim && next.length > 0;
  const fav = sim ? sim.teams.slice().sort((a, b) => odds(b).p_first - odds(a).p_first)[0] : undefined;
  const race = sim ? sim.teams.slice().sort((a, b) => odds(b).p_top8 - odds(a).p_top8 || (a.rank_now ?? 99) - (b.rank_now ?? 99)).slice(0, 12) : [];
  const leader = sim?.teams.find((t) => t.rank_now === 1);
  const champ = data.bracket?.teams.length
    ? data.bracket.teams.map((t) => ({ team: t.team, win: wa?.bracket[t.team]?.win ?? t.win })).sort((a, b) => b.win - a.win)[0] : undefined;
  // The fixture the Predictor opens on: the next on the calendar, the biggest by combined Elo if several share the day.
  const elo = (t: string) => data.current_elo[t] ?? 0;
  const nextBig = next.filter((u) => u.date === next[0].date).sort((a, b) => elo(b.home) + elo(b.away) - elo(a.home) - elo(a.away))[0];
  const played = data.matches.filter((m) => m.season === "2026/27").length;
  const tr = data.track_record;
  const scorer = full.players?.["2026/27"].slice().sort((a, b) => (b.goals ?? 0) - (a.goals ?? 0) || a.matches - b.matches)[0];
  const rated = full.player_ratings?.players.length;

  const NOW: Link[] = [
    ["simulator", "Simulator", fav ? `${fav.team} ${pct(odds(fav).p_first)} to top the table` : "10,000 league-phase runs"],
    ["bracket", "Bracket", champ ? `${champ.team} ${pct(champ.win)} to win it` : "Knockout odds, your picks"],
    ["predictor", "Predictor", nextBig ? (nextBig.p_home >= nextBig.p_away
      ? `${nextBig.home} ${pct(nextBig.p_home)} at home to ${nextBig.away}` : `${nextBig.away} ${pct(nextBig.p_away)} at ${nextBig.home}`) : "Any two clubs"],
    ["matches", "Matches", played ? `${num(played)} results in 2026/27` : "Results and fixtures"],
    ["record", "Track record", tr.scored ? `${num(tr.scored)} forecasts scored` : `${num(tr.logged)} forecasts logged`],
    ["teams", "Teams", leader ? `${leader.team} top on ${leader.pts_now ?? 0} points` : "Season leaderboard"],
  ];
  const DEEP: Link[] = [
    ["compare", "Compare", rated ? `${num(rated)} rated players, any two` : "Any two players, 90% ranges"],
    ["ratings", "By position", rated ? `${num(rated)} players in their roles` : "Ratings by role"],
    ["finder", "Finder", "Players who clear a bar in any job or stat"],
    ["leagues", "Leagues", "Top-5 league ratings by role"],
    ["benefit", "Who benefits", `${top.team} +${top.d.toFixed(2)} points a game`],
    ["players", "Players", scorer ? `${scorer.player} ${scorer.goals ?? 0} goals` : "Scorers and stats"],
    ["methods", "Methods", `Tested on ${num(n)} unseen matches`],
  ];

  const story = (
    <section className="hero">
      <PageHead num={<HeroNum value={`+${top.d.toFixed(2)}`} label={`${top.team}, points a game`} />}>
      {live ? <h2 className="htl-story">{top.team} gained most from the new format</h2> : <h1>{top.team} gained most from the new format</h1>}
      <p className="lede head-row">
        Points per match, old format v new. {fullName(bot.team)} fell furthest.
        <Info label="About this chart">
          The last three old-format seasons (2021/22 to 2023/24) against the 36-team format since. {fullName(top.team)} went
          from {top.old_ppg.toFixed(2)} to {top.new_ppg.toFixed(2)} (+{top.d.toFixed(2)}), {fullName(bot.team)} from {bot.old_ppg.toFixed(2)} to {bot.new_ppg.toFixed(2)}.
          Clubs with at least 12 matches in each format; the eight biggest risers and five biggest fallers.
        </Info>
      </p>
      </PageHead>
      <div className="hero-chart">
        <Figure caption="Points per Champions League match. Clubs with 12+ matches in each format.">
          <Dumbbell
            rows={ends.map((c) => ({ key: c.team, label: c.team, a: c.old_ppg, b: c.new_ppg, link: true }))}
            fmt={(v) => v.toFixed(2)} changeFmt={(d) => `${d >= 0 ? "+" : ""}${d.toFixed(2)}`}
            axisTitle="Points per match" mode="highlight" highlight={tones} labelled={[top.team, bot.team]}
            gapAfter={ends.length < rows.length ? 7 : undefined}
            tickValues={[1, 1.5, 2, 2.5]} tickFmt={(v) => v.toFixed(1)}
            oldLabel="Old format" newLabel="New format" />
        </Figure>
      </div>
    </section>
  );

  return (
    <>
      {live && fav && sim && (
        <>
          <section className="hero">
            <PageHead num={<HeroNum tone="accent" value={pct(odds(fav).p_first)} label={`${fav.team}, chance of finishing top`} />}>
              <h1>{fav.team} favourites to top the table</h1>
              <p className="lede head-row">
                From 10,000 simulations of the {sim.remaining ?? next.length} league-phase matches left.
                <Info label="About these odds">
                  Each remaining fixture is played out 10,000 times with the tested goals model, from the table after {sim.after ? fmtDate(sim.after) : "the latest results"};
                  ties are split by UEFA's tiebreaks. {wa ? "Headline figures include known absences; the tested model's figures are beside them." : ""}
                </Info>
              </p>
              {!wa && data.absences_hidden && <p className="note htl-abs">Tested odds, without absences: {data.absences_hidden.note}</p>}
            </PageHead>
          </section>

          <section className="htl-live">
            <div>
              <h2 className="section-rule head-row">Top-eight odds
                <Info label="About top-eight odds">The share of simulations in which each club finishes in the top eight, straight into the round of 16. The 12 most likely clubs; all 36 are in the Simulator.</Info></h2>
              <table className="htl-odds">
                <thead><tr>
                  <th className="n" scope="col"><abbr title="League position now">#</abbr></th>
                  <th scope="col">Club</th>
                  <th className="n" scope="col"><abbr title="Points">Pts</abbr></th>
                  <th className="n" scope="col">Top 8{wa ? " with known absences" : ""}</th>
                  {wa && <th className="n" scope="col">Tested</th>}
                </tr></thead>
                <tbody>
                  {race.map((t) => (
                    <tr key={t.team}>
                      <td className="n">{t.rank_now ?? "–"}</td>
                      <td className="team"><Club team={t.team} /></td>
                      <td className="n">{t.pts_now ?? "–"}</td>
                      <td className="n"><b>{pct(odds(t).p_top8)}</b></td>
                      {wa && <td className="n htl-tested">{pct(t.p_top8)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note"><a href={href("simulator")}>All 36 clubs in the Simulator</a></p>
            </div>
            <div>
              <h2 className="section-rule head-row">{nextRound} · {fmtDate(next[0].date)}
                <Info label="About forecasts">Forecasts, not results: the model's most likely score (dashed), each club's chance of winning and the chance of a draw, and the goals it expects each side to score.</Info></h2>
              {(allFixtures ? next : next.slice(0, FIXTURES_SHOWN)).map((u) => <FixtureRow key={u.date + u.home} u={u} />)}
              {next.length > FIXTURES_SHOWN && (
                <button className="chip more" onClick={() => setAllFixtures(!allFixtures)}>
                  {allFixtures ? `Show the first ${FIXTURES_SHOWN}` : `Show all ${next.length} fixtures`}
                </button>
              )}
            </div>
          </section>
        </>
      )}

      <section className="halves">
        <div className="half now"><div className="half-head"><h2>This season</h2><span>2026/27, live</span></div><List items={NOW} /></div>
        <div className="half"><div className="half-head"><h2>Deep dive</h2><span>Players and the format</span></div><List items={DEEP} /></div>
      </section>

      {story}

      <section>
        <div className="figs">
          <div className="fig"><b>{data.matches.length}</b><span>Matches
            <Info label="About matches">New format, {fmtDate(first)} to {fmtDate(last)}.</Info></span></div>
          <div className="fig"><b>{nw.goals_pg.toFixed(2)}</b><span>Goals a game · was {o.goals_pg.toFixed(2)}
            <Info label="About goals">League phase against the old group stage.</Info></span></div>
          <div className="fig"><b>{Math.round(nw.draw_pct)}%</b><span>Draws · was {Math.round(o.draw_pct)}%
            <Info label="About draws">League-phase matches drawn, against the old group stage.</Info></span></div>
          <div className="fig"><b>{H.rps.toFixed(3)}</b><span>Forecast error · Elo {E.rps.toFixed(3)}
            <Info label="About forecast error" end>
              Ranked probability score (lower is better) on {n} 2026/27 matches the model never saw, against Elo alone. {sameHits
                ? `Both called ${pct(H.accuracy_1x2)} of results.`
                : `It called ${pct(H.accuracy_1x2)} of results, Elo alone ${pct(E.accuracy_1x2)}.`} <a href={href("methods")}>How it was tested</a>
            </Info></span></div>
        </div>
      </section>
    </>
  );
}
