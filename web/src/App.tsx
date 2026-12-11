import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AppData } from "./types";
import { TEAM_ALIASES, fmtDate, fromSlug, loadData, playerLabel, requestPlayers, resolvePlayer, type CoreData } from "./data";
import { Home } from "./components/Home";
import { TeamTable } from "./components/TeamTable";

// Every page but Home and Teams is its own chunk, fetched when first opened, so the first view loads less code.
const Predictor = lazy(() => import("./components/Predictor").then((m) => ({ default: m.Predictor })));
const Simulator = lazy(() => import("./components/Simulator").then((m) => ({ default: m.Simulator })));
const Bracket = lazy(() => import("./components/Bracket").then((m) => ({ default: m.Bracket })));
const Players = lazy(() => import("./components/Players").then((m) => ({ default: m.Players })));
const Benefit = lazy(() => import("./components/Benefit").then((m) => ({ default: m.Benefit })));
const Matches = lazy(() => import("./components/Matches").then((m) => ({ default: m.Matches })));
const TeamPage = lazy(() => import("./components/TeamPage").then((m) => ({ default: m.TeamPage })));
const PlayerPage = lazy(() => import("./components/PlayerPage").then((m) => ({ default: m.PlayerPage })));
const Methods = lazy(() => import("./components/Methods").then((m) => ({ default: m.Methods })));
const Compare = lazy(() => import("./components/Compare").then((m) => ({ default: m.Compare })));
const Ratings = lazy(() => import("./components/Ratings").then((m) => ({ default: m.Ratings })));
const TrackRecord = lazy(() => import("./components/TrackRecord").then((m) => ({ default: m.TrackRecord })));

const TABS = [
  ["teams", "Teams"], ["players", "Players"], ["compare", "Compare"], ["ratings", "By position"],
  ["benefit", "Who benefits"], ["simulator", "Simulator"], ["bracket", "Bracket"],
  ["predictor", "Predictor"], ["record", "Track record"], ["matches", "Matches"], ["methods", "Methods"],
] as const;
type View = (typeof TABS)[number][0];

