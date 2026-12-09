import { useEffect, useState } from "react";
import type { AppData, TeamSeason } from "./types";
import { loadData } from "./data";
import { TeamTable } from "./components/TeamTable";
import { Predictor } from "./components/Predictor";
import { Simulator } from "./components/Simulator";
import { Players } from "./components/Players";
import { Benefit } from "./components/Benefit";
import { Matches } from "./components/Matches";

const TABS = [
  ["teams", "Teams"], ["players", "Players"], ["benefit", "Who benefits"],
  ["simulator", "Simulator"], ["predictor", "Predictor"], ["matches", "Matches"],
] as const;
type Tab = (typeof TABS)[number][0];
// The tab lives in the URL hash (#players) so views can be linked and the back button works.
const tabFromHash = (): Tab => {
  const h = location.hash.slice(1);
  return (TABS.find(([t]) => t === h)?.[0]) ?? "teams";
};

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [team, setTeam] = useState<TeamSeason | null>(null);

  useEffect(() => { loadData().then(setData).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (error) return <main className="wrap"><p>{error}</p></main>;
  if (!data) return <main className="wrap"><p className="muted">Loading match data…</p></main>;

  const s1 = data.seasons["2024/25"];
  const total = data.matches.length, goals = data.matches.reduce((a, m) => a + m.hg + m.ag, 0);
  return (
    <main className="wrap">
      <header>
        <p className="brand">Back Three Lab</p>
        <h1>{s1.champion} won both completed titles of the new format</h1>
        <p className="muted">{total} matches, {goals} goals, ratings updated after every result.</p>
      </header>
      <nav>
        {TABS.map(([t, label]) => (
          <a key={t} href={`#${t}`} className="tab" aria-current={t === tab ? "page" : undefined}>{label}</a>
        ))}
      </nav>
      {team && (
        <aside className="detail">
          <h3>{team.team} · {team.season}</h3>
          <p>{team.won}-{team.drawn}-{team.lost}, {team.gf}-{team.ga} goals. League phase {team.league_rank}, schedule strength rank {team.sos_rank}. Reached: {team.reached}.</p>
          <button className="chip" onClick={() => setTeam(null)}>Close</button>
        </aside>
      )}
      {tab === "teams" && <TeamTable teams={data.teams} onSelect={setTeam} />}
      {tab === "simulator" && <Simulator sims={data.simulation} />}
      {tab === "predictor" && <Predictor model={data.predictor} availability={data.availability} />}
      {tab === "players" && <Players players={data.players} />}
      {tab === "benefit" && <Benefit effect={data.format_effect} players={data.players.all} />}
      {tab === "matches" && <Matches matches={data.matches} upcoming={data.upcoming} />}
    </main>
  );
}
