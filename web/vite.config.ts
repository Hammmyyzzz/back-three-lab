import { readFileSync } from "node:fs";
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

// base "./" lets the built site work from any folder, including GitHub Pages.
export default defineConfig({ plugins: [react(), csp(), splitData()], base: "./" });
