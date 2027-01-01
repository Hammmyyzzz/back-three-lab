import type { AppData, PosGroup } from "../types";
import { fmtDate, num, safeUrl } from "../data";
import { Scroll } from "./Scroll";
import { GROUP_PLURAL, cap, groupList, population } from "./ratingUtil";
import { href } from "../paths";

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** Methods: the role rating (Sportmonks line-up roles, jobs weighted by role, possession and opponent adjusted). */
export function RoleRatingText({ data }: { data: AppData }) {
  const PR = data.player_ratings;
  const G = groupList(PR);
  const lower = (k: string) => PR.stats[k]?.label.toLowerCase() ?? k;
  const poss = (PR.possession_adjusted ?? []).filter((k) => PR.stats[k]);
  const posDef = poss.filter((k) => ["tackles_won", "interceptions", "recoveries", "clearances", "blocks", "dribbled_past"].includes(k));
  const posVol = poss.filter((k) => !posDef.includes(k));
  const main = (g: PosGroup) => {
    const w = PR.weights[g]?.components ?? {};
    const lo = Math.min(...Object.values(w));
    const fx = PR.weights[g]?.flex;
    const jobName = (s: string) => PR.scores?.[g]?.[s]?.label.toLowerCase() ?? s;
    // A flexible pair: whichever of the two is the player's stronger counts double.
    if (fx) return [`the stronger of ${jobName(fx[0])} and ${jobName(fx[1])}`, ...Object.keys(w).filter((s) => w[s] > lo + 1e-9 && !fx.includes(s)).map(jobName)];
    return Object.keys(w).filter((s) => w[s] > lo + 1e-9).map(jobName);
  };
  const big = PR.big_weight ?? 1.5, halfway = PR.halfway_minutes ?? 900, LP = PR.league_prior;
  const tsLinks = [...new Map(PR.team_of_season.map((t) => [t.season, t.source_url])).entries()];
  const V = PR.validation;
  return (
    <>
      <h3 id="rating">Player rating</h3>
      <p>
        The <a href={href("ratings")}>By position</a>, <a href={href("compare")}>Compare</a> and player pages rate every player with
        {" "}{PR.min_minutes}+ minutes in the new format, from <a href="https://www.sportmonks.com">Sportmonks</a>' statistics for
        each player in each match. Three things make the comparison fair: players are compared only with others in the same
        role, each role is rated on its own jobs, and the numbers are adjusted for possession and for how strong the opponents
        were. Every player in a role is rated the same way.
        {PR.samples && <>{" "}Sportmonks allows us to publish only numbers we work out from its statistics (per-90s,
        percentiles, ratings and roles), not its counts, so the minutes and match counts shown beside them are
        {" "}<a href="https://fbref.com">FBref</a>'s (through {Object.entries(PR.samples.through).map(([s, d]) => `${fmtDate(d!)} for ${s}`).join(", ")}).
        Sportmonks' own minutes decide who is rated and are what each per-90 is worked out from, so the two can differ a
        little, most in 2026/27.{PR.samples.no_fbref.length > 0 && ` FBref has no row for ${list(PR.samples.no_fbref)}, shown without minutes.`}</>}
      </p>
      <p>
        <b>Roles, from the line-up.</b> Sportmonks' four positions put holding midfielders with wingers and centre-backs with
        full-backs, so the role comes from where the manager put the player in each match he started (Sportmonks' line-up
        drawing). The outside two of a back four or five are full-backs or wing-backs and the rest centre-backs. In midfield,
        with three at the back, the outside two of a midfield line of four or five are wing-backs. The outside two of any other
        line of four or more are wide players, rated with the forwards. In the line just behind the attack, a line of three is
        two wingers and a number 10, and a line of one or two are number 10s (attacking midfielders). In the front line, the
        outside two of a line of three or more are wingers and the rest strikers; a front line of one or two is strikers. Wide
        midfielders are wingers too. Everyone else in midfield is a central or defensive midfielder. A player's role is the one he started the
        most minutes in. A second role with a quarter of those minutes is shown too, rated against that role's players.
        Substitute appearances count towards his stats but not his role. Rated now: {list(G.map((g) => `${population(PR, g).length} ${GROUP_PLURAL[g]}`))}.
      </p>
      <p>
        <b>Each role is rated on its jobs.</b> A job is a few stats (the table below). Its score is the average of those
        stats' percentiles among the role, every stat counting the same.
        {Object.entries(PR.stats).some(([, v]) => v.recorded_from) && <>{" "}{cap(list(Object.entries(PR.stats).filter(([, v]) => v.recorded_from).map(([k]) => lower(k))))}{" "}
        are recorded only from {Object.values(PR.stats).find((v) => v.recorded_from)!.recorded_from} on, so they are per 90 of the minutes in
        matches that record them (450 or more), and a job leaves out a stat a player has no figure for.</>}
        {" "}The rating is the weighted average of the role's jobs, the main
        jobs counting double: {list(G.filter((g) => main(g).length).map((g) => `${list(main(g))} for ${GROUP_PLURAL[g]}`))}.
        {G.filter((g) => !main(g).length).map((g) => ` Every job counts the same for ${GROUP_PLURAL[g]}.`)}
        {G.filter((g) => PR.weights[g]?.alt).map((g) => {
          const alt = PR.weights[g]!.alt!, jobName = (s: string) => PR.scores?.[g]?.[s]?.label.toLowerCase() ?? s;
          const top = Object.entries(alt).sort((a, b) => b[1] - a[1])[0], off = Object.keys(alt).filter((s) => !alt[s]);
          return <span key={g}>{" "}{cap(GROUP_PLURAL[g])} can be good in two ways, so each is rated on the better of two sets of
            {" "}weights: the one above, and a {PR.weights[g]!.alt_label ?? "second"}'s ({jobName(top[0])} {Math.round(top[1] * 100)}% of
            {" "}the rating{off.length ? `, ${list(off.map(jobName))} left out` : ""}). A pure goalscorer is not marked down for
            {" "}build-up play a complete forward is asked to do, and a complete forward still gets credit for it.</span>;
        })}
        {" "}The rating and each job are then shown out of 100 against the role: a rating of 80 means better than 80% of them.
      </p>
      <p>
        <b>Quality as well as volume.</b> Counting tackles or duels rewards the busiest defenders, not the best ones. So
        {" "}{list(["duel_pct", "aerial_pct"].filter((k) => PR.stats[k]).map(lower))} (won over won plus lost) and how often a
        player is dribbled past are rated alongside the counts.
        {PR.stats.loss_per_touch && <>{" "}Rates stand in for figures Sportmonks does not record: the share of passes played
        {" "}backwards (lower is better) and long-ball accuracy (not the number of long balls) for centre-backs, as a sign of progressive passing and range;
        {" "}long-ball accuracy for goalkeepers; possession lost per 100 touches in carrying for full-backs, central
        {" "}midfielders, strikers and wingers; and dribble success for attacking midfielders.
        {PR.scores?.CB?.security && <>{" "}Centre-backs also have a ball-security job (possession lost per 100 touches, and
        {" "}how often he is dispossessed): the nearest Sportmonks comes to press resistance, since it records no pressures.</>}
        {PR.scores?.ST?.link && <>{" "}Strikers have a link-play job (pass accuracy and passes into the final third), the
        {" "}attacking midfielders' one: how well he holds the ball up and moves it on.</>}
        {" "}Each was kept only where it made the rating more consistent between two random halves of a player's matches;
        {" "}finishing rates (shots on target, goals per shot) made it less consistent, and the share of dribblers stopped
        {" "}(tackles over tackles plus times dribbled past) gave no reliable gain, so both are shown but not rated.</>}
      </p>
      <p>
        <b>Possession.</b> Each club's share of the passes in a match stands in for possession, kept within 25–75%: Sportmonks
        gives no possession figure here. {cap(list(posDef.map(lower)))} are scaled by half over the opponent's share, so a
        defender at a side that keeps the ball is not marked down for having less to do. {cap(list(posVol.map(lower)))} are
        scaled by half over his own club's share, so a midfielder at a side that keeps the ball is not rated up for having more
        of it. Both are scaled to an even 50–50 match. Rates (pass accuracy, duels won %) are left as they are.
      </p>
      <p>
        <b>Opponent strength.</b> Each player is credited with his club's average pre-match opponent Elo that season.
        {" "}Every count is scaled by the goals model's own Elo effect ({Math.exp(PR.opponent.elo_coef).toFixed(3)} times per
        100 points), so the same output against stronger opponents counts for more; counts where lower is better (goals
        conceded, fouls) are scaled the other way. Rates such as pass accuracy are left as they are. The average opponent was
        rated {num(PR.opponent.mean_opp_elo)}.
      </p>
      <p>
        <b>Big games count more.</b> Every match against one of that season's top {PR.big_games?.top_n ?? 8} clubs by Elo at the end of
        the season counts {big} times, in any phase, so a player's figures lean towards the games that decide the competition.
      </p>
      <p>
        <b>Team defence.</b> Centre-backs and full-backs are also rated on what their club concedes while they are on the
        pitch: goals and shots on target against per 90 of his minutes, adjusted for the opponent like every other count. It
        counts double for centre-backs, whose work event data sees least; for full-backs it is one job of five.
      </p>
      <p>
        <b>Pulled towards the average.</b> A few good matches can put a player at the top of a short list, so each figure is
        pulled towards the role's average, trusted halfway at {num(halfway)} weighted minutes and more the longer he plays.
        {LP?.used && <>{" "}A player who also plays in the {LP.leagues.slice(0, -1).join(", ")} or {LP.leagues.at(-1)} is pulled towards his
        {" "}own league figures instead, rated the same way within his league and role and put on the Champions League scale
        {" "}(a player at his league's average for the role counts as the Champions League average).
        {LP.strength
          ? <>{" "}Stronger leagues count for more: each league's figures are scaled by its strength in the{" "}
            <a href={safeUrl(LP.strength.source.url)}>Opta Power Rankings</a> ({fmtDate(LP.strength.source.updated)}), the same way
            {" "}figures are scaled for the strength of the opposition
            {" "}({Object.entries(LP.strength.leagues).map(([l, s]) => `${l} ×${s.factor.toFixed(3)}`).join(", ")}). This too
            {" "}predicted unseen matches a little better ({LP.strength.test.before.toFixed(3)} to {LP.strength.test.after.toFixed(3)}, better
            {" "}in {LP.strength.test.splits_better} of {LP.strength.test.splits} splits).</>
          : <>{" "}The five leagues count as equally strong.</>}
        {" "}Players from other leagues keep the role's average. We kept this because it predicts Champions
        {" "}League matches the rating has not seen better: splitting each player's matches at random into halves, the rating from one
        {" "}half agreed with the other half at {LP.test.after.toFixed(2)} instead of {LP.test.before.toFixed(2)} (rank correlation), better
        {" "}in {LP.test.splits_better} of {LP.test.splits} splits.</>}
        {PR.sample_full_minutes ? <>{" "}The all-seasons rating also weighs how much Champions League football is behind it: before
        {" "}the score becomes a rating it is pulled towards the role's average score by the player's minutes. Players with
        {" "}{num(PR.sample_full_minutes)}+ minutes keep their whole score; below that a player keeps minutes ÷ {num(PR.sample_full_minutes)} of the
        {" "}gap, so {num(1200)} minutes keep {Math.round(120000 / PR.sample_full_minutes)}% and {num(900)} keep {Math.round(90000 / PR.sample_full_minutes)}%.
        {" "}A strong short run still rates well, but regulars with the same level rate higher. The job scores are not discounted.</> : null}
        {" "}Players with {PR.provisional?.min_minutes ?? 450} to {PR.min_minutes - 1} minutes get a provisional rating on their own page,
        measured against the rated players without joining them, so no other rating moves.
        {PR.season && <>{" "}The This season view rates {PR.season.season} on its own: {PR.season.min_minutes}+ minutes, pulled halfway at
        {" "}{PR.season.halfway_minutes}.</>}
      </p>
      <p>
        <b>Not fitted to UEFA's picks.</b> Earlier versions learned their weights from UEFA's Team of the Season
        {" "}({tsLinks.map(([season, url], i) => <span key={season}>{i > 0 && ", "}<a href={safeUrl(url)} target="_blank" rel="noopener noreferrer">{season}</a></span>)};
        {" "}names only). With two to eight picks per position the fitted weights were noisy, some counted a stat against a
        player, and they rewarded what UEFA's observers notice most (goals) rather than each role's work. Now nothing is fitted:
        the jobs and weights are set by role, and UEFA's picks are only a check. The check asks how well each season's role
        ratings, worked out the same way within that season, rank the picks above everyone else in their role with
        {" "}{PR.min_train_minutes}+ minutes. The score is the area under the ROC curve (AUC): 0.5 is guessing, 1.0 puts every pick
        above every other player.{V ? ` Among outfield players it is ${V.outfield.auc?.toFixed(2)} over ${V.outfield.picks} picks (by season below).` : ""}
      </p>
      <p>
        <b>Sportmonks figures.</b> Sportmonks leaves a count out when it is zero, so a blank counts as 0 in a match where that
        stat is recorded for any player, and stays missing in a match where it is recorded for nobody. A player's goals are the
        higher of his goal count and his goal events; checked against every result, two matches still do not add up. A keeper
        is a player with most of his minutes in goal; with one keeper in a match his goals against are what his club conceded,
        own goals included, and save % is saves over saves plus goals against less own goals.
      </p>
      <p>
        <b>Shown, not rated.</b> Compare also lists every other stat, with its percentile in the role, under &ldquo;Not in the
        rating&rdquo;. {PR.extra_stats && Object.keys(PR.extra_stats).length > 0 && <>{cap(list(Object.values(PR.extra_stats).map((e) => e.label.toLowerCase())))}{" "}
        {Object.keys(PR.extra_stats).length > 1 ? "are" : "is"} shown separately: Sportmonks lists a through ball only when one happens.</>} Errors leading to a shot are logged the same way, so they are left out. Sportmonks has no expected goals
        (xG) on this plan.
      </p>
      <p>
        <b>Big games.</b>{" "}
        {PR.big_games == null ? "The Compare page's big-game line needs Sportmonks match statistics, which have not been fetched, so it shows a dash."
          : <>Compare also splits each stat by opponent. &ldquo;Top {PR.big_games.top_n}&rdquo; means the {PR.big_games.top_n} highest clubs by
            Elo at the end of that season (Elo to date for 2026/27). Those figures are raw per-90s, compared with the role's rated
            players with {PR.big_games.min_minutes}+ such minutes, and are not part of the rating.</>}
      </p>
    </>
  );
}

