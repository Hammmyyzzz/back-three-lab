import type { CoreData } from "../data";
import { fmtDate, fullName, pct } from "../data";
import { Dumbbell, Figure } from "./charts";
import { HeroNum, Info, PageHead } from "./ui";

const NOW: [string, string, string][] = [
  ["bracket", "Bracket", "Knockout odds, your picks"],
  ["predictor", "Predictor", "Any two clubs"],
  ["matches", "Matches", "Results and fixtures"],
  ["record", "Track record", "Logged forecasts, scored"],
  ["simulator", "Simulator", "10,000 league-phase runs"],
  ["teams", "Teams", "Season leaderboard"],
];
const DEEP: [string, string, string][] = [
  ["compare", "Compare", "Any two players, 90% ranges"],
  ["ratings", "By position", "Ratings by role"],
  ["benefit", "Who benefits", "32-team v 36-team format"],
  ["players", "Players", "Scorers and stats"],
  ["methods", "Methods", "How it works"],
];
const List = ({ items }: { items: [string, string, string][] }) => (
  <ul className="index">
    {items.map(([href, title, blurb]) => <li key={href}><a href={`#${href}`}><b>{title}</b><span>{blurb}</span></a></li>)}
  </ul>
);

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

  return (
    <>
      <section className="hero">
        <PageHead num={<HeroNum value={`+${top.d.toFixed(2)}`} label={`${top.team}, points a game`} />}>
        <h1>{top.team} gained most from the new format</h1>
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

      <section>
        <div className="figs">
          <div className="fig"><b>{data.matches.length}</b><span>Matches
            <Info label="About matches">New format, {fmtDate(first)} to {fmtDate(last)}.</Info></span></div>
          <div className="fig"><b>{nw.goals_pg.toFixed(2)}</b><span>Goals a game · was {o.goals_pg.toFixed(2)}
            <Info label="About goals">League phase against the old group stage.</Info></span></div>
          <div className="fig"><b>{nw.draw_pct}%</b><span>Draws · was {o.draw_pct}%
            <Info label="About draws">League-phase matches drawn, against the old group stage.</Info></span></div>
          <div className="fig"><b className="accent">{H.rps.toFixed(3)}</b><span>Forecast error · Elo {E.rps.toFixed(3)}
            <Info label="About forecast error" end>
              Ranked probability score (lower is better) on {n} 2026/27 matches the model never saw, against Elo alone. {sameHits
                ? `Both called ${pct(H.accuracy_1x2, 1)} of results.`
                : `It called ${pct(H.accuracy_1x2, 1)} of results, Elo alone ${pct(E.accuracy_1x2, 1)}.`} <a href="#methods">How it was tested</a>
            </Info></span></div>
        </div>
      </section>

      <section className="halves">
        <div className="half now"><div className="half-head"><h2>This season</h2><span>2026/27, live</span></div><List items={NOW} /></div>
        <div className="half"><div className="half-head"><h2>Deep dive</h2><span>Players and the format</span></div><List items={DEEP} /></div>
      </section>
    </>
  );
}
