import type { AppData, PredictorReport, TestScores } from "../types";
import { fmtDate, pct } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { GROUPS, GROUP_PLURAL, cap, population } from "./ratingUtil";

type Candidate = PredictorReport["candidates"][number];
const f3 = (v: number) => v.toFixed(3);
const f4 = (v: number) => v.toFixed(4);

const CANDIDATE_COLUMNS: Column<Candidate>[] = [
  { key: "model", label: "Candidate", value: (c) => c.model, className: "pin" },
  { key: "ll", label: "Goals log loss", value: (c) => c.tune.goals_logloss, numeric: true, ascending: true },
  { key: "rps", label: "RPS", value: (c) => c.tune.rps, numeric: true, ascending: true },
  { key: "acc", label: "Correct result", value: (c) => c.tune.accuracy_1x2, numeric: true },
  { key: "mae", label: "Goals MAE", value: (c) => c.tune.goals_mae, numeric: true, ascending: true },
];

export function Methods({ data }: { data: AppData }) {
  const P = data.predictor, R = P.report, E = data.models.elo;
  const cands = useSort(R.candidates, CANDIDATE_COLUMNS, "ll");
  const chosen = R.candidates.find((c) => c.model === P.model);
  const H = R.holdout;
  const live = data.simulation["2026/27|live"];
  const homeX = Math.exp(P.coef.home), eloX = Math.exp(P.coef.elo ?? 0);
  const hold: [string, TestScores][] = [["The chosen model", H.chosen], ["Elo gap only", H.elo_only], ["Average goals only", H.baseline]];
  const right = (s: TestScores) => Math.round(s.accuracy_1x2 * R.holdout_matches);
  const PR = data.player_ratings;
  const tsLinks = [...new Map(PR.team_of_season.map((t) => [t.season, t.source_url])).entries()];

  return (
    <section className="prose-page">
      <p className="kicker">Methods</p>
      <h1>How the numbers are made, and how well they test</h1>
      <p className="standfirst">
        Everything here is rebuilt from the match files after every matchday. The goals model was chosen on one
        season and then checked on another it never saw; the results below are from that check, not from the data
        it was fitted on.
      </p>
      <ul className="toc">
        {[["elo", "Elo ratings"], ["poisson", "The goals model"], ["dc", "Dixon-Coles"], ["walk", "Walk-forward testing"],
          ["results", "Test results"], ["mc", "Monte Carlo"], ["rating", "Statistical player rating"], ["ranges", "Confidence ranges"], ["passing", "2024/25 passing"], ["limits", "Limitations"]].map(([id, t]) => (
          <li key={id}><a href={`#methods`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView(); }}>{t}</a></li>
        ))}
      </ul>

      <div className="prose">
        <h3 id="elo">Elo ratings</h3>
        <p>
          Every club starts at 1500. Before each match the two ratings give an expected result: a club 200 points
          stronger is expected to take about three-quarters of the points, and the home side gets a {E.home_advantage}-point
          head start (none in the final, which is at a neutral ground). After the match the winner takes points from the
          loser in proportion to how surprising the result was, scaled by K = {E.k} and by the margin, so a big win
          moves the ratings more than a narrow one. A shoot-out counts as a draw.
        </p>
        <p className="formula">change = {E.k} × (ln(margin + 1) + 1) × (result − expected)</p>
        <p>K and the home advantage were set by hand, not tuned, and the ratings carry over from season to season.</p>

        <h3 id="poisson">The goals model</h3>
        <p>
          The predictor works in goals, not results. For each side it estimates expected goals from four things: the
          club's attacking strength, the opponent's defensive strength, the Elo gap before kick-off and a country
          strength (how clubs from the same league have done, which helps with clubs new to the competition), plus home
          advantage. The number of goals each side scores is then treated as a Poisson count around that expectation, which
          gives a probability for every scoreline and so for a win, a draw or a loss.
        </p>
        <p className="formula">expected goals = exp(intercept + attack + opponent defence + home + {P.coef.elo?.toFixed(3)} × Elo gap / 100 + {P.coef.country?.toFixed(3)} × country gap)</p>
        <p>
          It is fitted by ridge-penalised Poisson regression (penalty {P.alpha}), which pulls the team strengths of clubs
          with few matches towards average. In the current fit, playing at home multiplies a side's expected goals by
          {" "}{homeX.toFixed(2)}, and each 100 points of Elo advantage by {eloX.toFixed(2)}.
        </p>

        <h3 id="dc">Dixon-Coles</h3>
        <p>
          Two independent Poisson counts get the low scores slightly wrong: real matches end 0–0 and 1–1 at a different
          rate than the plain model expects. The Dixon-Coles correction adjusts just those four scorelines (0–0, 1–0, 0–1,
          1–1) with one parameter, ρ, fitted on the tuning season's out-of-sample predictions. Here ρ = {P.rho.toFixed(3)}
          {P.rho < 0 ? ", which makes 0–0 and 1–1 a little more likely and 1–0 and 0–1 a little less likely" : P.rho > 0 ? ", which makes 0–0 and 1–1 a little less likely and 1–0 and 0–1 a little more likely" : ", so no adjustment"}.
          {chosen && <> On 2025/26 it moved the exact-score log loss from {f4(chosen.tune.exact_score_logloss)} to {f4(R.tune_with_dc.exact_score_logloss)}: a small gain.</>}
        </p>

        <h3 id="walk">Walk-forward testing</h3>
        <p>
          Every candidate model was tested the way it would be used. For each matchday of 2025/26 it was fitted only on
          matches played before that day, then asked to predict that day's goals; nothing was scored on data the model
          had already seen. That gives {R.tune_matches} out-of-sample predictions per candidate. The winner is the one with
          the lowest goals log loss, and a model with more features had to beat a simpler one by at least 0.001 to be
          preferred. Head-to-head records, recent form and the old-format record were tried this way and left out
          because they did not help enough.
        </p>
      </div>

      <div className="scroll gap">
        <table>
          <thead><tr><SortHeaders columns={CANDIDATE_COLUMNS} {...cands} /></tr></thead>
          <tbody>
            {cands.sorted.map((c) => (
              <tr key={c.model}>
                <td className="team pin">{c.model}{c.model === P.model && <span className="pill win"> chosen</span>}</td>
                <td className="n">{f4(c.tune.goals_logloss)}</td><td className="n">{f4(c.tune.rps)}</td>
                <td className="n">{pct(c.tune.accuracy_1x2, 1)}</td><td className="n">{f3(c.tune.goals_mae)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="caption">Tuning season, 2025/26: {R.tune_matches} matches, each predicted walk-forward. Lower is better for log loss, RPS and MAE.</p>

      <div className="prose">
        <h3 id="results">Test results</h3>
        <p>
          The chosen model ({P.model}) was then run the same way over the {R.holdout_matches} matches of 2026/27 so far,
          which played no part in choosing it. It called {right(H.chosen)} results correctly, against {right(H.elo_only)} for a
          model using only the Elo gap and {right(H.baseline)} for one that predicts average goals for everyone.
          {H.chosen.rps < H.elo_only.rps
            ? " Its clearer gain is in the ranked probability score (RPS), which grades the whole win/draw/loss forecast rather than just the most likely outcome."
            : " On the ranked probability score (RPS), which grades the whole win/draw/loss forecast, it does not beat the Elo-only model on this sample."}
        </p>
      </div>
      <Scroll>
        <table>
          <thead><tr><th scope="col" className="pin">Model</th><th scope="col" className="n">Correct result</th><th scope="col" className="n">RPS</th><th scope="col" className="n">Result log loss</th><th scope="col" className="n">Goals MAE</th></tr></thead>
          <tbody>
            {hold.map(([name, s]) => (
              <tr key={name}>
                <td className="team pin">{name}</td><td className="n">{pct(s.accuracy_1x2, 1)} ({right(s)})</td>
                <td className="n">{f3(s.rps)}</td><td className="n">{f3(s.logloss_1x2)}</td><td className="n">{f3(s.goals_mae)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Held-out check: {R.holdout_matches} matches of 2026/27, through {fmtDate(data.seasons["2026/27"].last_date)}. Lower is better except for correct results.</p>

      <div className="prose">
        <h3 id="mc">Monte Carlo</h3>
        <p>
          To turn match odds into table odds, the remaining league-phase fixtures are played out {live?.sims.toLocaleString() ?? "10,000"} times.
          In each run every fixture's goals are drawn at random from the model's expected goals, added to the real table,
          and the clubs are ranked by points, then goal difference, then goals scored (UEFA's first tiebreaks; anything
          still level is settled at random). A club's top-eight chance is simply the share of runs in which it finished in
          the top eight.{live?.remaining != null && <> The current run covers the {live.remaining} fixtures left after {fmtDate(live.after ?? "")}.</>}
          {" "}The completed seasons are replayed with a simpler goals model driven only by the Elo gap, using each club's
          end-of-season rating, to show who finished above or below where their strength suggested.
        </p>

        <h3 id="rating">Statistical player rating</h3>
        <p>
          The <a href="#ratings">By position</a> and <a href="#compare">Compare</a> pages use FBref's season totals for every player
          with {PR.min_minutes}+ minutes in the new format, turned into per-90 figures and compared within each main FBref position
          (goalkeeper, defender, midfielder, forward). A percentile of 80 means the player beats 80% of that group.
        </p>
        <p>
          <b>No overall rating for midfielders.</b> A midfielder's game is mostly passing, progressive play and chance creation,
          and none of that is in our sources for all three seasons. An overall midfielder rating would rank them on what is
          left, mainly goals and shots, so it is not shown. Instead, midfielders get two separate scores, each named with the
          stats it uses: {Object.keys(PR.scores?.MF ?? {}).map((s) => {
            const d = PR.scores!.MF![s];
            return `${d.label} (${d.stats.map((k) => PR.stats[k].label.toLowerCase()).join(", ")})`;
          }).join(" and ")}. Each is the average of those stats' opponent-adjusted percentiles, equally weighted, shown as a
          percentile among midfielders, with a 90% range from the same resampling as below. The midfielder weights in the
          table further down were still fitted and tested, but they are not used. The separate <a href="#passing">2024/25
          passing view</a> covers one season only.
        </p>
        <p>
          <b>Opponent strength.</b> The rating is built from season totals, so each player is credited with his
          club's average pre-match opponent Elo that season. Goals, assists and shots are scaled by the goals model's own Elo
          effect ({Math.exp(PR.opponent.elo_coef).toFixed(3)} times per 100 points), so the same output against stronger opponents
          counts for more; a keeper's goals against is scaled the other way. Tackles, interceptions, crosses, fouls and save % are
          left as they are. The average opponent was rated {PR.opponent.mean_opp_elo}.
        </p>
        <p>
          <b>Big games.</b>{" "}
          {PR.big_games == null
            ? "The Compare page's big-game line needs FBref match reports, which have not been fetched, so it shows a dash."
            : <>The Compare page also splits each stat by opponent, from {PR.big_games.matches} FBref match reports (one line per
              player per match); added up, they equal FBref's season totals for every player and stat. &ldquo;Top {PR.big_games.top_n}&rdquo; means the {PR.big_games.top_n} highest clubs by Elo at the end of
              that season, Elo to date for 2026/27. End-of-season Elo is used because every club starts the new format at 1500, so
              kick-off ratings early in 2024/25 tell little. Those figures are raw per-90s, not opponent-adjusted, and their
              percentile is against the same position's rated players with {PR.big_games.min_minutes}+ such minutes. They are not
              part of the rating. Match reports run through {Object.entries(PR.big_games.through).map(([s, d]) => `${d} (${s})`).join(", ")}.</>}
        </p>
        <p>
          <b>Weights.</b> For each position a logistic regression learned which stats separate UEFA's official Champions League
          Team of the Season, chosen by UEFA's Technical Observer Group
          ({tsLinks.map(([season, url], i) => <span key={season}>{i > 0 && ", "}<a href={url} target="_blank" rel="noopener noreferrer">{season}</a></span>)}; names only),
          from every other player in that position with {PR.min_train_minutes}+ minutes that season. Players are grouped by FBref's
          position, not UEFA's: Lamine Yamal and Raphinha are FBref midfielders, Khvicha Kvaratskhelia an FBref forward, and UEFA's
          "Gabriel" is Gabriel Magalhães. To test it, the model was trained on one season and asked to rank the other season's picks
          (both ways round), against the same ranking with every stat weighted equally. The score is the area under the ROC curve:
          0.5 is guessing, 1.0 puts every pick above every other player. The trained weights are used only where they did better.
        </p>
      </div>
      <Scroll>
        <table>
          <thead><tr><th scope="col">Position</th><th scope="col" className="n">Players</th><th scope="col" className="n">UEFA picks</th>
            {PR.train_seasons.map((s) => <th key={s} scope="col" className="n">Tested on {s}: trained / equal</th>)}<th scope="col">Weights used</th></tr></thead>
          <tbody>
            {GROUPS.map((g) => { const w = PR.weights[g]; return (
              <tr key={g}>
                <td className="team">{cap(GROUP_PLURAL[g])}</td><td className="n">{w.sample}</td><td className="n">{w.picks}</td>
                {w.folds.map((f) => <td key={f.test_season} className="n">{f.auc_trained.toFixed(2)} / {f.auc_equal.toFixed(2)} <span className="muted">({f.test_picks} of {f.test_players})</span></td>)}
                <td className={w.method === "trained" ? "strong" : undefined}>{w.method === "trained" ? "Trained" : "Equal"}</td>
              </tr>
            ); })}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Training sample: player-seasons in {PR.train_seasons.join(" and ")} with {PR.min_train_minutes}+ minutes. Higher is better. In brackets: UEFA picks among the players in the tested season.</p>
      <Scroll>
        <table>
          <thead><tr><th scope="col">Position</th><th scope="col">Stat</th><th scope="col" className="n">Trained weight</th><th scope="col" className="n">Equal weight</th><th scope="col" className="n">Opponent-adjusted</th></tr></thead>
          <tbody>
            {GROUPS.flatMap((g) => PR.features[g].map((k, i) => (
              <tr key={g + k}>
                <td className="team">{i === 0 ? `${cap(GROUP_PLURAL[g])} (${population(PR, g).length} rated)` : ""}</td>
                <td>{PR.stats[k].label}{PR.stats[k].lower_is_better ? " (lower is better)" : ""}</td>
                <td className={`n${PR.weights[g].method === "trained" ? " strong" : ""}`}>{PR.weights[g].trained[k].toFixed(2)}</td>
                <td className={`n${PR.weights[g].method === "equal" ? " strong" : ""}`}>{PR.weights[g].equal[k].toFixed(2)}</td>
                <td className="n">{PR.stats[k].opponent_adjusted ? "Yes" : "No"}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Weights in bold are the ones used. Trained weights apply to percentiles on a 0-to-1 scale; a negative weight means that, with the other stats held level, more of it went with fewer UEFA picks. With so few picks some of these signs are likely to be noise.</p>

      <div className="prose">
        <h3 id="ranges">Confidence ranges</h3>
        <p>
          A per-90 figure from 30 matches could easily have come out a bit higher or lower: a couple of goals either way
          changes it a lot. To show how much, every comparison carries a <b>90% range</b>, worked out by resampling.
        </p>
        <p>
          <b>How.</b> Take the matches a player actually played, say 31. Draw 31 of them at random, allowing the same match to be
          drawn twice and others not at all, and work out his per-90 from that pretend set of matches. Do it
          {" "}{(PR.bootstrap?.resamples ?? 2000).toLocaleString()} times. Leaving out the lowest 5% and highest 5% of the results
          gives the range: the per-90 figures a season like his could plausibly have produced. A player with many matches, or a
          very steady output, gets a narrow range; a few matches or a couple of big nights give a wide one. The random draws
          use a fixed seed, so the ranges are the same every time the data is rebuilt.
        </p>
        <p>
          <b>Where.</b> On the <a href="#compare">Compare</a> page every per-90 bar carries its range (a thin line with end marks),
          drawn as percentiles of the same position group, for all matches and for matches against the top-8 Elo clubs, each
          resampled from those matches only. The statistical rating gets a range too: the whole rating, opponent adjustment and
          weights included, is redone for every resample. On the <a href="#predictor">Predictor</a>, each club's goals scored
          and conceded per match since {data.team_ranges.seasons[0]} are resampled the same way, by match.
        </p>
        <p>
          <b>The verdict.</b> &ldquo;Clear edge to X&rdquo; means the two 90% ranges do not overlap at all; anything else is
          &ldquo;Too close to call&rdquo;, with the minutes or matches behind it. That is a cautious rule: two ranges can overlap a
          little while one player is still probably better, so &ldquo;too close to call&rdquo; means the data cannot separate
          them with confidence, not that they are equal. Ranges come only from the match reports already downloaded; a stat FBref
          does not record still has no figure and no range.
        </p>

        <h3 id="passing">2024/25 passing (API-Football)</h3>
        <p>
          FBref publishes no passing data for these matches, so passes, pass accuracy, key passes, dribbles and duels come
          from <a href="https://www.api-football.com">API-Football</a>'s statistics for each player in each match. Its free plan
          covers 2024/25 but not later seasons, so this is a <b>separate view for 2024/25 only</b>, on <a href="#compare">Compare</a>
          {" "}and <a href="#ratings">By position</a>. It is kept out of the three-season statistical rating, which needs the same
          stats for every season.
        </p>
        <p>
          <b>Empty fields.</b> API-Football leaves a count empty when it has nothing recorded, so empty can mean 0 or missing.
          The rule: in a match where the player has minutes <i>and</i> at least one detailed stat recorded (passes, shots,
          tackles, duels, dribbles or fouls), an empty count is 0. Where he has minutes but none of those, every stat from that
          match is treated as missing, and those minutes are left out of his per-90s.
        </p>
        <p>
          <b>Names.</b> Each API-Football player is matched to FBref by club plus name. Accents, capitals, dots and hyphens are
          ignored, but nothing else is guessed. A player whose name does not match is not used and is not dropped silently: every
          one is listed with his club and minutes for a confirmed alias, and only confirmed aliases are added.
          {data.passing?.complete && data.passing.names && <> Of {data.passing.names.api_players.toLocaleString()} names,
            {" "}{data.passing.names.matched.toLocaleString()} are matched ({data.passing.names.aliases} by confirmed alias) and
            {" "}{data.passing.names.unmatched} are not ({data.passing.names.unmatched_minutes.toLocaleString()} minutes).</>}
        </p>
        <p>
          <b>Figures.</b> Pass accuracy is accurate passes over all passes; the others are per 90 minutes. A player needs
          {" "}{data.passing?.min_minutes ?? 450}+ minutes with detailed stats in 2024/25, and percentiles are against players of the
          same FBref 2024/25 position. The 90% ranges and verdicts work as above, resampling his 2024/25 matches. The figures are raw:
          unlike the rating, they are not adjusted for opponent strength.
        </p>
        <p>
          <b>Only with the whole season.</b> The view appears only once all {data.passing?.of ?? 189} matches are in. The free plan
          allows 100 requests a day, so the season is fetched over two days, and the first half is nearly all league phase.
          {data.passing && !data.passing.complete && <> At the moment {data.passing.matches} of {data.passing.of} matches are in, so
            it is hidden.</>}
        </p>

        <h3 id="limits">Limitations</h3>
        <ul>
          <li><b>League phase only, so far.</b> The live simulation stops at the end of the league phase; the play-offs and knockout rounds are not simulated yet.</li>
          <li><b>A small test.</b> {R.holdout_matches} held-out matches is enough to rank models, not to settle small differences: the accuracy gap between this model and the Elo-only one is {Math.abs(right(H.chosen) - right(H.elo_only))} match{Math.abs(right(H.chosen) - right(H.elo_only)) === 1 ? "" : "es"}.</li>
          <li><b>No xG model.</b> Predictions are built from goals scored, not from chance quality; the player data has no expected-goals column.</li>
          <li><b>Injuries are a manual adjustment.</b> Absences come from a hand-kept file and are shown separately in the Predictor. They are not part of the tested model, because there is no injury history to test them on.</li>
          <li><b>Hand-set Elo.</b> The rating's K and home advantage were chosen, not fitted.</li>
          <li><b>Leaderboard players only.</b> Season scorer lists have cut-offs, so a player's goals across seasons are a minimum, not an exact total.</li>
          <li><b>Formats differ.</b> The old-format comparison sets six group games against eight league games and a different set of opponents; it describes what happened, not what caused it.</li>
          <li><b>The player rating sees only what FBref publishes.</b> There is no passing, progressive carrying, chance creation beyond assists, aerial duels, clearances, blocks or pressing data, so deep-lying midfielders and centre-backs are judged on a thin slice of their game, and the midfielder rating leans towards attacking midfielders. The <a href="#passing">2024/25 passing figures</a> from API-Football are shown separately and are not part of it.</li>
          <li><b>Tiny training set.</b> The weights rest on {PR.team_of_season.length} UEFA picks across two seasons ({GROUPS.map((g) => `${PR.weights[g].picks} ${GROUP_PLURAL[g]}`).join(", ")}). They also reflect what UEFA's observers value, which is not the same as what wins matches. Several picks are in the rated group too, so their own high ratings are partly what the weights were fitted to.</li>
          <li><b>Club-level opponent strength.</b> A player who missed the hardest games is credited with his club's full schedule; keeper goals against and clean sheets depend heavily on the defence in front of him.</li>
          <li><b>Highlight links are searches.</b> Each match links to a video search, not to a specific clip.</li>
        </ul>
      </div>
    </section>
  );
}
