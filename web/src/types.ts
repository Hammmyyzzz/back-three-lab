// Types for data/app_data.json, produced by pipeline/analyze.py and simulate.py.
// Keep these in sync with the Python output: if a field changes there, change it here
// and the compiler will show every component that needs updating.

export type Season = "2024/25" | "2025/26" | "2026/27";
export type Stage =
  | "League phase" | "Knockout play-offs" | "Round of 16"
  | "Quarter-finals" | "Semi-finals" | "Final" | "Winners" | "In progress";

export interface Match {
  season: Season;
  date: string;            // YYYY-MM-DD
  stage: Exclude<Stage, "Winners" | "In progress">;
  round: string;           // "Matchday 3" in the league phase
  home: string;
  away: string;
  hg: number;
  ag: number;
  ht: string;              // half-time score, "" after extra time
  decided: string;         // "FT", "AET" or "PEN 4-3"
  p_home_win: number;      // logistic model on the Elo gap (Methods' calibration curve)
  /** The goals model's forecast before kick-off (predictor.py `prematch`): fitted only on earlier matches,
   *  or the prediction log's when the match was logged. null for the first matchday of 2024/25. */
  pre: { p_home: number; p_draw: number; p_away: number; source: "walk-forward" | "log" } | null;
  upset: boolean;          // the winner had under 20% (1 in 5) before kick-off (pipeline/upsets.py); never a draw
  highlights: string;
}

export interface TeamSeason {
  season: Season;
  team: string;
  country: string;
  played: number; won: number; drawn: number; lost: number;
  gf: number; ga: number; gd: number;
  gf_pg: number; ga_pg: number;
  clean_sheets: number; failed_to_score: number; comebacks: number;
  win_pct: number;
  league_pts: number; league_rank: number;
  league_gf: number; league_ga: number; league_gd: number;
  reached: Stage;
  elo_end: number;
  pts_expected: number; pts_vs_expected: number;
  sos: number; sos_rank: number;
  performance_index: number;
}

export type Position = "Forward" | "Midfielder" | "Defender" | "Goalkeeper";

export interface Player2425 {
  /** The player's id (player_source pid): his Sportmonks ID, or FBref's name split where two people share it. */
  id: string;
  player: string; club: string; position: Position;
  apps: number; minutes: number; goals: number; penalties: number; assists: number;   // minutes: UEFA's official
}
export interface Player2526 {
  id: string;
  player: string; club: string; position: Position;
  matches: number; minutes: number; goals: number | null; assists: number | null;   // minutes: UEFA's official
}
/** 2026/27 so far (UEFA's official figures, every match played). */
export interface Player2627 {
  id: string;
  player: string; club: string; position: Position;
  matches: number; minutes: number; goals: number | null; assists: number | null;   // minutes: UEFA's official
}
/** The three seasons summed: UEFA's official figures, every player with a goal or an assist. */
export interface PlayerAll {
  id: string;
  player: string; club: string; position: Position | null;
  seasons: number; matches: number; minutes: number; goals: number; assists: number;
  by_season: Partial<Record<Season, { g: number | null; a: number | null }>>;
}
/** How far each player source runs in the season in progress (completed seasons are complete
 *  in both). FBref's per-club figure is worked out from the club's total minutes. */
export interface Through { matchday: number; date: string }
export interface SourceCoverage {
  season: Season;
  scoring: { matchday: number; date: string | null };       // UEFA's official goals and assists: every match played
  stats_source: "FBref" | "Sportmonks" | "UEFA";          // where this season's per-player stats come from
  stats: Record<string, Through & { matches: number }>;   // by club, app names
}
/** Season stats in FBref's columns (data/players_advanced.csv); the season in progress from UEFA's feed
 *  (player_source.uefa_season_stats: no tackles won, interceptions, penalties, starts, own goals or keepers' shots and
 *  penalties faced). Position is FBref's code, e.g. "FW", "MFDF" (UEFA's broad one where FBref has none). */
