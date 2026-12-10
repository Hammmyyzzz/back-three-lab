import type { AppData, Match, Predictor } from "./types";

export async function loadData(): Promise<AppData> {
  const res = await fetch("./app_data.json");
  if (!res.ok) throw new Error(`Could not load data (${res.status})`);
  const data = (await res.json()) as AppData;
  // Local development only (removed from the build): Sportmonks player stats are not published until its
  // terms are confirmed. If ratings.py wrote web/preview/sportmonks_PREVIEW.json (gitignored), it replaces the
  // FBref player figures here, and every player page says it is a preview.
  if (import.meta.env.DEV) {
    const pre = await fetch("./preview/sportmonks_PREVIEW.json").catch(() => null);
    if (pre?.ok && pre.headers.get("content-type")?.includes("json")) {
      const x = (await pre.json()) as Pick<AppData, "player_ratings"> & {
        advanced: AppData["players"]["advanced"]; leaderboard_ids: Record<"2024/25" | "2025/26" | "2026/27", string[]>;
      };
      data.player_ratings = { ...x.player_ratings, preview: true };
      // Its ids are Sportmonks IDs: the stats rows and the leaderboards' ids come with it, so pages match up.
      data.players.advanced = x.advanced;
      const byName = new Map<string, string>();
      for (const s of ["2024/25", "2025/26", "2026/27"] as const) {
        data.players[s].forEach((p, i) => { p.id = x.leaderboard_ids[s][i]; byName.set(p.player, p.id); });
      }
      for (const p of data.players.all) p.id = byName.get(p.player) ?? p.id;
    }
  }
  return data;
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));
const poisson = (lambda: number, k: number) => (Math.exp(-lambda) * lambda ** k) / factorial(k);

export interface Prediction {
  xgHome: number; xgAway: number;
  win: number; draw: number; loss: number;
  grid: number[][]; // grid[homeGoals][awayGoals], 0..5
  // Summaries over the full 0..10 grid (the same sums as the prototype's predictor).
  btts: number; over15: number; over25: number; over35: number;
  csHome: number; csAway: number;   // home side keeps a clean sheet (away scores 0), and the reverse
}

/** Same goals model as pipeline/predictor.py, with the Dixon-Coles low-score adjustment. */
export function predict(model: Predictor, home: string, away: string, venue: "home" | "away" | "neutral" = "home"): Prediction {
  const lam = (a: string, b: string, atHome: number) => {
    const A = model.teams[a], B = model.teams[b], c = model.coef;
    return Math.exp(model.intercept + A.att + B.def + c.home * atHome + (c.elo ?? 0) * (A.elo - B.elo) / 100 + (c.country ?? 0) * (A.country - B.country));
  };
  return fromGoals(lam(home, away, venue === "home" ? 1 : 0), lam(away, home, venue === "away" ? 1 : 0), model.rho);
}

/** Result probabilities for two expected-goals figures (Poisson + Dixon-Coles).
 *  Also used for the availability adjustment, which only rescales xgHome and xgAway. */
export function fromGoals(xgHome: number, xgAway: number, rho: number): Prediction {
  const raw: number[][] = [];
  let total = 0;
  for (let i = 0; i <= 10; i++) {
    raw[i] = [];
    for (let j = 0; j <= 10; j++) {
      let p = poisson(xgHome, i) * poisson(xgAway, j);
      if (i === 0 && j === 0) p *= 1 - xgHome * xgAway * rho;
      else if (i === 0 && j === 1) p *= 1 + xgHome * rho;
      else if (i === 1 && j === 0) p *= 1 + xgAway * rho;
      else if (i === 1 && j === 1) p *= 1 - rho;
      raw[i][j] = p; total += p;
    }
  }
  let win = 0, draw = 0, loss = 0, btts = 0, over15 = 0, over25 = 0, over35 = 0, csHome = 0, csAway = 0;
  const grid: number[][] = [];
  raw.forEach((row, i) => row.forEach((v, j) => {
    const p = v / total;
    if (i > j) win += p; else if (i === j) draw += p; else loss += p;
    if (i && j) btts += p;
    if (i + j > 1) over15 += p;
    if (i + j > 2) over25 += p;
    if (i + j > 3) over35 += p;
    if (j === 0) csHome += p;
    if (i === 0) csAway += p;
    if (i <= 5 && j <= 5) (grid[i] ??= [])[j] = p;
  }));
  return { xgHome, xgAway, win, draw, loss, grid, btts, over15, over25, over35, csHome, csAway };
}

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;
/** A percentile as an ordinal; under 1 reads "<1st", never "0th". */
export const pctile = (p: number) => (p < 1 ? "<1st" : ordinal(Math.round(p)));
export const ordinal = (n: number) =>
  n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
/** "2026-12-09" -> "9 Dec 2026", read as a calendar date (no time-zone shift). */
export const fmtDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

/** Country names for UEFA's three-letter codes in the data. */
export const NAT: Record<string, string> = {
  ENG: "England", ESP: "Spain", GER: "Germany", ITA: "Italy", FRA: "France", POR: "Portugal", NED: "Netherlands",
  BEL: "Belgium", SCO: "Scotland", AUT: "Austria", SUI: "Switzerland", CZE: "Czechia", CRO: "Croatia", SRB: "Serbia",
  SVK: "Slovakia", UKR: "Ukraine", MCO: "Monaco", TUR: "Türkiye", NOR: "Norway", GRE: "Greece", DEN: "Denmark",
  KAZ: "Kazakhstan", AZE: "Azerbaijan", CYP: "Cyprus",
};

