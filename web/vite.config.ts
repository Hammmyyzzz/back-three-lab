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

/** The parts of app_data.json only the player pages use (220 of its 286 KB compressed). */
export const PLAYER_KEYS = ["players", "player_ratings"] as const;

/**
 * app_data.json (the pipeline's output, kept whole in public/) split in two so a page can draw before the
 * player stats arrive: core.json (everything else) and players.json. Both are preloaded by index.html.
 */
function split(): Record<string, string> {
  const all = JSON.parse(readFileSync(new URL("./public/app_data.json", import.meta.url), "utf-8")) as Record<string, unknown>;
  const core: Record<string, unknown> = {}, players: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) ((PLAYER_KEYS as readonly string[]).includes(k) ? players : core)[k] = v;
  return { "core.json": JSON.stringify(core), "players.json": JSON.stringify(players) };
}
const splitData = (): Plugin => ({
  name: "split-app-data",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const name = req.url?.split("?")[0].replace(/^\//, "") ?? "";
      if (name !== "core.json" && name !== "players.json") return next();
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