export interface PlayerAdvanced {
  id: string;                     // player is the display label: the name, with the club where two players share it
  season: Season; team: string; player: string; position: string | null;
  minutes: number; goals: number | null; assists: number | null; penalties: number | null;
  yellow: number | null; red: number | null; shots: number | null; shots_on_target: number | null;
  tackles_won: number | null; interceptions: number | null; fouls: number | null;
  saves: number | null; clean_sheets: number | null; save_pct: number | null;
  // Added from the same cached FBref pages (misc, standard and keeper tables).
  games?: number | null; starts?: number | null; fouled?: number | null; crosses?: number | null;
  offsides?: number | null; own_goals?: number | null; goals_against?: number | null;
  shots_on_target_against?: number | null; pens_faced?: number | null; pens_saved?: number | null;
  source?: "FBref" | "Sportmonks" | "UEFA";                // where this row's figures come from
}

/** From pipeline/ratings.py: per-90 percentiles by FBref position and the statistical rating. */
/** Sportmonks: line-up roles (GK, CB centre-back, FB full-back or wing-back, CM central or defensive midfielder,
 *  AM attacking midfielder, FW forward or winger). FBref: its four positions (GK, DF, MF, FW). */
export type PosGroup = "GK" | "CB" | "FB" | "CM" | "AM" | "ST" | "W" | "DF" | "MF" | "FW";
export interface RatingStat {
  label: string; lower_is_better: boolean; opponent_adjusted: boolean;
  possession_adjusted?: boolean;          // rated on counts scaled to an even share of the ball
  ratio?: [string, string] | null;        // a rate: numerator and denominator counts
  /** Recorded only from this season on (chances created): per 90 of the minutes in matches that record it. */
  recorded_from?: Season | null;
}
export interface RatingFold { test_season: Season; test_picks: number; test_players: number; auc_trained: number; auc_equal: number; auc_nonneg?: number }
export interface RatingWeights {
  // components (Sportmonks roles): fixed weights, each job a share (main jobs double), equal within it.
  // Otherwise (FBref) the simplest of equal, non-negative, trained that tests best.
  method: "trained" | "nonneg" | "equal" | "components";
  used: Record<string, number>;
  components?: Record<string, number>;    // share of the rating per job (scores key)
  /** Two jobs that trade weights: the player's stronger of the pair counts double (attacking midfielders). */
  flex?: [string, string] | null;
  /** A second set of job shares (rating_spec.ALT_WEIGHTS): the player's score is the better of the two sums
   *  (strikers: a finisher's weights beside a complete forward's). alt_label names it. */
  alt?: Record<string, number> | null; alt_label?: string | null;
  trained?: Record<string, number>; nonneg?: Record<string, number>; equal?: Record<string, number>;
  sample?: number; picks?: number; folds?: RatingFold[];
}
/** How well each season's role ratings rank UEFA's Team of the Season (a check; nothing is fitted to it). */
export interface RatingCheck { auc: number | null; picks: number; players: number }
export interface RatingValidation {
  seasons: Record<Season, RatingCheck>;                 // outfield roles, percentile within role and season
  roles: Partial<Record<PosGroup, RatingCheck>>;
  outfield: RatingCheck;
}
/** rating is null where the position has no overall rating (no_overall); scores holds that position's
 *  separate scores (midfielders: "attack", "defence"), 0 to 100 among the position. */
