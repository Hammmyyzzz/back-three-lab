import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AppData } from "./types";
import { TEAM_ALIASES, fmtDate, fromSlug, loadData, playerLabel, requestPlayers, resolvePlayer, type CoreData } from "./data";
import { Home } from "./components/Home";
import { Search } from "./components/Search";
import { TeamTable } from "./components/TeamTable";
import { Skeleton, ThemeToggle, kitSlug, kitVars } from "./components/ui";
import { ROOT, href, navigate, routePath } from "./paths";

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
const Finder = lazy(() => import("./components/Finder").then((m) => ({ default: m.Finder })));
const Leagues = lazy(() => import("./components/Leagues").then((m) => ({ default: m.Leagues })));
const TrackRecord = lazy(() => import("./components/TrackRecord").then((m) => ({ default: m.TrackRecord })));

// Two halves: what is happening this season, and the deep dives into players and the format.
const TABS = [
  ["bracket", "Bracket"], ["predictor", "Predictor"], ["matches", "Matches"], ["record", "Track record"],
  ["simulator", "Simulator"], ["teams", "Teams"],
  ["compare", "Compare"], ["ratings", "By position"], ["finder", "Finder"], ["leagues", "Leagues"], ["benefit", "Who benefits"], ["players", "Players"], ["methods", "Methods"],
] as const;
const DEEP_FROM = TABS.findIndex(([t]) => t === "compare");
const SEASON_TABS = TABS.slice(0, DEEP_FROM), DEEP_TABS = TABS.slice(DEEP_FROM);
type View = (typeof TABS)[number][0];
type Tab = (typeof TABS)[number];

/** A section group as a drop-down, for widths where its tabs do not fit. The button names the page when it is in
 *  the group, so the current section stays marked. Closes on a pick, a tap outside or Escape. */