export function RoleRatingTables({ data }: { data: AppData }) {
  const PR = data.player_ratings;
  const G = groupList(PR);
  const tag = (k: string) => {
    const s = PR.stats[k];
    const t = [s.lower_is_better ? "lower is better" : "", s.possession_adjusted ? "possession-adjusted" : "", s.opponent_adjusted ? "opponent-adjusted" : ""].filter(Boolean);
    return `${s.label}${t.length ? ` (${t.join(", ")})` : ""}`;
  };
  const V = PR.validation;
  return (
    <>
      <Scroll>
        <table>
          <thead><tr><th scope="col">Role</th><th scope="col">Job</th><th scope="col" className="n">Share of the rating</th><th scope="col">Stats, equal within the job</th></tr></thead>
          <tbody>
            {G.flatMap((g) => Object.entries(PR.scores?.[g] ?? {}).map(([s, d], i) => (
              <tr key={g + s}>
                <td className="team">{i === 0 ? `${cap(GROUP_PLURAL[g])} (${population(PR, g).length} rated)` : ""}</td>
                <td>{d.label}</td>
                <td className="n">{Math.round(100 * (PR.weights[g]?.components?.[s] ?? 0))}%</td>
                <td>{d.stats.map(tag).join("; ")}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </Scroll>
      <p className="caption">Each job is the average of its stats' percentiles among the role; the rating is the jobs weighted as shown.</p>
      {V && <>
        <Scroll>
          <table>
            <thead><tr><th scope="col">Check against UEFA's Team of the Season</th><th scope="col" className="n">AUC</th><th scope="col" className="n">UEFA picks</th><th scope="col" className="n">Players</th></tr></thead>
            <tbody>
              {Object.entries(V.seasons).map(([s, v]) => (
                <tr key={s}><td className="team">Outfield players, {s}</td><td className="n strong">{v.auc?.toFixed(2) ?? "–"}</td><td className="n">{v.picks}</td><td className="n">{v.players}</td></tr>
              ))}
              {G.filter((g) => V.roles[g]).map((g) => (
                <tr key={g}><td className="team">{cap(GROUP_PLURAL[g])}, both seasons</td><td className="n">{V.roles[g]!.auc?.toFixed(2) ?? "–"}</td><td className="n">{V.roles[g]!.picks}</td><td className="n">{V.roles[g]!.players}</td></tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        <p className="caption">
          Player-seasons with {PR.min_train_minutes}+ minutes in {PR.train_seasons.join(" and ")}, each rated within his role and season. With
          two to five picks per role, the role rows are a rough guide only. One choice was compared on this check: main jobs
          counting double scored a little higher than every job counting the same. Nothing else was chosen with it.
        </p>
      </>}
    </>
  );
}