/** FBref club names that differ from the names used everywhere else (the 2026/27 ones as in pipeline/availability.py). */
export const FBREF_TEAM: Record<string, string> = {
  "Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
  "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk",
  // Older seasons' FBref spellings
  "RB Salzburg": "Salzburg", "Red Star": "Red Star Belgrade", "FC Copenhagen": "Copenhagen", "FC Kairat": "Kairat Almaty",
  "Frankfurt": "Eintracht Frankfurt", "Pafos FC": "Pafos", "Union SG": "Union Saint-Gilloise",
};
export const clubName = (fbref: string) => FBREF_TEAM[fbref] ?? fbref;
/** Full club names for running text, where the data uses a short form. */
const FULL_NAME: Record<string, string> = { "Man City": "Manchester City", "Man United": "Manchester United" };
export const fullName = (team: string) => FULL_NAME[team] ?? team;

/** A name as it reads in a link: spaces become hyphens, so "#compare/Pedri/Jude-Bellingham". */
/** A link from the data, only if it is an absolute http(s) address (never javascript: or data:); else undefined. */
export function safeUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : undefined;
  } catch {
    return undefined;
  }
}
export const slug = (name: string) => encodeURIComponent(name.replace(/ /g, "-"));
/** The name a link part stands for: an exact name (older "%20" links) or its hyphen form. No two names share one. */
export function fromSlug(part: string | undefined, names: Iterable<string>): string | undefined {
  if (!part) return undefined;
  // Case and accents are ignored, so a hand-typed "Ilkay-Gundogan" finds "İlkay Gündoğan".
  const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i").toLowerCase();
  const want = plain(part);
  let hit: string | undefined;
  // An exact spelling wins; folding is only the fallback, since sources spell some names both ways.
  for (const n of names) {
    if (n === part || n.replace(/ /g, "-") === part) return n;
    if (!hit && plain(n.replace(/ /g, "-")) === want) hit = n;
  }
  return hit;
}

export const teamHref = (team: string) => `#team/${slug(team)}`;
/** Player links carry his id; an older link by name ("#player/Harry-Kane") still resolves (resolvePlayer). */
export const playerHref = (id: string) => `#player/${encodeURIComponent(id)}`;

/** A link's player part -> his id: an id as it is, else a name (spelled as the links used to). */
export function resolvePlayer(data: AppData, part: string): string | undefined {
  const named = new Map<string, string>();
  for (const p of [...data.player_ratings.players, ...(data.players.advanced ?? []), ...data.players.all]) {
    if (p.id === part || p.id === decodeURIComponent(part)) return p.id;
    if (!named.has(p.player)) named.set(p.player, p.id);
  }
  const name = fromSlug(part, named.keys());
  return name ? named.get(name) : undefined;
}

/** The name to show for an id: the label the ratings or stats give it, else the leaderboard name. */
export function playerLabel(data: AppData, id: string): string | undefined {
  return (data.player_ratings.players.find((p) => p.id === id) ?? (data.players.advanced ?? []).find((p) => p.id === id)
    ?? data.players.all.find((p) => p.id === id))?.player;
}

/** "Quarter-finals" -> "quarter-finals", for use mid-sentence. */
export const stagePhrase = (s: string) => (s === "Final" ? "final" : s.charAt(0).toLowerCase() + s.slice(1));
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** Every number with thousands separators: 1,170 minutes, Elo 1,528. */
export const num = (n: number) => n.toLocaleString("en-GB");
/** Lower-case a label for running text, keeping proper nouns: "Elo gap only" -> "Elo gap only". */
export const lc = (s: string) => s.toLowerCase().replace(/\belo\b/g, "Elo").replace(/\buefa\b/g, "UEFA").replace(/\bxg\b/g, "xG");
/** FBref's run-together position codes, one per position: "MFFW" -> "MF, FW". */
export const fmtPos = (p: string | null | undefined) => (p ? (p.match(/[A-Z]{2}/g) ?? [p]).join(", ") : "–");
/** Pre-match odds naming both clubs: "Arsenal 61% · draw 21% · Real Madrid 18%". */
export const oddsLine = (home: string, away: string, ph: number, pd: number, pa: number, f: (v: number) => string = chancePct) =>
  `${home} ${f(ph)} · draw ${f(pd)} · ${away} ${f(pa)}`;

/** "Upset: Porto had a 9% chance": the winner's pre-match chance, on rows flagged as upsets (pipeline/upsets.py). */
/** A pre-match chance as a whole percentage, except just under the 20% upset line: 0.197 is "19.7%", never "20%". */
export function chancePct(p: number): string {
  const v = p >= 0.195 && p < 0.2 ? (Math.floor(p * 1000) / 10).toFixed(1) : String(Math.round(p * 100));
  return `${v}%`;
}

export function upsetText(m: Match): string | null {
  if (!m.upset || !m.pre || m.hg === m.ag) return null;
  const [winner, p] = m.hg > m.ag ? [m.home, m.pre.p_home] : [m.away, m.pre.p_away];
  if (p < 0.005) return `Upset: ${winner} had under a 1% chance`;
  const v = chancePct(p);
  const an = /^(8|11|18)\D/.test(v) || /^8\d/.test(v);   // "an 8%", "an 11%", "an 18%"
  return `Upset: ${winner} had ${an ? "an" : "a"} ${v} chance`;
}
