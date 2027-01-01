import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { clubName, playerHref, requestPlayers } from "../data";
import { GROUP_ONE, GROUP_PLURAL, asRated, headlineOf, pctOrd } from "./ratingUtil";
import { DataCredit } from "./DataCredit";
import { Info, Rk } from "./ui";

/** Where a match is won, line against line: one side's job in a role against the other side's job in the role it
 *  faces. Each figure is the average of the club's rated players in that role (main role), weighted by minutes. */
const DUELS: { key: string; label: string; att: [PosGroup, string]; def: [PosGroup, string] }[] = [
  { key: "wide", label: "Out wide", att: ["W", "carrying"], def: ["FB", "defending"] },
  { key: "middle", label: "In midfield", att: ["CM", "passing"], def: ["CM", "defending"] },
  { key: "box", label: "In the box", att: ["ST", "scoring"], def: ["CB", "duels"] },
];

/** A club's rated players who are still there and have played this season: his latest club, and the season in progress.
 *  A club with under three such players (new to the competition, say) uses this season's ratings (the season scope,
 *  fewer minutes needed) instead, so both sides are measured on one footing: `scope` says which. */
function squad(PR: PlayerRatings, team: string): { players: RatedPlayer[]; scope: "all" | "season" } {
  const now = PR.season?.season ?? PR.through?.season;
  const at = (p: { clubs: string[] }) => clubName(p.clubs[p.clubs.length - 1] ?? "") === team;
  const all = PR.players.filter((p) => at(p) && (!now || p.seasons.includes(now)));
  if (all.length >= 3 || !PR.season) return { players: all, scope: "all" };
  return { players: PR.season.players.filter(at).map((p) => asRated(p)), scope: "season" };
}

function lineScore(players: RatedPlayer[], g: PosGroup, job: string): { v: number; n: number } | null {
  let s = 0, w = 0, n = 0;
  for (const p of players) {
    if (p.main !== g) continue;
    const v = p.groups[g]?.scores?.[job];
    if (v == null) continue;
    const m = p.minutes ?? 900;
    s += v * m; w += m; n++;
  }
  return w ? { v: s / w, n } : null;
}

const jobName = (PR: PlayerRatings, g: PosGroup, job: string) => (PR.scores?.[g]?.[job]?.label ?? job).toLowerCase();

export function Matchups({ PR, home, away }: { PR: PlayerRatings | undefined; home: string; away: string }) {
  if (!PR) {
    return (
      <section className="matchups">
        <h2 className="section-rule">Key players and matchups</h2>
        <p className="muted">Each side's best-rated players, and where the two line up against each other.</p>
        <button className="chip" onClick={requestPlayers}>Show the players</button>
      </section>
    );
  }
  if (PR.source !== "Sportmonks") return null;
  const sides = [{ team: home, tone: "a" }, { team: away, tone: "b" }] as const;
  let sq = { [home]: squad(PR, home), [away]: squad(PR, away) };
  // One footing for both: if either side needs this season's ratings, both use them.
  if (PR.season && (sq[home].scope === "season" || sq[away].scope === "season")) {
    const seasonOnly = (team: string) => ({ players: PR.season!.players.filter((p) => clubName(p.clubs[p.clubs.length - 1] ?? "") === team).map((p) => asRated(p)), scope: "season" as const });
    sq = { [home]: seasonOnly(home), [away]: seasonOnly(away) };
  }
  const scope = sq[home].scope;
  const squads = { [home]: sq[home].players, [away]: sq[away].players };
  if (!squads[home].length && !squads[away].length) return null;
  const best = (team: string) => squads[team].map((p) => ({ p, g: headlineOf(p), r: p.groups[headlineOf(p)]?.rating ?? null }))
    .filter((x) => x.r != null).sort((a, b) => b.r! - a.r! || a.p.player.localeCompare(b.p.player)).slice(0, 4);
  const rows = DUELS.flatMap((d) => sides.map(({ team }, i) => {
    const opp = sides[1 - i].team;
    const a = lineScore(squads[team], ...d.att), b = lineScore(squads[opp], ...d.def);
    return a && b ? { key: `${d.key}-${team}`, label: d.label, team, opp, a, b, d } : null;
  })).filter((x): x is NonNullable<typeof x> => x != null);
  return (
    <section className="matchups">
      <h2 className="section-rule head-row">Key players and matchups
        <Info label="About the matchups">From the player ratings ({scope === "season" ? `${PR.season!.season} only, ${PR.season!.min_minutes}+ minutes, because one side has too few players rated over all seasons` : `all seasons, ${PR.min_minutes}+ minutes`}): players still at the club who have played this
          {" "}season. Each line's figure is the average job score, out of 100 within the role, of the club's rated players whose main role it is, weighted
          {" "}by minutes. It describes the squad, not the eleven that starts, and leaves out players under {scope === "season" ? PR.season!.min_minutes : PR.min_minutes} minutes.</Info></h2>
      {scope === "season" && <p className="muted">Ratings from {PR.season!.season} only: one side has too few players rated over all seasons.</p>}
      <div className="matchup-sides">
        {sides.map(({ team, tone }) => (
          <div key={team} className={`matchup-side ${tone}`}>
            <h3>{team}</h3>
            <ol className="similar-list">
              {best(team).map(({ p, g, r }) => (
                <li key={p.id}><a href={playerHref(p.id)}>{p.player}</a><small className="muted"> {GROUP_ONE[g]}</small>
                  <span className="similar-score"><Rk v={r}>{pctOrd(r!)}</Rk></span></li>
              ))}
              {!best(team).length && <li className="muted">No rated players this season.</li>}
            </ol>
          </div>
        ))}
      </div>
      {rows.length > 0 && (
        <div className="matchup-duels" role="table" aria-label={`${home} and ${away}, line against line`}>
          {rows.map((x) => {
            const gap = x.a.v - x.b.v;
            const word = Math.abs(gap) < 10 ? "even" : gap > 0 ? `edge to ${x.team}` : `edge to ${x.opp}`;
            return (
              <div key={x.key} className="matchup-duel" role="row">
                <span role="cell" className="matchup-where">{x.label}</span>
                <span role="cell">{x.team}'s {GROUP_PLURAL[x.d.att[0]]}, {jobName(PR, ...x.d.att)} <Rk v={x.a.v}>{pctOrd(x.a.v)}</Rk></span>
                <span role="cell">v {x.opp}'s {GROUP_PLURAL[x.d.def[0]]}, {jobName(PR, ...x.d.def)} <Rk v={x.b.v}>{pctOrd(x.b.v)}</Rk></span>
                <span role="cell" className="muted">{word}</span>
              </div>
            );
          })}
        </div>
      )}
      <p className="note">Out of 100 within each role. "Edge" means a gap of 10 or more; each figure rests on a handful of players, so read it as a lean, not a verdict.</p>
      <DataCredit source={PR.source} minutes={PR.samples?.minutes} through={PR.through} league={!!PR.league_prior?.used} />
    </section>
  );
}
