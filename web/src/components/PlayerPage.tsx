import { useMemo } from "react";
import type { AppData, PlayerAdvanced, Season } from "../types";
import { clubName, plural, teamHref } from "../data";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";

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

/** "3 goals", "1 goal", or "– goals" when the source has no figure. */
const count = (v: number | null | undefined, one: string) => (v == null ? `– ${one}s` : plural(v, one));

export function PlayerPage({ data, player }: { data: AppData; player: string }) {
  const P = data.players;
  const total = P.all.find((p) => p.player === player);
  const board = useMemo<BoardRow[]>(() => {
    const out: BoardRow[] = [];
    const a = P["2024/25"].find((p) => p.player === player);
    if (a) out.push({ season: "2024/25", club: a.club, matches: a.apps, goals: a.goals, assists: a.assists });
    const b = P["2025/26"].find((p) => p.player === player);
    if (b) out.push({ season: "2025/26", club: b.club, matches: b.matches, goals: b.goals, assists: b.assists });
    const c = P["2026/27"].find((p) => p.player === player);
    if (c) out.push({ season: "2026/27", club: c.club, matches: c.matches, goals: c.goals, assists: c.assists });
    return out;
  }, [P, player]);
  // FBref rows are matched on the exact name only, so a different spelling is never merged by guesswork.
  const fb = useMemo(() => (P.advanced ?? []).filter((p) => p.player === player), [P.advanced, player]);
  const boardSort = useSort(board, BOARD_COLUMNS, "season");
  const fbSort = useSort(fb, FB_COLUMNS, "season");

  if (!total && !board.length && !fb.length) {
    return <section><h1>No player called “{player}”</h1><p className="lede"><a href="#players">Back to the player leaders</a></p></section>;
  }

  const latest = fb.slice().sort((a, b) => b.season.localeCompare(a.season))[0];
  const fbMinutes = fb.reduce((s, p) => s + p.minutes, 0);
  const code = (latest?.position ?? "").slice(0, 2);
  const position = total?.position?.toLowerCase() ?? POS[code];
  const club = total?.club ?? (latest ? clubName(latest.team) : board[board.length - 1]?.club);
  const keeper = code === "GK";
  const per90 = latest && latest.minutes >= 270 ? (((latest.goals ?? 0) + (latest.assists ?? 0)) / (latest.minutes / 90)) : null;

  const head = total
    ? { value: total.goals, label: `Champions League goals in the new format (at least), with ${plural(total.assists, "assist")}` }
    : { value: fbMinutes, label: `Champions League minutes in the new format, from FBref` };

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
        {total && (
          <p>
            {player}{position ? `, a ${position}` : ""} listed with {total.club}, has at least {plural(total.goals, "goal")} and {plural(total.assists, "assist")} in {plural(total.matches, "match", "matches")} across {plural(total.seasons, "new-format season")} on the published leaderboards.
          </p>
        )}
        {!total && board.length > 0 && (
          <p>{player} appears on the {board.map((b) => b.season).join(" and ")} leaderboard{board.length > 1 ? "s" : ""} for {board[board.length - 1].club}.</p>
        )}
        {latest && (
          <p>
            FBref records {latest.minutes} minutes for {player} in {latest.season} with {clubName(latest.team)}
            {keeper
              ? `: ${count(latest.saves, "save")}${latest.save_pct != null ? `, a ${latest.save_pct}% save rate` : ""} and ${count(latest.clean_sheets, "clean sheet")}.`
              : `: ${count(latest.goals, "goal")}, ${count(latest.assists, "assist")} and ${count(latest.shots, "shot")}${latest.shots_on_target != null ? ` (${latest.shots_on_target} on target)` : ""}${latest.tackles_won ? `, with ${count(latest.tackles_won, "tackle")} won` : ""}.`}
            {!keeper && per90 != null && ` That is ${per90.toFixed(2)} goals and assists per 90 minutes.`}
          </p>
        )}
      </div>

      {board.length > 0 && (
        <section>
          <h2 className="section-rule">On the leaderboards</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={BOARD_COLUMNS} {...boardSort} /></tr></thead>
              <tbody>
                {boardSort.sorted.map((r) => (
                  <tr key={r.season}>
                    <td className="team pin">{r.season}</td><td><a href={teamHref(r.club)}>{r.club}</a></td>
                    <td className="n">{dash(r.matches)}</td><td className="n">{dash(r.goals)}</td><td className="n">{dash(r.assists)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">Published scorer and assist leaderboards: MyFootballFacts for 2024/25 (players with 3+ goals), ESPN for 2025/26 (3+ goals or 2+ assists) and 2026/27 (2+ goals or 1+ assists, through Matchday 5). A dash means the player was below that list's cut for the stat, so totals are “at least”.</p>
        </section>
      )}

      {fb.length > 0 && (
        <section>
          <h2 className="section-rule">FBref, season by season</h2>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={FB_COLUMNS} {...fbSort} /></tr></thead>
              <tbody>
                {fbSort.sorted.map((p) => (
                  <tr key={p.season + p.team}>
                    <td className="team pin">{p.season}</td><td><a href={teamHref(clubName(p.team))}>{clubName(p.team)}</a></td>
                    <td>{p.position ?? "–"}</td><td className="n">{p.minutes}</td>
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
          <p className="note">Champions League only. Rows are matched to the leaderboards by exact name; a player spelled differently on FBref is not merged.</p>
        </section>
      )}
    </>
  );
}