export interface RatedGroup {
  pct: Record<string, number | null>; rating: number | null; scores?: Record<string, number | null>;
  /** Each stat's place among the role's rated players (1 = best; raw per 90), shown as "4 of 77" with pop_size. */
  rank?: Record<string, number | null>;
}
export interface RatedPlayer {
  id: string; player: string;  // player: the display label, unique (club added where two players share a name)
  clubs: string[]; seasons: Season[];
  /** FBref's minutes (samples.minutes), not the rated source's: null when FBref has no row for him. */
  minutes: number | null;
  main: PosGroup; alt: PosGroup | null; opp_elo: number;
  /** The role he rates best in (of main and alt): shown first. Each role's group is still "main role by minutes". */
  headline?: PosGroup;
  /** The minutes behind his role: his share (whole per cent) of the minutes he started in each role, most first. A
   *  share, not minutes: those would be Sportmonks figures, and its terms allow derived numbers only. */
  role_share?: Partial<Record<PosGroup, number>> | null;
  /** Pulled towards his own top-5 league figures instead of the role's average (league_prior on PlayerRatings). */
  league_prior?: boolean;
  /** Role fit: his rating, out of 100, in each other outfield role, from his own matches measured against that role's
   *  rated players (as a second role is). He has not played there. Absent for goalkeepers and in older data. */
  fit?: Partial<Record<PosGroup, number>> | null;
  per90: Record<string, number | null>;               // raw per-90 (save_pct is a percentage)
  groups: Partial<Record<PosGroup, RatedGroup>>;      // main group, plus the second role if any
  // Against each season's top-8 Elo clubs, from FBref match reports; null when those were not fetched.
  // pct only for groups where he has big_games.min_minutes+ such minutes.
  big: BigGames | null;
  ci: PlayerCI | null;                                // 90% ranges; null without match reports
  // Stats recorded in fewer matches (extra_stats), from those seasons only; a key is missing under min_minutes.
  extra?: Record<string, ExtraStat> | null;
}
export interface ExtraStat {
  per90: number | null; minutes: number | null; matches: number | null; ci: Range;   // minutes, matches: FBref's
  pct: Partial<Record<PosGroup, number | null>>;     // among the position's rated players with min_minutes+
}
export interface ExtraStatInfo {
  label: string; seasons: Season[]; min_minutes: number;
  mode: "recorded" | "events";   // recorded: seasons with it in 85%+ of matches; events: listed only when made
  matches: Partial<Record<Season, [number, number]>>;   // [matches with it, matches]
}
export interface FeatureSelection {
  core: string[]; candidates: string[]; kept: string[];
  steps: { added: string | null; auc: number }[];       // mean out-of-sample AUC after each stat kept
}
/** A 90% range [low, high] from the match bootstrap; null where there is no figure to resample. */
export type Range = [number, number] | null;
export interface StatRanges {
  matches: number | null;                                 // matches played (FBref's count; null without an FBref row)
  per90: Record<string, Range>;                           // per-90 (save_pct: %) ranges
  pct: Partial<Record<PosGroup, Record<string, Range>>>;  // the same bounds as percentiles in each group
}
export interface PlayerCI extends StatRanges {
  rating: Partial<Record<PosGroup, Range>>;
  scores?: Partial<Record<PosGroup, Record<string, Range>>>;
}
export interface BigGames {
  minutes: number | null; matches: number | null;          // FBref's (null without an FBref row)
  per90: Record<string, number | null>; pct: Partial<Record<PosGroup, Record<string, number | null>>>;
  ci: StatRanges | null;                                  // only matches against top-8 clubs; null if none
}
export interface Bootstrap { resamples: number; seed: number; interval: number; unit: "match"; percentiles: [number, number] }
export interface TeamRange { matches: number; gf: { value: number; range: [number, number] }; ga: { value: number; range: [number, number] } }
export interface TeamRanges extends Omit<Bootstrap, "percentiles"> { seasons: Season[]; teams: Record<string, TeamRange> }
export interface BigGamesInfo {
  top_n: number; min_minutes: number;
  clubs: Record<Season, string[]>;              // each season's top clubs by end-of-season Elo (to date for 2026/27)
  peers: Record<PosGroup, number>;              // rated players per group with min_minutes+ big-game minutes
  matches: number; through: Record<Season, string>;
  fetched: Partial<Record<Season, string>>;    // date each season's match reports were last downloaded
  coverage: Record<Season, { reports: number; played: number }>;  // reports fetched vs matches played
}
export interface TeamOfSeasonPick { season: Season; uefa_name: string; fbref_name: string; club: string; uefa_position: string; source_url: string }
export interface PlayerRatings {
  /** Where the player stats come from (Sportmonks, published with its written consent; credited on every page using it). */
  source: "FBref" | "Sportmonks";
  /** Sportmonks' terms allow derived numbers only: minutes and match counts are FBref's, through these dates.
   *  no_fbref: rated players FBref has no row for (shown without minutes). Null when rated from FBref. */
  samples?: { minutes: "FBref"; through: Partial<Record<Season, string>>; no_fbref: string[] } | null;
  /** Set only by the local preview (web/preview/, gitignored, development only): never in the deployed data. */
  preview?: boolean;
  /** The last complete round of the season in progress in the ratings ("Matchday 6"). It stops moving when Sportmonks
   *  access ends (the ratings are kept as they are), and every ratings page says "Player ratings through <label>". */
  through?: { season: Season; phase: string; round: string; label: string } | null;
  min_minutes: number; min_train_minutes: number; train_seasons: Season[];
  stats: Record<string, RatingStat>;
  features: Record<PosGroup, string[]>;
  weights: Record<PosGroup, RatingWeights>;
  /** Positions with no overall rating, and why: "MF" -> "no passing data in our sources". */
  no_overall: Partial<Record<PosGroup, string>>;
  /** Each such position's separate scores, with the stats they use (equal weights, opponent-adjusted). */
  scores: Partial<Record<PosGroup, Record<string, { label: string; stats: string[] }>>>;
  opponent: { elo_coef: number; mean_opp_elo: number };
  team_of_season: TeamOfSeasonPick[];
  big_games: BigGamesInfo | null;
  bootstrap: Bootstrap | null;
  /** Stats the source has but the rating leaves out, with [matches recorded, matches] per season. */
  not_rated: Record<string, { label: string; recorded: Partial<Record<Season, [number, number]>> }>;
  extra_stats?: Record<string, ExtraStatInfo>;
  /** Which candidate stats each position's rating kept (forward selection on out-of-sample AUC). */
  selection?: Partial<Record<PosGroup, FeatureSelection>>;
  /** Line-up roles, in order, with their names (Sportmonks); null on FBref (its positions). */
  roles?: Partial<Record<PosGroup, string>> | null;
  possession_adjusted?: string[];
  validation?: RatingValidation | null;
  players: RatedPlayer[];
  /** Top-8 matches count big_weight times in the ratings; rated figures are pulled towards the role's average,
   *  trusted halfway at halfway_minutes (weighted). pop_size: rated players per role (main role). */
  big_weight?: number; halfway_minutes?: number;
  /** All-seasons sample-size discount: a role score keeps minutes / sample_full_minutes (at most all) of its distance
   *  from the role's mean score before it becomes a rating; 0 or absent: none. */
  sample_full_minutes?: number;
  /** Players with top-5 league matches are pulled towards their own league figures, on the CL scale, instead of the
   *  role's average (league figures trusted halfway at halfway_minutes); `test`: the held-out check it was kept on. */
  league_prior?: { used: boolean; halfway_minutes: number; leagues: string[]; credit: string;
                   test: { method: string; before: number; after: number; splits_better: number; splits: number };
                   /** Each league's counts scaled by its strength: Opta's league rating and the factor it gives. */
                   strength?: { source: { name: string; url: string; updated: string };
                                leagues: Record<string, { opta: number; factor: number }>;
                                test: { method: string; before: number; after: number; splits_better: number; splits: number } } };
  pop_size?: Partial<Record<PosGroup, number>>;
  /** 450-899 minutes: a provisional rating in his main role, measured against the rated players (player pages only). */
  provisional?: { min_minutes: number; players: ProvisionalPlayer[] };
  /** The season in progress on its own (min_minutes+, pulled halfway at halfway_minutes). Minutes: FBref's, this season. */
  season?: { season: Season; min_minutes: number; halfway_minutes: number; pop_size: Partial<Record<PosGroup, number>>;
             players: SeasonPlayer[] };
}
export interface ProvisionalPlayer {
  id: string; player: string; clubs: string[]; minutes: number | null; main: PosGroup;
  role_share?: Partial<Record<PosGroup, number>> | null;
  rating: number | null; range: Range;
  /** Pulled towards his own top-5 league figures instead of the role's average (league_prior on PlayerRatings). */
  league_prior?: boolean;
  per90: Record<string, number | null>; groups: Partial<Record<PosGroup, RatedGroup>>; ci: PlayerCI;
}
export interface SeasonPlayer {
  id: string; player: string; clubs: string[]; minutes: number | null; main: PosGroup; alt: PosGroup | null; headline: PosGroup;
  role_share?: Partial<Record<PosGroup, number>> | null;
  /** Pulled towards his own top-5 league figures instead of the role's average (league_prior on PlayerRatings). */
  league_prior?: boolean;
  per90: Record<string, number | null>; groups: Partial<Record<PosGroup, RatedGroup>>; ci: PlayerCI;
}

