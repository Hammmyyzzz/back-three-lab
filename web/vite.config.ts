import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Content-Security-Policy for the built site: only its own files. Fonts are served from the site itself
// (public/fonts, SIL OFL). Images may also be data: or blob: URLs (the Download image card). Added to
// production builds only, because Vite's dev server needs an inline script for hot reload.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

const csp = (): Plugin => ({
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

/** The parts of app_data.json only the player pages use (most of its weight: 1.3 MB of 1.4 MB compressed, Dec 2026). */
export const PLAYER_KEYS = ["players", "player_ratings"] as const;

/** The files split() makes; the dev server serves the same ones. */
const SPLIT_FILES = ["core.json", "players.json", "provisional.json"];

/**
 * app_data.json (the pipeline's output, kept whole in public/) split so a page can draw before the player stats
 * arrive: core.json (everything else, preloaded by index.html) and players.json. The provisional ratings
 * (450-899 minutes, shown only on a player's own page) go on to provisional.json, which the player page fetches
 * (`loadProvisional` in src/data.ts); players.json keeps `provisional.min_minutes` with an empty player list.
 */
function split(): Record<string, string> {
  const all = JSON.parse(readFileSync(new URL("./public/app_data.json", import.meta.url), "utf-8")) as Record<string, unknown>;
  const core: Record<string, unknown> = {}, players: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) ((PLAYER_KEYS as readonly string[]).includes(k) ? players : core)[k] = v;
  const pr = players.player_ratings as { provisional?: { min_minutes: number; players: unknown[] } } | undefined;
  const provisional = pr?.provisional?.players ?? [];
  if (pr?.provisional) players.player_ratings = { ...pr, provisional: { ...pr.provisional, players: [] } };
  return {
    "core.json": JSON.stringify(core),
    "players.json": JSON.stringify(players),
    "provisional.json": JSON.stringify(provisional),
  };
}
const splitData = (): Plugin => ({
  name: "split-app-data",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const name = req.url?.split("?")[0].replace(/^\//, "") ?? "";
      if (!SPLIT_FILES.includes(name)) return next();
      res.setHeader("Content-Type", "application/json");
      res.end(split()[name]);
    });
  },
  generateBundle() {
    for (const [fileName, source] of Object.entries(split())) this.emitFile({ type: "asset", fileName, source });
  },
});

/** The site's public address: link previews, canonical links and the sitemap need it whole. */
const SITE = (process.env.SITE_URL ?? "https://hammmyyzzz.github.io/back-three-lab/").replace(/\/?$/, "/");

/** Sections and what each is for, as search results and link previews show them (App.tsx TABS). */
const SECTIONS: Record<string, [string, string]> = {
  bracket: ["Bracket", "Every Champions League knockout path and each club's chance of reaching each round, from 10,000 simulated seasons."],
  predictor: ["Predictor", "Win, draw and loss chances for any Champions League match, from a goals model tested on matches it had not seen, with key players and matchups."],
  matches: ["Matches", "Every result and fixture of the 36-team Champions League, with the forecast made before kick-off."],
  record: ["Track record", "How the forecasts logged before each match have done: accuracy, forecast error and calibration against Elo alone."],
  simulator: ["Simulator", "The Champions League league phase played 10,000 times: each club's chance of the top eight, the play-offs or going out."],
  teams: ["Teams", "The Champions League league table with each club's performance index, Elo rating and season-by-season record."],
  compare: ["Compare players", "Any two Champions League players side by side: ratings, percentile radar and every stat, with 90% ranges."],
  ratings: ["Player ratings by position", "Every Champions League player rated out of 100 within his role, from centre-backs to strikers."],
  finder: ["Player finder", "Find Champions League players by the jobs and stats that matter for a role: set a floor and see who clears it."],
  leagues: ["Top-5 league ratings", "Player ratings within the Premier League, La Liga, Bundesliga, Serie A and Ligue 1, by role."],
  benefit: ["Who benefits", "Which clubs and players gained most from the 36-team Champions League format."],
  players: ["Players", "Champions League goals, assists and player leaders since 2024/25."],
  methods: ["Methods", "How Back Three Lab's ratings, forecasts and simulations are made and tested."],
};

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ROLE_ONE: Record<string, string> = { GK: "goalkeeper", CB: "centre-back", FB: "full-back", CM: "central midfielder",
  AM: "attacking midfielder", ST: "striker", W: "winger" };

/**
 * A real HTML file for every section, club and player (and 404.html for any other address, such as one comparison),
 * each with its own title, description, canonical address and link-preview tags, so a shared link previews as that
 * page and search engines can list it. Every file is the built index.html with its relative paths deepened; the app
 * then reads the address (src/paths.ts). Also writes sitemap.xml and robots.txt.
 */
