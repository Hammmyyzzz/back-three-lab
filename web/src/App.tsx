import { useEffect, useState } from "react";
import type { AppData } from "./types";
import { fmtDate, loadData } from "./data";
import { Home } from "./components/Home";
import { TeamTable } from "./components/TeamTable";
import { Predictor } from "./components/Predictor";
import { Simulator } from "./components/Simulator";
import { Players } from "./components/Players";
import { Benefit } from "./components/Benefit";
import { Matches } from "./components/Matches";
import { TeamPage } from "./components/TeamPage";
import { PlayerPage } from "./components/PlayerPage";
import { Methods } from "./components/Methods";

const TABS = [
  ["teams", "Teams"], ["players", "Players"], ["benefit", "Who benefits"], ["simulator", "Simulator"],
  ["predictor", "Predictor"], ["matches", "Matches"], ["methods", "Methods"],
] as const;
type View = (typeof TABS)[number][0];

/** The route lives in the URL hash: "#players", "#team/Arsenal", "#player/Harry%20Kane"; empty is home. */
type Route = { page: "home" } | { page: View } | { page: "team"; name: string } | { page: "player"; name: string };
function parse(): Route {
  const [head, ...rest] = location.hash.replace(/^#\/?/, "").split("/");
  const name = decodeURIComponent(rest.join("/"));
  if ((head === "team" || head === "player") && name) return { page: head, name };
  const tab = TABS.find(([t]) => t === head)?.[0];
  return tab ? { page: tab } : { page: "home" };
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parse);

  useEffect(() => { loadData().then(setData).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    const onHash = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    const name = "name" in route ? route.name : TABS.find(([t]) => t === route.page)?.[1];
    document.title = name ? `${name} · Back Three Lab` : "Back Three Lab: Champions League data desk";
  }, [route]);
  // On a phone the section bar scrolls sideways: keep the current section in view.
  useEffect(() => {
    const tab = document.querySelector<HTMLElement>('nav.sections [aria-current="page"]');
    const bar = tab?.parentElement;
    if (tab && bar && bar.scrollWidth > bar.clientWidth)
      bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  }, [route, data]);

  const current = route.page === "team" ? "teams" : route.page === "player" ? "players" : route.page;

  return (
    <>
      <header className="masthead">
        <div className="wrap">
          <a className="brand" href="#">Back Three <span>Lab</span></a>
          <span className="tagline">Champions League data desk · the 36-team format, 2024/25 onward</span>
        </div>
      </header>
      <nav className="sections" aria-label="Sections">
        <div className="wrap">
          {TABS.map(([t, label]) => (
            <a key={t} href={`#${t}`} className="tab" aria-current={t === current ? "page" : undefined}>{label}</a>
          ))}
        </div>
      </nav>
      <main className="wrap">
        {error && <p className="lede">The match data could not be loaded ({error}). Reload the page to try again.</p>}
        {!error && !data && <p className="lede">Loading match data…</p>}
        {data && (
          <>
            {route.page === "home" && <Home data={data} />}
            {route.page === "teams" && <TeamTable teams={data.teams} />}
            {route.page === "players" && <Players players={data.players} />}
            {route.page === "benefit" && <Benefit effect={data.format_effect} players={data.players.all} />}
            {route.page === "simulator" && <Simulator sims={data.simulation} />}
            {route.page === "predictor" && <Predictor model={data.predictor} availability={data.availability} />}
            {route.page === "matches" && <Matches matches={data.matches} upcoming={data.upcoming} />}
            {route.page === "methods" && <Methods data={data} />}
            {route.page === "team" && <TeamPage data={data} team={route.name} />}
            {route.page === "player" && <PlayerPage data={data} player={route.name} />}
          </>
        )}
      </main>
      <footer className="site">
        <div className="wrap">
          <div>
            <p><b>Built by Hamza Malik</b></p>
            {data && <p>Data updated {fmtDate(data.generated)}; latest result {fmtDate(data.seasons["2026/27"].last_date)}.</p>}
            <p>Unofficial project, not affiliated with UEFA.</p>
          </div>
          <div>
            <p><b>Sources.</b>{" "}
              Matches 2021/22 to 2025/26: <a href="https://github.com/openfootball/champions-league">openfootball</a> (public domain).{" "}
              2026/27 results and fixtures: UEFA.com, updated through the <a href="https://www.football-data.org">football-data.org</a> API.{" "}
              Player minutes, shots, tackles and saves: <a href="https://fbref.com">FBref</a>.{" "}
              Scorer and assist leaderboards: MyFootballFacts (2024/25) and ESPN (2025/26, 2026/27).
            </p>
            <p><a href="#methods">How the numbers are made</a></p>
          </div>
        </div>
      </footer>
    </>
  );
}