export interface SimTeam {
  team: string; rating: number;
  p_top8: number; p_playoff: number; p_out: number; p_first: number;
  mean_pts: number; rank_median: number;
  // Completed seasons ("luck" and "preseason" modes): the real finish to compare with.
  actual_rank: number; actual_pts: number; p_as_good: number;
  // Live 2026/27 mode: the table now.
  played?: number; pts_now?: number; gd_now?: number; rank_now?: number;
  pts_p10?: number; pts_p90?: number;
}
export interface Simulation {
  season: Season; mode: "luck" | "preseason" | "live"; sims: number; teams: SimTeam[];
  after?: string; remaining?: number;   // live mode: date of the last result, fixtures left
}

/** Goals model from pipeline/predictor.py (walk-forward tested). */
export interface PredictorTeam { att: number; def: number; elo: number; country: number }
/** Scores from the walk-forward test in predictor.py. Lower is better except accuracy. */
export interface TestScores {
  goals_logloss: number; rps: number; logloss_1x2: number; exact_score_logloss: number;
  accuracy_1x2: number; goals_mae: number;
}
export interface PredictorReport {
  candidates: { model: string; features: string[]; alpha: number | null; half_life_days: number | null; tune: TestScores }[];
  tune_with_dc: TestScores;
  holdout: { chosen: TestScores; elo_only: TestScores; baseline: TestScores };
  tune_matches: number; holdout_matches: number;
}
/** One row of data/predictions_log.csv, logged before kickoff, with its result once played. */
export interface LoggedPrediction {
  logged_at: string;            // UTC, when the scheduled workflow logged it
  model: string; model_version: string;  // model name; short git commit of the code that made it
  data_version: string;         // date of the latest result the model had seen
  season: Season; round: string; date: string; home: string; away: string;
  xg_home: number; xg_away: number; p_home: number; p_draw: number; p_away: number;
  base_xg_home: number; base_xg_away: number; base_p_home: number; base_p_draw: number; base_p_away: number;  // Elo gap only
  home_goals: number | null; away_goals: number | null; outcome: "H" | "D" | "A" | null;
  rps: number | null; base_rps: number | null; correct: boolean | null; base_correct: boolean | null;
}
export interface RunningScore { date: string; round: string; matches: number; n: number; accuracy: number; base_accuracy: number; rps: number; base_rps: number }
/** Three predictions per match (home, draw, away), binned by predicted probability. */
export interface CalibrationBin { lo: number; hi: number; n: number; mean_p: number | null; freq: number | null }
export interface TrackRecord {
  log_start: string; first_round: string; first_logged_at: string | null;
  logged: number; scored: number; model: string; baseline: string;
  summary: RunningScore | null; running: RunningScore[];
  calibration: { model: CalibrationBin[]; baseline: CalibrationBin[] };
  rows: LoggedPrediction[];
}

