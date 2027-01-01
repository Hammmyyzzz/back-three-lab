/**
 * Real page addresses ("/back-three-lab/player/harry-kane") instead of hash routes ("#player/harry-kane"), so every
 * page can be shared with its own preview and found by search engines (the build writes a real HTML file for each
 * player, team and section: vite.config.ts `pages`).
 *
 * ROOT: the folder the site is served from, worked out from where this module's code lives. In the build it sits in
 * <root>/assets/, in the dev server at <root>/src/: one level down either way. So the site works from any folder or
 * domain without a setting (GitHub Pages' /back-three-lab/ today, a custom domain later).
 */
export const ROOT = new URL("../", import.meta.url).pathname;

/** An internal link: href("player/harry-kane"), href("") for home. Each part is already URL-safe. */
export const href = (path: string) => ROOT + path.replace(/^[#/]+/, "");

/** A file at the site's root (data, fonts), wherever the page is. */
export const asset = (file: string) => ROOT + file.replace(/^\.?\//, "");

/** The route part of the current address: "player/harry-kane", "" for home. A hash route from an old link
 *  ("#player/harry-kane") wins, so links shared before 1 Jan 2027 still open the right page. */
export function routePath(): string {
  const h = location.hash.replace(/^#\/?/, "");
  if (h) return h;
  const p = decodeURI(location.pathname);
  const root = decodeURI(ROOT);
  return (p.startsWith(root) ? p.slice(root.length) : p.replace(/^\//, "")).replace(/\/+$/, "").replace(/\/index\.html$/, "").replace(/^index\.html$/, "");
}

/** Open an internal address (a full path from href(), teamHref() and the like) without a reload. */
export function navigate(url: string) {
  if (url === location.pathname + location.search && !location.hash) return;
  history.pushState(null, "", url);
  window.dispatchEvent(new Event("btl:navigate"));
}
