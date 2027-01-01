import type { ReactNode } from "react";
import type { AppData, FeatureSelection, PosGroup, PredictorReport, TestScores } from "../types";
import { fmtDate, num, pct, plural, safeUrl } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { CREATIVE_NOTE, GROUP_PLURAL, cap, groupList, population } from "./ratingUtil";
import { RoleRatingTables, RoleRatingText } from "./RoleRatingMethods";
import { DataCredit } from "./DataCredit";
import { HeroNum, PageHead } from "./ui";
import { href } from "../paths";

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

const SECTIONS = [["elo", "Elo ratings"], ["poisson", "The goals model"], ["dc", "Dixon-Coles"], ["walk", "Walk-forward testing"],
  ["results", "Test results"], ["upsets", "Upsets"], ["mc", "Monte Carlo"], ["bracket", "Bracket"], ["absences", "Known absences"],
  ["rating", "Player rating"], ["profiles", "Profiles and style"], ["ranges", "Confidence ranges"], ["limits", "Limitations"]] as const;

/** One Methods section (spec round 5 E2): its heading, one plain sentence, and the working folded under "Details". */
function Sec({ id, title, lead, children }: { id: string; title: string; lead: string; children: ReactNode }) {
  return (
    <div className="m-sec" id={`m-${id}`}>
      <h3>{title}</h3>
      <p className="m-lead">{lead}</p>
      <details className="fold m-details">
        <summary>Details</summary>
        {children}
      </details>
    </div>
  );
}