export interface Predictor {
  model: string; features: string[]; rho: number; intercept: number;
  alpha: number; half_life_days: number | null;
  coef: { home: number; elo?: number; country?: number };
  teams: Record<string, PredictorTeam>;
  report: PredictorReport;
  /** Every new-format meeting of two clubs, keyed by the two names sorted and joined with "|". */
  h2h: Record<string, H2HMatch[]>;
}
export interface H2HMatch { date: string; season: Season; home: string; away: string; hg: number; ag: number }

/** From pipeline/availability.py: hand-entered absences for each club's next match.
 *  An adjustment on top of the goals model, not part of the walk-forward test. */
export interface AvailabilityPlayer {
  player: string; status: "injured" | "suspended" | "doubtful";
  counted: boolean;          // false for doubtful players and players not in the player data: shown, not in the factors
  in_player_data: boolean;   // false: listed for the record, no stats, never counted
  position: string | null; defender: boolean;
  goals: number; assists: number; minutes: number;
  attack_share: number;      // share of the club's 2026/27 goals + assists
  defence_share: number;     // share of the club's defender + goalkeeper minutes (0 if not a defender)
  injury: string;            // the injury, or the reason for a suspension
  injury_date: string;       // YYYY-MM-DD or "unknown"
  from_matchday: number;     // the first league-phase matchday the row covers
  out_until: string | null;  // expected return (YYYY-MM-DD) or "unknown" (doubtful only): the row covers every match to then; null = one matchday
  source_url: string; source_url_2: string | null; date_checked: string;
}
export interface AvailabilityTeam {
  matchday: number; date: string; opponent: string;
  attack_factor: number;     // multiplies the club's expected goals
  defence_factor: number;    // multiplies the opponent's expected goals
  team_goals_assists: number; team_defender_minutes: number;
  players: AvailabilityPlayer[];
}
export interface Availability {
  /** false until every club's injury research has at least "limited" coverage; then `teams` is empty. */
  published: boolean; hidden_note: string | null;
  label: string; method: string; stats_source: string;
  replacement: number;       // share of a missing player's output his replacement is assumed to make up (0.5)
  cap: number;               // the most a club's expected goals can fall, or its opponent's rise (0.2)
  teams: Record<string, AvailabilityTeam>;
}