function NavMenu({ label, items, current, className }: { label: string; items: readonly Tab[]; current: string; className: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = items.find(([t]) => t === current);
  useEffect(() => setOpen(false), [current]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className={`nav-menu ${className}`} ref={ref}>
      <button type="button" className={`tab menu-btn${active ? " on" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {active ? <><span className="menu-group">{label}</span>{active[1]}</> : label}
        <span className="caret" aria-hidden="true" />
      </button>
      {open && (
        <ul className="menu-panel">
          {items.map(([t, l]) => (
            <li key={t}><a href={href(`${t}`)} aria-current={t === current ? "page" : undefined} onClick={() => setOpen(false)}>{l}</a></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The route is the page's address under the site's folder: "players", "team/Bayern-Munich", "player/harry-kane";
 *  empty is home (paths.ts). Links from before 1 Jan 2027 carried it in the hash ("#player/harry-kane"): still read. */
type Route = { page: "home" } | { page: View; args?: string[] } | { page: "team"; name: string } | { page: "player"; name: string };
function parse(): Route {
  const [head, ...rest] = routePath().split("/");
  const name = decodeURIComponent(rest.join("/"));
  if ((head === "team" || head === "player") && name) return { page: head, name };
  const tab = TABS.find(([t]) => t === head)?.[0];
  // "#compare/A/B" and "#ratings/MF" carry their choices in the rest of the hash.
  return tab ? { page: tab, args: rest.map(decodeURIComponent) } : { page: "home" };
}

/** Pages built on the player stats (players.json), which arrive after the rest. */
const PLAYER_PAGES: string[] = ["players", "compare", "ratings", "finder", "benefit", "methods", "player"];

export default function App() {
  // The core data draws most pages; `full` adds the player stats, which arrive a moment later.
  const [core, setCore] = useState<CoreData | null>(null);
  const [full, setFull] = useState<AppData | null>(null);
  const data: CoreData | null = full ?? core;
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parse);

  useEffect(() => { loadData(setCore, setFull).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    // The page's head links are relative to the address it loaded at ("../../favicon.svg"); pin them before the
    // address changes, or the browser resolves the icon against each new one.
    document.head.querySelectorAll<HTMLLinkElement>("link[href]").forEach((l) => { l.href = l.href; });
    // An old hash link becomes its real address (same page, no reload), so it can be shared and bookmarked as one.
    if (location.hash.length > 1) history.replaceState(null, "", href(location.hash.slice(1)));
    const onNav = () => { setRoute(parse()); window.scrollTo(0, 0); };
    // Back and forward (popstate), in-page navigation (paths.go), and any hash link still typed in by hand.
    window.addEventListener("popstate", onNav);
    window.addEventListener("btl:navigate", onNav);
    const onHash = () => { if (location.hash.length > 1) history.replaceState(null, "", href(location.hash.slice(1))); onNav(); };
    window.addEventListener("hashchange", onHash);
    // Clicks on the site's own links change the page without a reload. A new tab, a download, another site or a
    // modifier key (open in new tab) is left to the browser.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || a.target || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith(ROOT) || url.hash) return;
      e.preventDefault();
      navigate(url.pathname + url.search);
    };
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", onNav);
      window.removeEventListener("btl:navigate", onNav);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);
  useEffect(() => {
    const name = "name" in route ? route.name : TABS.find(([t]) => t === route.page)?.[1];
    document.title = name ? `${name} · Back Three Lab` : "Back Three Lab: Champions League data desk";
  }, [route]);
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
  // Leagues draw without the player stats; they only add links to Champions League player pages once loaded.
  // So do team pages, whose squad list needs them (on a phone nothing else asks for them).
  useEffect(() => { if (route.page === "leagues" || route.page === "team") requestPlayers(); }, [route.page]);
  const current = route.page === "team" ? "teams" : route.page === "player" ? "players" : route.page;
  // Easter egg: the stripe over the masthead takes a random club's kit colours on each visit.
  const [stripe, setStripe] = useState<string | null>(null);
  useEffect(() => {
    if (!data || stripe) return;
    const css = getComputedStyle(document.documentElement);
    const kitted = data.all_teams.map((t) => t.team).filter((t) => css.getPropertyValue(`--kit-${kitSlug(t)}`).trim());
    if (kitted.length) setStripe(kitted[Math.floor(Math.random() * kitted.length)]);
  }, [data, stripe]);

  return (
    <>
      <div className={`kit-stripe${stripe ? " on" : ""}`} style={stripe ? kitVars(stripe) : undefined} title={stripe ? `Today's colours: ${stripe}` : undefined} aria-hidden="true"><i /><i /></div>
      <header className="masthead">
        <div className="wrap">
          <a className="brand" href={href("")}>Back Three <span>Lab</span></a>
          <span className="tagline">Champions League data · 36-team format, 2024/25 on</span>
          <Search data={data} full={full} pages={TABS} />
          <ThemeToggle />
        </div>
      </header>
      <nav className="sections" aria-label="Sections">
        <div className="wrap nav-row">
          {([["This season", SEASON_TABS, "season"], ["Deep dive", DEEP_TABS, "deep"]] as const).map(([label, items, key]) => (
            <div key={key} className={`nav-half nav-${key}`}>
              <span className={`nav-group${key === "deep" ? " deep" : ""}`}>{label}</span>
              {items.map(([t, l]) => <a key={t} href={href(`${t}`)} className="tab" aria-current={t === current ? "page" : undefined}>{l}</a>)}
              <NavMenu label={label} items={items} current={current} className={`m-${key}`} />
            </div>
          ))}
        </div>
      </nav>
      <main className="wrap">
        {error && <p className="lede">The match data could not be loaded ({error}). Reload to try again.</p>}
        {!error && !data && <Skeleton />}
        {full?.player_ratings.preview && (
          <p className="preview-banner" role="status">
            <b>Preview, not published.</b> Player ratings and comparisons here use Sportmonks figures, loaded from a local
            file in development only. The live site still uses FBref until Sportmonks' terms are confirmed.
          </p>
        )}
        {data && needsPlayers && !full && !error && <Skeleton rows={8} />}
        <div className="page" key={`${route.page}|${"name" in route ? route.name : ""}`}>
        <Suspense fallback={<Skeleton />}>
        {data && (
          <>
            {route.page === "home" && <Home data={data} />}
            {route.page === "teams" && <TeamTable teams={data.teams} elo={{ history: data.elo_history, dates: data.match_dates, seasonStarts: data.season_starts }} />}
            {route.page === "simulator" && <Simulator sims={data.simulation} absences={data.with_absences} absencesNote={data.absences_hidden?.note} />}
            {route.page === "bracket" && <Bracket b={data.bracket} args={"args" in route ? route.args ?? [] : []} absences={data.with_absences} absencesNote={data.absences_hidden?.note} />}
            {route.page === "predictor" && <Predictor generated={data.generated} args={"args" in route ? route.args ?? [] : []} model={data.predictor} availability={data.availability} matches={data.matches} ranges={data.team_ranges} upcoming={data.upcoming} ratings={full?.player_ratings} />}
            {route.page === "record" && <TrackRecord data={data.track_record} />}
            {route.page === "leagues" && <Leagues args={"args" in route ? route.args ?? [] : []} clPlayers={full?.players.all} />}
            {route.page === "matches" && <Matches matches={data.matches} upcoming={data.upcoming} />}
            {route.page === "team" && <TeamPage data={data} players={full?.players} team={teamName(route.name)} />}
          </>
        )}
        {full && (
          <>
            {route.page === "players" && <Players players={full.players} />}
            {route.page === "compare" && <Compare data={full.player_ratings} generated={full.generated} args={"args" in route ? route.args ?? [] : []} />}
            {route.page === "ratings" && <Ratings data={full.player_ratings} args={"args" in route ? route.args ?? [] : []} />}
            {route.page === "finder" && <Finder data={full.player_ratings} args={"args" in route ? route.args ?? [] : []} />}
            {route.page === "benefit" && <Benefit effect={full.format_effect} players={full.players.all} />}
            {route.page === "methods" && <Methods data={full} />}
            {route.page === "player" && <PlayerPage data={full} id={playerId(route.name)} />}
          </>
        )}
        </Suspense>
        </div>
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
              {/* Sportmonks until the player stats say otherwise: on a phone they may never load on this page. */}
              {(full?.player_ratings.source ?? "Sportmonks") === "Sportmonks"
                ? <>Player ratings, per-90s and ranks: <a href="https://www.sportmonks.com">Sportmonks</a>. Player
                  minutes and other totals: <a href="https://fbref.com">FBref</a>.{" "}</>
                : <>Player minutes, shots, tackles and saves: <a href="https://fbref.com">FBref</a>.{" "}</>}
              Goals, assists and appearances: UEFA's official statistics.{" "}
            </p>
            <p><a href={href("methods")}>How the numbers are made</a></p>
          </div>
        </div>
      </footer>
    </>
  );
}