export function Methods({ data }: { data: AppData }) {
  const P = data.predictor, R = P.report, E = data.models.elo, WA = data.with_absences, AV = data.availability;
  const cands = useSort(R.candidates, CANDIDATE_COLUMNS, "ll");
  const chosen = R.candidates.find((c) => c.model === P.model);
  const H = R.holdout;
  const live = data.simulation["2026/27|live"];
  const homeX = Math.exp(P.coef.home), eloX = Math.exp(P.coef.elo ?? 0);
  const hold: [string, TestScores][] = [["The chosen model", H.chosen], ["Elo gap only", H.elo_only], ["Average goals only", H.baseline]];
  const right = (s: TestScores) => Math.round(s.accuracy_1x2 * R.holdout_matches);
  const PR = data.player_ratings;
  const SM = PR.source === "Sportmonks";
  const GROUPS = groupList(PR);
  const tsLinks = [...new Map(PR.team_of_season.map((t) => [t.season, t.source_url])).entries()];
  // How the pre-match draw chances compare with the draws that happened (walk-forward forecasts, every match with one).
  const pre = data.matches.filter((m) => m.pre);
  const drawSaid = pre.reduce((t, m) => t + m.pre!.p_draw, 0) / (pre.length || 1);
  const drawHappened = pre.filter((m) => m.hg === m.ag).length / (pre.length || 1);
  const minDraw = pre.reduce((lo, m) => Math.min(lo, m.pre!.p_draw), 1);

  return (
    <section className="prose-page">
      <PageHead num={<HeroNum value={num(R.holdout_matches)} label="Matches in the blind test" />}>
      <h1>How the numbers are made</h1>
      <p className="standfirst">
        Rebuilt after every matchday. The goals model was chosen on one season and checked on another it never saw;
        the results below are from that check.
      </p>
      </PageHead>
      <DataCredit source={PR.source} minutes={PR.samples?.minutes} through={PR.through} league={!!PR.league_prior?.used} />
      <ul className="toc">
        {SECTIONS.map(([id, t]) => (
          <li key={id}><a href={href("methods")} onClick={(e) => { e.preventDefault(); document.getElementById(`m-${id}`)?.scrollIntoView(); }}>{t}</a></li>
        ))}
      </ul>

      <Sec id="elo" title="Elo ratings" lead="Every club has a rating that rises when it does better than expected and falls when it does worse.">
        <div className="prose">
        <p>
          Every club starts at 1500. Before each match the two ratings give an expected result: a club 200 points
          stronger is expected to take about three-quarters of the points, and the home side gets a {E.home_advantage}-point
          head start (none in the final, which is at a neutral ground). After the match the winner takes points from the
          loser in proportion to how surprising the result was, scaled by K = {E.k} and by the margin, so a big win
          moves the ratings more than a narrow one. A shoot-out counts as a draw.
        </p>
        <p className="formula">change = {E.k} × (ln(margin + 1) + 1) × (result − expected)</p>
        <p>K and the home advantage were set by hand, not tuned, and the ratings carry over from season to season.</p>
        </div>
      </Sec>
      <Sec id="poisson" title="The goals model" lead="The predictor estimates how many goals each side will score, then turns that into a chance for every scoreline.">
        <div className="prose">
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
        </div>
      </Sec>
      <Sec id="dc" title="Dixon-Coles" lead="A small correction makes the lowest scores come out at the rate real matches produce them.">
        <div className="prose">
        <p>
          Two independent Poisson counts get the low scores slightly wrong: real matches end 0–0 and 1–1 at a different
          rate than the plain model expects. The Dixon-Coles correction adjusts just those four scorelines (0–0, 1–0, 0–1,
          1–1) with one parameter, ρ, fitted on the tuning season's out-of-sample predictions. Here ρ = {P.rho.toFixed(3)}
          {P.rho < 0 ? ", which makes 0–0 and 1–1 a little more likely and 1–0 and 0–1 a little less likely" : P.rho > 0 ? ", which makes 0–0 and 1–1 a little less likely and 1–0 and 0–1 a little more likely" : ", so no adjustment"}.
          {chosen && <> On 2025/26 it moved the exact-score log loss from {f4(chosen.tune.exact_score_logloss)} to {f4(R.tune_with_dc.exact_score_logloss)}: a small gain.</>}
        </p>
        </div>
      </Sec>
      <Sec id="walk" title="Walk-forward testing" lead="Every candidate model was tested only on matches it had not seen, the way it is used.">
        <div className="prose">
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
                <td className="team pin">{c.model}{c.model === P.model && <>{" "}<span className="pill win">chosen</span></>}</td>
                <td className="n">{f4(c.tune.goals_logloss)}</td><td className="n">{f4(c.tune.rps)}</td>
                <td className="n">{pct(c.tune.accuracy_1x2, 1)}</td><td className="n">{f3(c.tune.goals_mae)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="caption">Tuning season, 2025/26: {R.tune_matches} matches, each predicted walk-forward. Lower is better for log loss, RPS and MAE.</p>
      </Sec>
      <Sec id="results" title="Test results" lead={`On ${num(R.holdout_matches)} matches it never saw, the chosen model called ${right(H.chosen)} results right, against ${right(H.elo_only)} for Elo alone.`}>
        <div className="prose">
        <p>
          The chosen model ({P.model}) was then run the same way over the {R.holdout_matches} matches of 2026/27 so far,
          which played no part in choosing it. It called {right(H.chosen)} results correctly, against {right(H.elo_only)} for a
          model using only the Elo gap and {right(H.baseline)} for one that predicts average goals for everyone.
          {H.chosen.rps < H.elo_only.rps
            ? " Its clearer gain is in the ranked probability score (RPS), which grades the whole win/draw/loss forecast rather than just the most likely outcome."
            : " On the ranked probability score (RPS), which grades the whole win/draw/loss forecast, it does not beat the Elo-only model on this sample."}
          {" "}The <a href={href("record")}>Track record</a> page calls the RPS &ldquo;forecast error&rdquo;: 0 is perfect, lower is better.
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
      </Sec>
      <Sec id="upsets" title="Upsets" lead="An upset is a win for a side that had less than a 1-in-5 chance before kick-off.">
        <div className="prose">
        <p>
          The Matches and team pages call a result an upset when the winner had less than a 1‑in‑5 chance before kick-off
          (under 20%), at home or away. That chance comes from the goals model above, fitted only on matches played
          before that day, or from the prediction log once a match was logged before it was played. The winner is the
          side ahead at the end of the match, extra time included. A draw is never an upset, even when a shoot-out
          settles the tie. The first matchday of 2024/25 has no earlier new-format match to learn from, so its{" "}
          {plural(data.matches.filter((m) => !m.pre).length, "match has", "matches have")} no forecast and cannot be an
          upset. By this rule {data.matches.filter((m) => m.upset).length} of {data.matches.length} results are upsets.
          The model's settings were chosen on 2025/26, so only 2026/27 forecasts are fully held out.
        </p>
        </div>
      </Sec>
      <Sec id="mc" title="Monte Carlo" lead={`Table odds come from playing the remaining fixtures ${live?.sims.toLocaleString() ?? "10,000"} times.`}>
        <div className="prose">
        <p>
          To turn match odds into table odds, the remaining league-phase fixtures are played out {live?.sims.toLocaleString() ?? "10,000"} times.
          In each run every fixture's goals are drawn at random from the model's expected goals, added to the real table,
          and the clubs are ranked by points, then UEFA's tiebreaks in order: goal difference, goals scored, away goals,
          wins, away wins, then the points, goal difference and goals of the clubs they played (anything still level is
          settled at random; UEFA would go on to disciplinary points and club coefficients, which we don't have). The real
          table uses the same order. A club's top-eight chance is simply the share of runs in which it finished in
          the top eight.{live?.remaining != null && <> The current run covers the {live.remaining} fixtures left after {fmtDate(live.after ?? "")}.</>}
          {" "}The completed seasons are replayed with a simpler goals model driven only by the Elo gap, using each club's
          end-of-season rating, to show who finished above or below where their strength suggested.
        </p>
        </div>
      </Sec>
      <Sec id="bracket" title="Bracket" lead="The same runs carry on through the knockouts, under UEFA's rules.">
        <div className="prose">
        <p>
          The <a href={href("bracket")}>Bracket</a> carries the same {live?.sims.toLocaleString() ?? "10,000"} runs on through the
          knockouts, so a club's top-eight chance there is the Simulator's. The rules come from UEFA's competition
          regulations (2026/27, Articles 18-22): positions 1-8 go to the round of 16 and 9-24 to the play-offs, where 9/10
          meet 23/24, 11/12 meet 21/22, 13/14 meet 19/20 and 15/16 meet 17/18; the play-off winners then meet 7/8, 5/6, 3/4
          and 1/2 in turn. The draws only decide which club of each pair goes which way, and the two clubs of every top-eight
          pair land in opposite halves; after that the path to the final is fixed. The better-placed club (or the club that
          knocked it out, which takes over its place) is at home in the second leg. Each run makes its own draw until the
          real one is known; from then on only the draws that give the real pairings are kept, and played legs count as played.
          These rules reproduce every pairing and every second-leg venue of the real 2024/25 and 2025/26 knockouts
          (in 2024/25 the quarter- and semi-final venues were drawn instead; the rule changed for 2025/26).
        </p>
        <p>
          Each leg's goals come from the tested goals model with home advantage for the club at home. Level on aggregate,
          extra time is played at a third of the 90-minute scoring rate, then penalties are a coin flip: our data hold only
          three shoot-outs, far too few to model. The final is one match at a neutral ground, except that the club whose
          stadium hosts it plays at home: in 2027 the {data.bracket.final_venue.stadium}, so {data.bracket.final_venue.home_club ?? "no club"} and
          no one else. The "most likely bracket" replays the knockouts from the single most likely final table (the
          assignment of clubs to places that is most probable overall), so its figures assume that table. In "Make your own"
          each pick shows the model's exact chance for that tie, and the chance of the whole bracket is those chances
          multiplied together, for the table and draw shown. League positions use UEFA's full tiebreak order. Ratings stay
          fixed through each run, and injuries are not included in these figures (see the next section).
        </p>
        </div>
      </Sec>
      <Sec id="absences" title="Known absences" lead="Listed injuries and suspensions give a second set of figures: an adjustment, not part of the tested model.">
        <div className="prose">
        <p>
          {WA ? <>The Simulator and the Bracket show the figures with known absences as their main column, labelled "with known
          absences", with the tested figure in a smaller column beside it: for example {(() => {
            const c = WA.players.find((p) => p.counted)?.team;
            const t = c && data.bracket.teams.find((x) => x.team === c);
            return t ? `${c} to win: ${pct(t.win, 1)} → ${pct(WA.bracket[c].win, 1)}` : "a club's chance to win, before and after";
          })()}.</> : <>The Simulator, Bracket and Predictor can show each affected figure a second time, labelled "With known
          absences (adjustment, not part of the tested model)", beside the tested one. That view is switched off until the
          injury research covers every club to at least a basic standard, so that clubs with research gaps do not look fully
          fit while researched clubs are marked down. {data.absences_hidden?.note}</>} Absences are entered by hand, each with a source link. A row can cover one league matchday, or carry an
          "expected out until" date and then cover every Champions League match of the club from the matchday it starts on to that
          day, knockouts included. Each knockout leg is dated by the last day of its window in UEFA's calendar, so a player
          counts as missing only if he is expected out for the whole window.
        </p>
        <p>
          Every simulated match inside an absence gets the adjustment the Predictor uses. A missing player's share is his
          part of the club's 2026/27 Champions League goals plus assists (and, for defenders and goalkeepers, of its
          defender and goalkeeper minutes). Someone plays instead of him, so we assume the replacement produces {pct(AV.replacement)} of
          what he did ("replacement factor") and count only the other {pct(1 - AV.replacement)}: the club's expected goals are multiplied by one
          minus {pct(1 - AV.replacement)} of the missing attacking share, and its opponent's by one plus {pct(1 - AV.replacement)} of the missing defensive share.
          However many players are out, neither change goes beyond {pct(AV.cap)}. Both figures are assumptions, not fitted. A player
          with no goals, assists or defender minutes this season changes nothing, however important he is; the method sees
          only what the data record. Doubtful players are listed but not counted.
        </p>
        <p>
          The second set uses the same {num(data.bracket.sims)} runs as the first. Each goal count is tied to the tested run's: the
          same random number goes through the adjusted Poisson distribution, so a match no absence touches has exactly
          the same score in both, and the same draws, coin flips and tiebreaks are used. The difference between the two
          figures is therefore the absences, not fresh random noise; a club that never plays an affected one can still move a
          little through the table and the bracket. The tested figures, the fixture forecasts and the forecasts logged
          for the track record never use the adjustment. It is not tested: there is no injury history to test it on.
          Two more limits: the club's rating already includes the matches it has played without the player, so part of
          the absence is counted twice (or, if the club did well without him, the rating has moved the other way); and
          the result depends on the replacement factor, so treat the second figure as a rough guide.
        </p>
        </div>
      </Sec>
      <Sec id="rating" title={PR.roles ? "Player rating" : "Statistical player rating"} lead={PR.roles
        ? "Each player is rated against others in the same role, on the jobs that role does."
        : "Each player is rated against others in the same position, from his per-90 figures."}>
        <div className="prose">
        {PR.roles ? <RoleRatingText data={data} /> : <>
        <h3 id="rating">Statistical player rating</h3>
        <p>
          The <a href={href("ratings")}>By position</a> and <a href={href("compare")}>Compare</a> pages use {SM
            ? <><a href="https://www.sportmonks.com">Sportmonks</a>' statistics for each player in each match, added up over the season,</>
            : "FBref's season totals"} for every player
          with {PR.min_minutes}+ minutes in the new format, turned into per-90 figures and compared within each main {SM ? "Sportmonks" : "FBref"} position
          (goalkeeper, defender, midfielder, forward). A percentile of 80 means the player beats 80% of that group. Each position is
          rated on {GROUPS.map((g) => `${GROUP_PLURAL[g]}: ${PR.features[g].map((k) => PR.stats[k].label.toLowerCase()).join(", ")}`).join("; ")}.
        </p>
        {SM && <>
          <p>
            <b>Sportmonks figures.</b> Sportmonks leaves a count out when it is zero, so a blank counts as 0 in a match where
            that stat is recorded for any player, and stays missing in a match where it is recorded for nobody. A player's goals are
            the higher of his goal count and his goal events, since each misses a few in 2024/25 that the other has; checked
            against every result, two matches still do not add up (an own goal Sportmonks does not record, and one goal credited
            to the wrong player). A goal Sportmonks files under the club that benefits rather than the scorer's own is an own goal.
            A keeper is a player with most of his minutes in goal (the position Sportmonks gives a substitute in one match is not
            reliable); with one keeper in a match his goals against are what his club conceded, own goals included, as FBref counts
            them, and save % is saves over saves plus goals against less own goals.
          </p>
          <p>
            <b>Left out.</b> {Object.values(PR.not_rated ?? {}).map((x) => `${x.label} (recorded in ${Object.entries(x.recorded).map(([s, r]) => `${r![0]} of ${r![1]} matches in ${s}`).join(", ")})`).join("; ")}:
            {" "}not in the rating, which needs every stat in all three seasons. Sportmonks has no expected goals (xG) on this plan.
            {PR.extra_stats && Object.keys(PR.extra_stats).length > 0 && <>{" "}Compare shows {Object.values(PR.extra_stats).map((e) => `${e.label.toLowerCase()} (${e.mode === "recorded" ? `${e.seasons.join(" and ")}, the seasons with it in 85%+ of matches, counting only matches that have it` : "every season; Sportmonks lists one only when it happens, so a match without any counts as none"})`).join(", ")} on
              their own, with a percentile among the position's rated players with {Object.values(PR.extra_stats)[0].min_minutes}+ minutes in those seasons and a 90% range from resampling those matches.</>}
          </p>
        </>}
        {PR.no_overall?.MF && <p>
          <b>No overall rating for midfielders.</b> A midfielder's game is mostly passing, progressive play and chance creation,
          and none of that is in our sources for all three seasons. An overall midfielder rating would rank them on what is
          left, mainly goals and shots, so it is not shown. Instead, midfielders get two separate scores, each named with the
          stats it uses: {Object.keys(PR.scores?.MF ?? {}).map((s) => {
            const d = PR.scores!.MF![s];
            return `${d.label} (${d.stats.map((k) => PR.stats[k].label.toLowerCase()).join(", ")})`;
          }).join(" and ")}, with assists per 90 shown beside them as a percentile of its own. Each score is the average of
          those stats' opponent-adjusted percentiles, equally weighted, shown as a percentile among midfielders. No score is
          given a broad name such as "attacking" or "overall", because each is built from only two stats. {CREATIVE_NOTE}{" "}
          The midfielder weights in the table further down were still fitted and tested, but they are not used.
        </p>}
        <p>
          <b>Opponent strength.</b> The rating is built from season totals, so each player is credited with his
          club's average pre-match opponent Elo that season. {cap(Object.entries(PR.stats).filter(([k, v]) => v.opponent_adjusted && !v.lower_is_better && k !== "goals_against").map(([, v]) => v.label.toLowerCase()).join(", "))} are scaled by the goals model's own Elo
          effect ({Math.exp(PR.opponent.elo_coef).toFixed(3)} times per 100 points), so the same output against stronger opponents
          counts for more; a keeper's goals against is scaled the other way. {cap(Object.entries(PR.stats).filter(([, v]) => !v.opponent_adjusted).map(([, v]) => v.label.toLowerCase()).join(", "))} are
          left as they are. The average opponent was rated {num(PR.opponent.mean_opp_elo)}.
        </p>
        <p>
          <b>Big games.</b>{" "}
          {PR.big_games == null
            ? `The Compare page's big-game line needs ${SM ? "Sportmonks match statistics" : "FBref match reports"}, which have not been fetched, so it shows a dash.`
            : <>The Compare page also splits each stat by opponent, from {SM ? `${PR.big_games.matches} matches of Sportmonks statistics` : `${PR.big_games.matches} FBref match reports`} (one line per
              player per match); added up, they equal {SM ? "the season totals" : "FBref's season totals"} for every player and stat. &ldquo;Top {PR.big_games.top_n}&rdquo; means the {PR.big_games.top_n} highest clubs by Elo at the end of
              that season, Elo to date for 2026/27. End-of-season Elo is used because every club starts the new format at 1500, so
              kick-off ratings early in 2024/25 tell little. Those figures are raw per-90s, not opponent-adjusted, and their
              percentile is against the same position's rated players with {PR.big_games.min_minutes}+ such minutes. They are not
              part of the rating. {SM ? "Sportmonks statistics run" : "Match reports run"} through {Object.entries(PR.big_games.through).map(([s, d]) => `${fmtDate(d)} (${s})`).join(", ")}.</>}
        </p>
        <p>
          <b>Weights.</b> For each position a logistic regression learned which stats separate UEFA's official Champions League
          Team of the Season, chosen by UEFA's Technical Observer Group
          ({tsLinks.map(([season, url], i) => <span key={season}>{i > 0 && ", "}<a href={safeUrl(url)} target="_blank" rel="noopener noreferrer">{season}</a></span>)}; names only),
          from every other player in that position with {PR.min_train_minutes}+ minutes that season. Players are grouped by {SM ? "Sportmonks'" : "FBref's"}{" "}
          position, not UEFA's{SM ? ", and" : ": Lamine Yamal and Raphinha are FBref midfielders, Khvicha Kvaratskhelia an FBref forward, and"} UEFA's
          "Gabriel" is Gabriel Magalhães.{SM && " UEFA's picks are listed by FBref name; each is matched to Sportmonks by club and name."} To test it, the model was trained on one season and asked to rank the other season's picks
          (both ways round), against the same ranking with every stat weighted equally. The score is the area under the ROC curve:
          0.5 is guessing, 1.0 puts every pick above every other player. A third version keeps every weight at zero or above, so a
          stat can count for little but never against a player (free weights can go negative where stats overlap: among
          midfielders who pass and intercept as much, those who also win many tackles tend to be holding players UEFA rarely
          picks). The simplest version that tests best is used: equal weights, then non-negative, then free, each only if it
          beats the simpler one.
        </p>
        {PR.selection && Object.keys(PR.selection).length > 0 && <p>
          <b>Which stats.</b> Each position starts from the core of its role. For {(Object.keys(PR.selection) as PosGroup[]).map((g) => GROUP_PLURAL[g]).join(" and ")},
          {" "}{Object.values(PR.selection)[0]!.candidates.map((k) => PR.stats[k].label.toLowerCase()).join(", ")} were each tried on top: the one
          that most raised the test score in the table below (the mean over both tested seasons, trained or equal weights, whichever is higher) was
          kept, then the next, until none raised it. {(Object.entries(PR.selection) as [PosGroup, FeatureSelection][]).map(([g, x]) =>
            `${cap(GROUP_PLURAL[g])} kept ${x.kept.length ? x.kept.map((k) => PR.stats[k].label.toLowerCase()).join(", ") : "none"} (${x.steps.map((st) => st.auc.toFixed(3)).join(" to ")})`).join("; ")}.
          {" "}{cap(GROUPS.filter((g) => !(g in PR.selection!)).map((g) => `${GROUP_PLURAL[g]} (${PR.weights[g].picks ?? 0} picks)`).join(" and "))} keep
          their core: too few picks to judge an extra stat. Every stat not kept is still on Compare, under &ldquo;Not in the
          rating&rdquo;. The same two seasons choose the stats and score them, so the scores in the table are a little flattering.
        </p>}
        {(Object.keys(PR.scores ?? {}) as PosGroup[]).filter((g) => !PR.no_overall?.[g]).map((g) => Object.entries(PR.scores![g]!).map(([s, d]) => (
          <p key={g + s}>
            <b>{d.label}.</b> Beside the rating, {GROUP_PLURAL[g]} get an {d.label.toLowerCase()}: the same {d.stats.length} opponent-adjusted
            {" "}percentiles, every one weighted equally, shown as a percentile among {GROUP_PLURAL[g]}. In the rating goals count
            {" "}most, because they best separate UEFA's picks; this credits players whose game is spread across passing, creating and
            {" "}defending. It is the &ldquo;equal&rdquo; column of the test above, so it ranks UEFA's picks less well
            {" "}({PR.weights[g].folds!.map((f) => `${f.auc_equal.toFixed(2)} against ${f.auc_trained.toFixed(2)} in ${f.test_season}`).join(", ")}): a
            {" "}second view, not a better rating. Its 90% range comes from the same resampling.
          </p>
        )))}
        </>}
        </div>
      {PR.roles ? <RoleRatingTables data={data} /> : <>
      <Scroll>
        <table>
          <thead><tr><th scope="col">Position</th><th scope="col" className="n">Players</th><th scope="col" className="n">UEFA picks</th>
            {PR.train_seasons.map((s) => <th key={s} scope="col" className="n">Tested on {s}: trained / non-negative / equal</th>)}<th scope="col">Weights used</th></tr></thead>
          <tbody>
            {GROUPS.map((g) => { const w = PR.weights[g]; return (
              <tr key={g}>
                <td className="team">{cap(GROUP_PLURAL[g])}</td><td className="n">{w.sample}</td><td className="n">{w.picks}</td>
                {w.folds!.map((f) => <td key={f.test_season} className="n">{f.auc_trained.toFixed(2)} / {f.auc_nonneg == null ? "–" : f.auc_nonneg.toFixed(2)} / {f.auc_equal.toFixed(2)} <span className="muted">({f.test_picks} of {f.test_players})</span></td>)}
                <td className={w.method !== "equal" ? "strong" : undefined}>{{ trained: "Trained", nonneg: "Non-negative", equal: "Equal", components: "Jobs" }[w.method]}</td>
              </tr>
            ); })}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Training sample: player-seasons in {PR.train_seasons.join(" and ")} with {PR.min_train_minutes}+ minutes. Higher is better. In brackets: UEFA picks among the players in the tested season.</p>
      <Scroll>
        <table>
          <thead><tr><th scope="col">Position</th><th scope="col">Stat</th><th scope="col" className="n">Trained weight</th><th scope="col" className="n">Non-negative</th><th scope="col" className="n">Equal weight</th><th scope="col" className="n">Opponent-adjusted</th></tr></thead>
          <tbody>
            {GROUPS.flatMap((g) => PR.features[g].map((k, i) => (
              <tr key={g + k}>
                <td className="team">{i === 0 ? `${cap(GROUP_PLURAL[g])} (${population(PR, g).length} rated)` : ""}</td>
                <td>{PR.stats[k].label}{PR.stats[k].lower_is_better ? " (lower is better)" : ""}</td>
                <td className={`n${PR.weights[g].method === "trained" ? " strong" : ""}`}>{PR.weights[g].trained?.[k]?.toFixed(2)}</td>
                <td className={`n${PR.weights[g].method === "nonneg" ? " strong" : ""}`}>{PR.weights[g].nonneg?.[k]?.toFixed(2) ?? "–"}</td>
                <td className={`n${PR.weights[g].method === "equal" ? " strong" : ""}`}>{PR.weights[g].equal?.[k]?.toFixed(2)}</td>
                <td className="n">{PR.stats[k].opponent_adjusted ? "Yes" : "No"}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Weights in bold are the ones used. Trained weights apply to percentiles on a 0-to-1 scale; a negative weight means that, with the other stats held level, more of it went with fewer UEFA picks. With so few picks some of these signs are likely to be noise.</p>

      </>}
      </Sec>
      <Sec id="profiles" title="Profiles and style" lead="The same ranks, drawn as a shape: which players play alike, where two sides meet, and how each club plays.">
        <div className="prose">
          <p><b>Radar.</b> Each spoke is one of the role's rated stats, 0 at the centre and 100 (the best in the role) at the edge, with
            {" "}stats where lower is better already turned round. These are the ranks the rating uses, adjusted for opponents and possession,
            {" "}so a spoke can differ from a player's raw per-90 place.</p>
          <p><b>Plays like.</b> The players in the same role whose ranks are closest, stat by stat: 100 less the average gap between the two
            {" "}players' ranks, over the stats both have (three-quarters of them at least). It measures the kind of game, not the level: a squad
            {" "}player can play like a star without being as good.</p>
          <p><b>Player finder.</b> A floor on any job or stat, out of 100 within the role; a player listed in his second role is measured
            {" "}against that role's group.</p>
          <p><b>Matchups (Predictor).</b> Line against line: one side's job in a role (wingers' carrying, say) against the other side's job in
            {" "}the role it faces (full-backs' defending), each the minutes-weighted average of the club's rated players in that role. It describes
            {" "}the squad, not the eleven that starts. When a club has fewer than three players rated over all seasons (new to the
            {" "}competition, say), both sides use this season's ratings instead.</p>
          <p><b>How they play (team pages).</b> Each club's {PR.source} per-match stats summed over its players, as rates and per-match
            {" "}averages with a place out of 100 among the season's clubs: its share of the passes (for possession), opponent passes per
            {" "}tackle, interception or foul (a rough guide to pressing over the whole pitch, not PPDA, which needs where each pass was made),
            {" "}long balls and passes into the final third per 100 passes, possession lost per 100 touches, crosses per 100 passes, and
            {" "}shots for and against per match.</p>
        </div>
      </Sec>
      <Sec id="ranges" title="Confidence ranges" lead="Every comparison carries a 90% range, showing how far a figure could move by chance.">
        <div className="prose">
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
          <b>Where.</b> On the <a href={href("compare")}>Compare</a> page every per-90 bar carries its range (a thin line with end marks),
          drawn as percentiles of the same position group, for all matches and for matches against the top-8 Elo clubs, each
          resampled from those matches only. The statistical rating gets a range too: the whole rating, opponent adjustment and
          weights included, is redone for every resample, and so do the midfielder scores. Ratings and scores are shown as
          percentiles, with the range in words: &ldquo;6th percentile · likely between 1st and 12th&rdquo; means the 90% range of
          his percentile runs from the 1st to the 12th (hover &ldquo;likely&rdquo; on a page for the detail). On the <a href={href("predictor")}>Predictor</a>, each club's goals scored
          and conceded per match since {data.team_ranges.seasons[0]} are resampled the same way, by match.
        </p>
        <p>
          <b>The verdict.</b> &ldquo;Clear edge to X&rdquo; means the two 90% ranges do not overlap at all; anything else is
          &ldquo;Too close to call&rdquo;, with the minutes or matches behind it. The same rule gives the line under each score on
          Compare, such as &ldquo;Defensive work: too close to call (ranges overlap)&rdquo;. That is a cautious rule: two ranges can overlap a
          little while one player is still probably better, so &ldquo;too close to call&rdquo; means the data cannot separate
          them with confidence, not that they are equal. Image cards say &ldquo;too close to call&rdquo; only when the two are also
          near each other (under 15 percentile points apart); a wider gap whose ranges still overlap is called apart (or far apart,
          40+ points) but not settled. Card headlines use only clear edges, the biggest first. Ranges come only from the match reports already downloaded; a stat FBref
          does not record still has no figure and no range.
        </p>
        </div>
      </Sec>
      <Sec id="limits" title="Limitations" lead="What these numbers cannot tell you.">
        <div className="prose">
        <ul>
          <li><b>Knockout odds rest on assumptions.</b> Penalties are a coin flip and extra time runs at a third of the normal scoring rate, both untested for want of data, and every draw outcome is taken as equally likely. Before the league phase ends, the bracket's odds also carry all the uncertainty of the final table.</li>
          <li><b>A small test.</b> {R.holdout_matches} held-out matches is enough to rank models, not to settle small differences: the accuracy gap between this model and the Elo-only one is {Math.abs(right(H.chosen) - right(H.elo_only))} match{Math.abs(right(H.chosen) - right(H.elo_only)) === 1 ? "" : "es"}.</li>
          {pre.length > 0 && <li><b>It expects too many draws.</b> Across the {pre.length} matches with a pre-match forecast, the
            model gave a draw {pct(drawSaid, 1)} on average; {pct(drawHappened, 1)} of those matches were drawn, so its draw chances
            run high and its win chances a little low. In very uneven matches the draw chance gets very small (the lowest it gave
            was {pct(minDraw, 1)}). The Dixon-Coles adjustment above changes only the four lowest scorelines.</li>}
          <li><b>No xG model.</b> Predictions are built from goals scored, not from chance quality; the player data has no expected-goals column.</li>
          <li><b>Injuries are a manual adjustment.</b> Absences come from a hand-kept file and are shown separately, in the Predictor and beside the tested figures on the Simulator and Bracket. They are not part of the tested model, because there is no injury history to test them on, and return dates are estimates.</li>
          <li><b>Hand-set Elo.</b> The rating's K and home advantage were chosen, not fitted.</li>
          <li><b>Leaderboard players only.</b> Season scorer lists have cut-offs, so a player's goals across seasons are a minimum, not an exact total.</li>
          <li><b>Formats differ.</b> The old-format comparison sets six group games against eight league games and a different set of opponents; it describes what happened, not what caused it.</li>
          {SM
            ? <li><b>The player rating sees only what Sportmonks counts.</b> Passing, key passes, dribbles, duels and clearances are in, but there is no xG, no progressive carrying and no pressing data, and pass counts do not say how hard a pass was. Sportmonks and FBref differ slightly on minutes and on tackles and interceptions, as two data providers usually do.</li>
            : <li><b>The player rating sees only what FBref publishes.</b> There is no passing, progressive carrying, chance creation beyond assists, aerial duels, clearances, blocks or pressing data, so deep-lying midfielders and centre-backs are judged on a thin slice of their game, and there is no overall midfielder rating.</li>}
          {PR.roles && <li><b>Judgement in the design.</b> The roles, the jobs, which stats make each job and which jobs count double are choices, set out above and the same for every player; a different set would rank some players differently. Defensive counts say little about the best centre-backs, whose teams give them less to do even after the possession adjustment: there is no positioning or pressing data.</li>}
          {!PR.roles && <li><b>Tiny training set.</b> The weights rest on {PR.team_of_season.length} UEFA picks across two seasons ({GROUPS.map((g) => `${PR.weights[g].picks ?? 0} ${GROUP_PLURAL[g]}`).join(", ")}). They also reflect what UEFA's observers value, which is not the same as what wins matches. Several picks are in the rated group too, so their own high ratings are partly what the weights were fitted to.</li>}
          <li><b>Club-level opponent strength.</b> A player who missed the hardest games is credited with his club's full schedule; keeper goals against and clean sheets depend heavily on the defence in front of him.</li>
          <li><b>Highlight links are searches.</b> Each match links to a video search, not to a specific clip.</li>
        </ul>
        </div>
      </Sec>
    </section>
  );
}