/** The route lives in the URL hash: "#players", "#team/Bayern-Munich", "#player/harry-kane"; empty is home. */
type Route = { page: "home" } | { page: View; args?: string[] } | { page: "team"; name: string } | { page: "player"; name: string };
function parse(): Route {
  const [head, ...rest] = location.hash.replace(/^#\/?/, "").split("/");
  const name = decodeURIComponent(rest.join("/"));
  if ((head === "team" || head === "player") && name) return { page: head, name };
  const tab = TABS.find(([t]) => t === head)?.[0];
  // "#compare/A/B" and "#ratings/MF" carry their choices in the rest of the hash.
  return tab ? { page: tab, args: rest.map(decodeURIComponent) } : { page: "home" };
}

/** Pages built on the player stats (players.json), which arrive after the rest. */
const PLAYER_PAGES: string[] = ["players", "compare", "ratings", "benefit", "methods", "player"];

export default function App() {
  // The core data draws most pages; `full` adds the player stats, which arrive a moment later.
  const [core, setCore] = useState<CoreData | null>(null);
  const [full, setFull] = useState<AppData | null>(null);
  const data: CoreData | null = full ?? core;
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parse);

  useEffect(() => { loadData(setCore, setFull).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    const onHash = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    const name = "name" in route ? route.name : TABS.find(([t]) => t === route.page)?.[1];
    document.title = name ? `${name} · Back Three Lab` : "Back Three Lab: Champions League data desk";
  }, [route]);
  // On a phone the section bar scrolls sideways. Fade whichever edge has more tabs beyond it,
  // and centre the current section so it never sits half off the screen.
  const bar = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  const measure = () => {
    const el = bar.current;
    if (!el) return;
    const left = el.scrollLeft > 2, right = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    setFade((f) => (f.left === left && f.right === right ? f : { left, right }));
  };
  const centre = () => {
    const el = bar.current, tab = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && el.scrollWidth > el.clientWidth)
      el.scrollLeft = tab ? tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2 : 0;
    measure();
  };
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(centre);
    ro.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", measure); };
  }, []);
  useEffect(centre, [route, data]);

  // Links spell names with hyphens; turn them back into the names the data uses.
  // Older links and other spellings ("#team/Bayern-München") resolve through TEAM_ALIASES.
  const teamName = (n: string) => (data && (fromSlug(n, data.all_teams.map((t) => t.team))
    ?? TEAM_ALIASES[fromSlug(n, Object.keys(TEAM_ALIASES)) ?? ""])) || n;
  // Player links carry his id; older links by name still work.
  const playerId = (n: string) => (full && resolvePlayer(full, n)) || n;
  const playerName = (n: string) => (full && playerLabel(full, playerId(n))) || n;
  useEffect(() => {
    if (!data || (route.page !== "team" && route.page !== "player") || (route.page === "player" && !full)) return;
    const real = route.page === "team" ? teamName(route.name) : playerName(route.name);
    document.title = `${real} · Back Three Lab`;
  }, [route, data, full]);

  // Pages built on the player stats wait for them; everything else draws from the core data.
  const needsPlayers = PLAYER_PAGES.includes(route.page);
  useEffect(() => { if (needsPlayers) requestPlayers(); }, [needsPlayers]);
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
        <div className={`wrap${fade.left ? " fade-l" : ""}${fade.right ? " fade-r" : ""}`} ref={bar}>
          {TABS.map(([t, label]) => (
            <a key={t} href={`#${t}`} className="tab" aria-current={t === current ? "page" : undefined}>{label}</a>
          ))}
        </div>
      </nav>
      <main className="wrap">
        {error && <p className="lede">The match data could not be loaded ({error}). Reload the page to try again.</p>}
        {!error && !data && <p className="lede">Loading match data…</p>}
        {full?.player_ratings.preview && (
          <p className="preview-banner" role="status">
            <b>Preview, not published.</b> Player ratings and comparisons here use Sportmonks figures, loaded from a local
            file in development only. The live site still uses FBref until Sportmonks' terms are confirmed.
          </p>
        )}
        {data && needsPlayers && !full && !error && <p className="lede">Loading player stats…</p>}
        <Suspense fallback={<p className="lede">Loading…</p>}>
        {data && (
          <>
            {route.page === "home" && <Home data={data} />}
            {route.page === "teams" && <TeamTable teams={data.teams} />}
            {route.page === "simulator" && <Simulator sims={data.simulation} absences={data.with_absences} absencesNote={data.absences_hidden?.note} />}
            {route.page === "bracket" && <Bracket b={data.bracket} args={"args" in route ? route.args ?? [] : []} absences={data.with_absences} absencesNote={data.absences_hidden?.note} />}
            {route.page === "predictor" && <Predictor generated={data.generated} args={"args" in route ? route.args ?? [] : []} model={data.predictor} availability={data.availability} matches={data.matches} ranges={data.team_ranges} />}
            {route.page === "record" && <TrackRecord data={data.track_record} />}
            {route.page === "matches" && <Matches matches={data.matches} upcoming={data.upcoming} />}
            {route.page === "team" && <TeamPage data={data} players={full?.players} team={teamName(route.name)} />}
          </>
        )}
        {full && (
          <>
            {route.page === "players" && <Players players={full.players} />}
            {route.page === "compare" && <Compare data={full.player_ratings} generated={full.generated} args={"args" in route ? route.args ?? [] : []} />}
            {route.page === "ratings" && <Ratings data={full.player_ratings} args={"args" in route ? route.args ?? [] : []} />}
            {route.page === "benefit" && <Benefit effect={full.format_effect} players={full.players.all} />}
            {route.page === "methods" && <Methods data={full} />}
            {route.page === "player" && <PlayerPage data={full} id={playerId(route.name)} />}
          </>
        )}
        </Suspense>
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
              {full?.player_ratings.source === "Sportmonks"
                ? <>Player stats, including passing and chance creation: <a href="https://www.sportmonks.com">Sportmonks</a>.{" "}</>
                : <>Player minutes, shots, tackles and saves: <a href="https://fbref.com">FBref</a>.{" "}</>}
              Scorer and assist leaderboards: MyFootballFacts (2024/25) and ESPN (2025/26, 2026/27).
            </p>
            <p><a href="#methods">How the numbers are made</a></p>
          </div>
        </div>
      </footer>
    </>
  );
}