/** From simulate.py: the 2026/27 live simulation and the knockouts run again with every listed absence applied
 *  to the matches inside it (the Predictor's factors). An adjustment, not part of the tested model; the runs are
 *  coupled to the tested ones, so the differences come from the absences, not from fresh random noise. */
export interface WithAbsences {
  label: string; method: string; stats_source: string; replacement: number; cap: number;
  players: (AvailabilityPlayer & { team: string })[];
  /** Each knockout round's leg dates as the adjustment uses them: the last day of each leg's window. */
  ko_dates: Record<KnockoutRound, string[]>;
  matches_adjusted: number;  // remaining league-phase matches with a factor other than 1
  live: Record<string, { p_top8: number; p_playoff: number; p_out: number; p_first: number; mean_pts: number }>;
  bracket: Record<string, Omit<BracketTeam, "team">>;
}

export interface PoissonModel {
  intercept: number; coef_diff_per_100: number; coef_home: number;
  test_accuracy_3way: number; baseline_3way: number;
}

/** Old 32-team format (2021/22-2023/24) against the new one, from analyze.py. */
export interface FormatClub {
  team: string; country: string;
  old_matches: number; new_matches: number; old_seasons: number; new_seasons: number;
  old_ppg: number; new_ppg: number; ppg_change: number;
  old_gd_pg: number; new_gd_pg: number;
  old_depth: number | null; new_depth: number | null;   // average round reached, 1 = out before the last 16 ... 6 = winners
  matches_per_season_old: number; matches_per_season_new: number;
}
export interface FormatCountry {
  country: string; old_ppg: number; new_ppg: number; change: number;
  old_clubs_per_season: number; new_clubs_per_season: number;
}
export interface FormatPhase { matches: number; goals_pg: number; draw_pct: number; home_win_pct: number; big_wins_pct: number }
export interface FormatEffect {
  clubs: FormatClub[]; countries: FormatCountry[];
  old_era: FormatPhase; new_era: FormatPhase;        // all matches in each era
  old_group: FormatPhase; new_league: FormatPhase;   // group stage vs league phase only
}

