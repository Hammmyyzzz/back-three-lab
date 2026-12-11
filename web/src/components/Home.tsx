import type { CoreData } from "../data";
import { fmtDate, fullName, pct } from "../data";
import { Dumbbell, Figure } from "./charts";

const SECTIONS: [string, string, string][] = [
  ["teams", "Teams", "Every club's season, ranked by a performance index, with expected points and schedule strength."],
  ["players", "Players", "Scorers and assisters across three seasons, plus minutes, shots, tackles and saves."],
  ["compare", "Compare", "Any two players side by side, per 90 and in big games, with 90% ranges."],
  ["ratings", "By position", "A statistical rating for every player, ranked within his position."],
  ["benefit", "Who benefits", "The old 32-team format against the new one, club by club and country by country."],
  ["simulator", "Simulator", "Each league phase replayed 10,000 times, and live odds for 2026/27."],
  ["bracket", "Bracket", "Every club's odds through the knockouts, the most likely bracket, and your own picks."],
  ["predictor", "Predictor", "Any two clubs: win, draw and loss chances, expected goals and likely scores."],
  ["record", "Track record", "The model's logged forecasts for 2026/27, scored against the results."],
  ["matches", "Matches", "Every result with the model's pre-match odds, and forecasts for the fixtures left."],
  ["methods", "Methods", "How the ratings, the goals model and the simulations work, and how well they test."],
];

export function Home({ data }: { data: CoreData }) {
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
  // Hit rate alone flatters the model when Elo alone calls as many results, so the figure is the ranked probability
  // score, which grades the whole forecast, set against the Elo-only baseline, with both hit rates beside it.
  const sameHits = Math.round(H.accuracy_1x2 * n) === Math.round(E.accuracy_1x2 * n);
  const first = data.match_dates[0], last = data.seasons["2026/27"].last_date;
  // Wording follows the data, so it stays true after future updates.
  const dir = (a: number, b: number) => (b > a ? "up from" : b < a ? "down from" : "the same as");

  return (
    <>
      <section className="hero">
        <p className="kicker">The new format, three seasons in</p>
        <h1>{top.team} gained most from the new format, rising from {top.old_ppg.toFixed(2)} to {top.new_ppg.toFixed(2)} points per match</h1>
        <p className="standfirst">
          Comparing the last three old-format seasons (2021/22 to 2023/24) with the 36-team format since,
          {" "}{fullName(top.team)} improved by {top.d.toFixed(2)} points per match, more than any other club with at
          least 12 matches in each format. {fullName(bot.team)} fell furthest, from {bot.old_ppg.toFixed(2)} to {bot.new_ppg.toFixed(2)}.
        </p>
        <div className="hero-chart">
          <Figure caption="Points per Champions League match. Clubs with at least 12 matches in each format.">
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

      <section>
        <div className="figs">
          <div className="fig"><b>{data.matches.length}</b><span>matches in the new format, {fmtDate(first)} to {fmtDate(last)}</span></div>
          <div className="fig"><b>{nw.goals_pg.toFixed(2)}</b><span>goals per match in the league phase, {dir(o.goals_pg, nw.goals_pg)} {o.goals_pg.toFixed(2)} in the old group stage</span></div>
          <div className="fig"><b>{nw.draw_pct}%</b><span>of league-phase matches drawn, {dir(o.draw_pct, nw.draw_pct)} {o.draw_pct}% in the old group stage</span></div>
          <div className="fig"><b className="accent">{H.rps.toFixed(3)}</b><span>forecast error (ranked probability score, lower is better) on {n} 2026/27 matches the
            model never saw, against {E.rps.toFixed(3)} for Elo alone. {sameHits
              ? `Both called ${pct(H.accuracy_1x2, 1)} of results.`
              : `It called ${pct(H.accuracy_1x2, 1)} of results, Elo alone ${pct(E.accuracy_1x2, 1)}.`} <a href="#methods">How it was tested</a></span></div>
        </div>
      </section>

      <section>
        <h2 className="section-rule">In this edition</h2>
        <ul className="index">
          {SECTIONS.map(([href, title, blurb]) => (
            <li key={href}><a href={`#${href}`}><b>{title}</b><span>{blurb}</span></a></li>
          ))}
        </ul>
      </section>
    </>
  );
}
