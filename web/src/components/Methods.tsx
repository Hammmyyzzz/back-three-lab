import type { AppData, PredictorReport, TestScores } from "../types";
import { fmtDate, pct } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";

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
          ["results", "Test results"], ["mc", "Monte Carlo"], ["limits", "Limitations"]].map(([id, t]) => (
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

        <h3 id="limits">Limitations</h3>
        <ul>
          <li><b>League phase only, so far.</b> The live simulation stops at the end of the league phase; the play-offs and knockout rounds are not simulated yet.</li>
          <li><b>A small test.</b> {R.holdout_matches} held-out matches is enough to rank models, not to settle small differences: the accuracy gap between this model and the Elo-only one is {Math.abs(right(H.chosen) - right(H.elo_only))} match{Math.abs(right(H.chosen) - right(H.elo_only)) === 1 ? "" : "es"}.</li>
          <li><b>No xG model.</b> Predictions are built from goals scored, not from chance quality; the player data has no expected-goals column.</li>
          <li><b>Injuries are a manual adjustment.</b> Absences come from a hand-kept file and are shown separately in the Predictor. They are not part of the tested model, because there is no injury history to test them on.</li>
          <li><b>Hand-set Elo.</b> The rating's K and home advantage were chosen, not fitted.</li>
          <li><b>Leaderboard players only.</b> Season scorer lists have cut-offs, so a player's goals across seasons are a minimum, not an exact total.</li>
          <li><b>Formats differ.</b> The old-format comparison sets six group games against eight league games and a different set of opponents; it describes what happened, not what caused it.</li>
          <li><b>Highlight links are searches.</b> Each match links to a video search, not to a specific clip.</li>
        </ul>
      </div>
    </section>
  );
}