const pages = (): Plugin => ({
  name: "static-pages",
  apply: "build",
  closeBundle() {
    const out = new URL("./dist/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
    const base = readFileSync(join(out, "index.html"), "utf-8");
    const data = JSON.parse(readFileSync(new URL("./public/app_data.json", import.meta.url), "utf-8"));
    const urls: string[] = [SITE];
    const write = (path: string, title: string, description: string) => {
      const depth = path.split("/").length;
      const url = SITE + path.split("/").map(encodeURIComponent).join("/") + "/";
      let html = base.replace(/(["(])\.\//g, `$1${"../".repeat(depth)}`)
        .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
        .replace(/(<meta name="description" content=")[^"]*/, `$1${esc(description)}`)
        .replace(/(<meta property="og:title" content=")[^"]*/, `$1${esc(title)}`)
        .replace(/(<meta name="twitter:title" content=")[^"]*/, `$1${esc(title)}`)
        .replace(/(<meta property="og:description" content=")[^"]*/, `$1${esc(description)}`)
        .replace(/(<meta name="twitter:description" content=")[^"]*/, `$1${esc(description)}`)
        .replace(/(<meta property="og:url" content=")[^"]*/, `$1${url}`);
      html = html.replace("</head>", `  <link rel="canonical" href="${url}" />\n  </head>`);
      mkdirSync(join(out, ...path.split("/")), { recursive: true });
      writeFileSync(join(out, ...path.split("/"), "index.html"), html);
      urls.push(url);
    };
    for (const [path, [label, desc]] of Object.entries(SECTIONS)) write(path, `${label} · Back Three Lab`, desc);
    for (const t of data.all_teams as { team: string; played: number; won: number; drawn: number; lost: number }[]) {
      write(`team/${t.team.replace(/ /g, "-")}`, `${t.team} · Back Three Lab`,
        `${t.team} in the 36-team Champions League: ${t.played} matches (${t.won}-${t.drawn}-${t.lost}), results, fixtures, forecasts, squad ratings and how they play.`);
    }
    const PR = data.player_ratings, rated = new Map<string, { player: string; clubs: string[]; headline?: string; main: string; groups: Record<string, { rating: number | null }> }>();
    for (const p of PR.players) rated.set(p.id, p);
    const seen = new Set<string>();
    for (const p of data.players.all as { id: string; player: string; club: string; goals: number; assists: number; matches: number }[]) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const r = rated.get(p.id), g = r ? (r.headline ?? r.main) : null, v = r && g ? r.groups[g]?.rating : null;
      const n = g ? PR.pop_size?.[g] : null;
      const rating = r && g && v != null ? ` Rated ${Math.round(v)} out of 100 among ${n ?? "the"} ${ROLE_ONE[g] ?? g}s.` : "";
      write(`player/${p.id}`, `${p.player} · Back Three Lab`,
        `${p.player} (${p.club}) in the Champions League since 2024/25: ${p.goals} goals and ${p.assists} assists in ${p.matches} matches.${rating} Ratings, percentile radar and similar players.`);
    }
    for (const r of rated.values()) {
      if (seen.has((r as unknown as { id: string }).id)) continue;
      const id = (r as unknown as { id: string }).id, g = r.headline ?? r.main, v = r.groups[g]?.rating;
      seen.add(id);
      write(`player/${id}`, `${r.player} · Back Three Lab`,
        `${r.player} (${r.clubs[r.clubs.length - 1] ?? ""}) in the Champions League since 2024/25${v != null ? `: rated ${Math.round(v)} out of 100 among ${ROLE_ONE[g] ?? g}s` : ""}. Ratings, percentile radar and similar players.`);
    }
    // Any other address (one comparison, a filtered finder) gets the app itself, which reads the address. Its links
    // are absolute-free, so 404.html uses paths from the site's root.
    writeFileSync(join(out, "404.html"), base.replace(/(["(])\.\//g, `$1${new URL(SITE).pathname}`)
      .replace("<head>", '<head>\n    <meta name="robots" content="noindex" />'));
    const day = new Date().toISOString().slice(0, 10);
    writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
      + urls.map((u) => `  <url><loc>${esc(u)}</loc><lastmod>${day}</lastmod></url>`).join("\n") + "\n</urlset>\n");
    writeFileSync(join(out, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
    console.log(`static pages: ${urls.length} addresses, 404.html, sitemap.xml`);
  },
});

// base "./" lets the built site work from any folder, including GitHub Pages; pages() deepens it for each page.
export default defineConfig({ plugins: [react(), csp(), splitData(), pages()], base: "./" });