/** Forecast for a remaining 2026/27 fixture (simulate.py, tested goals model). */
export interface Upcoming {
  date: string; round: string; home: string; away: string;
  xg_home: number; xg_away: number;
  p_home: number; p_draw: number; p_away: number;
  likely: string;          // most likely score, "2-1"
}

/** One club's totals across every new-format season (analyze.py). */
export interface ClubTotal {
  team: string; country: string; seasons: number;
  played: number; won: number; drawn: number; lost: number;
  gf: number; ga: number; gd: number; gf_pg: number; ga_pg: number; ppg: number; win_pct: number;
  clean_sheets: number; comebacks: number; league_pts: number;
  best: Stage; titles: number; elo_now: number;
}
export interface SeasonSummary {
  matches: number; goals: number; goals_per_match: number; home_win_pct: number; draw_pct: number;
  champion: string | null; final: string | null; last_date: string; biggest_win: string;
}

/** A club and how often it fills a bracket slot (share of the 10,000 runs), most likely first. */
export type SlotCandidate = [string, number];

export type KnockoutRound = "Playoffs" | "Round of 16" | "Quarterfinals" | "Semifinals" | "Final";

/** One real knockout leg (data/knockout_2026-27.csv); goals include extra time, `decided` FT, AET or "PEN h-a". */
export interface KnockoutLeg {
  round: KnockoutRound; leg: number; date: string; home: string; away: string;
  home_goals: number | null; away_goals: number | null; decided: string; status: "played" | "scheduled";
}

/** Each club's chance of getting to each stage (pipeline/bracket.py). */
export interface BracketTeam {
  team: string;
  ko: number;      // league positions 1-24
  top8: number;    // straight to the round of 16 (the Simulator's figure)
  r16: number; qf: number; sf: number; final: number; win: number;
}

export interface Bracket {
  season: Season; sims: number; after: string; league_complete: boolean;
  final_venue: { stadium: string; home_club: string | null };
  et_share: number; penalties: number;
  teams: BracketTeam[];
  /** Slot occupants in the most likely bracket (the most likely final table, or the real one; draws left to chance). Keys: po{h}{k}s / po{h}{k}u (play-off seeded / unseeded club), po{h}{k}w (its winner),
   *  r16{h}{k}t (top-8 club), r16{h}{k}w, qf{h}{j}w, sf{h}w, champion. h: 0 = the half holding league position 1;
   *  k: path 1-4 (1/2, 3/4, 5/6, 7/8 with their play-off ties); j: 0 = paths 1 v 4, 1 = paths 2 v 3. */
  slots: Record<string, SlotCandidate[]>;
  /** Likely opponents by round (po, r16, qf, sf, final), given the club gets there. */
  opponents: Record<string, Partial<Record<"po" | "r16" | "qf" | "sf" | "final", SlotCandidate[]>>>;
  /** League positions 1-24 for "Make your own bracket": the real table once the league phase ends, else the most likely. */
  table: string[];
  /** Draw outcomes still possible as 11-bit numbers (bracket.ts decodeDraw); null = every outcome. */
  draws: number[] | null;
  legs: KnockoutLeg[];
  /** Model chances: two_legs[x][y] = x goes through with y at home in the second leg; final[x][y] = x wins the final. */
  ties: { clubs: string[]; two_legs: (number | null)[][]; final: (number | null)[][] };
}

/** From pipeline/team_style.py: how each club plays, from the Sportmonks per-match stats summed over its players.
 *  Rates and per-match averages only (derived numbers), each with the club's place out of 100 among the season's clubs
 *  (100: the most of it; for press, the fewest passes allowed, so the most pressing). */
export interface TeamStyleStat { label: string; unit: string; lower_is_more: boolean; note: string }
export interface TeamStyle {
  source: "Sportmonks"; credit: string;
  through: { season: Season; phase: string; round: string; label: string } | null;
  stats: Record<string, TeamStyleStat>;
  seasons: Partial<Record<Season, Record<string, { matches: number; stats: Record<string, { v: number | null; pct: number | null }> }>>>;
}

export interface AppData {
  generated: string;             // YYYY-MM-DD the pipeline last ran
  /** Club style profiles (team_style.py); absent in data built before it existed. */
  team_style?: TeamStyle;
  player_ratings: PlayerRatings;
  track_record: TrackRecord;
  team_ranges: TeamRanges;
  seasons: Record<Season, SeasonSummary>;
  all_teams: ClubTotal[];
  /** Elo after each of a club's matches: [index into matches, rating]. */
  elo_history: Record<string, [number, number][]>;
  match_dates: string[];
  season_starts: Record<Season, number>;
  teams: TeamSeason[];
  matches: Match[];
  players: {
    "2024/25": Player2425[]; "2025/26": Player2526[]; "2026/27": Player2627[];
    all: PlayerAll[]; advanced?: PlayerAdvanced[];
    coverage: SourceCoverage;
  };
  format_effect: FormatEffect;
  upcoming: Upcoming[];
  current_elo: Record<string, number>;
  predictor: Predictor;
  availability: Availability;
  /** Only when every club has at least "limited" injury-research coverage (availability.published). */
  with_absences?: WithAbsences;
  /** In its place until then: the note shown on the Simulator, Bracket and Predictor, and the clubs still to research. */
  absences_hidden?: { note: string; poor_clubs: string[] };
  simulation: Record<string, Simulation>;
  bracket: Bracket;
  models: { poisson: PoissonModel; logistic: { test_accuracy: number; baseline_accuracy: number }; elo: { k: number; home_advantage: number } };
}

/** Top-5 league ratings (web/public/leagues/, from pipeline/league_ratings.py): the CL method within each league and
 *  role. Derived numbers, plus each player's minutes and matches in the scope (Sportmonks' league terms allow them as
 *  the sample size behind a rating). index.json lists the leagues; <league>.json is loaded when it is opened. */
export interface LeagueIndex {
  source: string; credit: string;
  method: { roles: Partial<Record<PosGroup, string>>;
            jobs: Partial<Record<PosGroup, Record<string, { label: string; stats: string[]; weight: number }>>>;
            big_weight: number; top_n: number; flex?: Partial<Record<PosGroup, [string, string]>>;
            alt?: Partial<Record<PosGroup, Record<string, number>>>; alt_label?: Partial<Record<PosGroup, string>>;
            scopes: Record<"all" | "season", { season: string | null; min_minutes: number; halfway_minutes: number; sample_halfway?: number }> };
  leagues: Record<string, { name: string; through: string; players: Record<"all" | "season", number> }>;
}
export interface LeagueGroup { rating: number | null; rating_ci: Range | null; jobs: Record<string, number | null>; jobs_ci: Record<string, Range | null> }
export interface LeaguePlayer {
  id: string; player: string; club: string; clubs: string[]; minutes: number; matches: number;
  main: PosGroup; alt: PosGroup | null; headline: PosGroup; role_share: Partial<Record<PosGroup, number>> | null;
  per90: Record<string, number | null>; groups: Partial<Record<PosGroup, LeagueGroup>>;
}
export interface LeagueScope { pop_size: Partial<Record<PosGroup, number>>; unrated_roles: PosGroup[]; players: LeaguePlayer[] }
export interface LeagueFile { league: string; name: string; through: string; top: Record<string, string[]>; all: LeagueScope; season: LeagueScope }
