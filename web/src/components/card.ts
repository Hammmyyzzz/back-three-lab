/**
 * The shareable image: a 1200×675 card drawn on a canvas in the site's fonts and in the theme the
 * reader is viewing. The verdict is the headline, then three or four key figures, the sample they
 * rest on, the data date and the site's name and address. Every figure on it comes from the page.
 */

export const CARD_W = 1200, CARD_H = 675;
export const SITE = "hammmyyzzz.github.io/back-three-lab";

/** A run of text in one colour: "a" and "b" are the two sides of a comparison, as on the page. */
export interface Seg { text: string; tone?: "a" | "b" | "mute" }
export interface CardStat { value: string | Seg[]; label: string }
export interface CardSpec {
  kicker: string;
  headline: string;
  stats: CardStat[];   // three or four
  note?: string;       // one line above the figures, e.g. "Overall rating not available: no passing data in our sources"
  sample: string;      // what the figures rest on: matches, minutes
  date: string;        // "Data to 9 Dec 2026"
  file: string;        // download name, without ".png"
}

type Theme = "light" | "dark";
/** The tokens at the top of styles.css, light then dark. */
const PALETTE: Record<Theme, Record<"bg" | "ink" | "mute" | "rule" | "strong" | "accent" | "support" | "panel", string>> = {
  light: { bg: "#fbfaf6", ink: "#15181d", mute: "#5a616c", rule: "#dcdfe3", strong: "#15181d", accent: "#1a44c8", support: "#b8480f", panel: "#f1efe8" },
  dark: { bg: "#0b1220", ink: "#e9edf3", mute: "#9ca7b6", rule: "#243047", strong: "#c9d1dc", accent: "#7f9fff", support: "#f08c4f", panel: "#121c2e" },
};
const DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const TEXT = 'Inter, system-ui, sans-serif';

export const currentTheme = (): Theme => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

/** Wait for the web fonts in the weights the card uses, so the canvas never falls back mid-draw. */
async function fontsReady() {
  await Promise.all([`700 80px ${DISPLAY}`, `800 80px ${DISPLAY}`, `400 24px ${TEXT}`, `600 24px ${TEXT}`]
    .map((f) => document.fonts.load(f).catch(() => [])));
  await document.fonts.ready;
}

/** Greedy word wrap to a width; returns the lines. Breaks only at ordinary spaces, so a
 *  no-break space keeps "93 v 88" on one line. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = text.split(/[ \t\n]+/).filter(Boolean), lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** The largest size from `sizes` at which the text fits in `maxLines` lines of `width`. */
function fit(ctx: CanvasRenderingContext2D, text: string, font: (px: number) => string, sizes: number[], width: number, maxLines: number) {
  for (const px of sizes) {
    ctx.font = font(px);
    const lines = wrap(ctx, text, width);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= width)) return { px, lines };
  }
  const px = sizes[sizes.length - 1];
  ctx.font = font(px);
  const lines = wrap(ctx, text, width).slice(0, maxLines);
  return { px, lines };
}

const segs = (v: string | Seg[]): Seg[] => (typeof v === "string" ? [{ text: v }] : v);
const segWidth = (ctx: CanvasRenderingContext2D, ss: Seg[]) => ss.reduce((w, s) => w + ctx.measureText(s.text).width, 0);

/** Keep "93 v 88", "48%" and similar figure groups together when the headline wraps. */
export const keepTogether = (t: string) =>
  t.replace(/(\d[\d.,%]*) (v|–) (\d)/g, "$1 $2 $3").replace(/(\S) (\d+%)/g, "$1 $2");

export async function renderCard(spec: CardSpec, theme: Theme = currentTheme(), scale = 1): Promise<HTMLCanvasElement> {
  await fontsReady();
  const c = PALETTE[theme];
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W * scale; canvas.height = CARD_H * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.textBaseline = "alphabetic";
  const tone = (t?: Seg["tone"]) => (t === "a" ? c.accent : t === "b" ? c.support : t === "mute" ? c.mute : c.ink);

  const X = 72, W = CARD_W - 2 * X;
  ctx.fillStyle = c.bg; ctx.fillRect(0, 0, CARD_W, CARD_H);
  // The masthead's accent rule along the top edge.
  ctx.fillStyle = c.accent; ctx.fillRect(0, 0, CARD_W, 10);

  // Kicker, in the accent colour like the page's.
  let y = 88;
  ctx.font = `600 24px ${TEXT}`; ctx.fillStyle = c.accent;
  ctx.fillText(spec.kicker, X, y);

  // Headline: the verdict, as large as fits in three lines, with the lines balanced (the narrowest
  // width that needs no more lines), as text-wrap: balance does on the page.
  // It must also clear the rule above the figures, descenders included.
  const footTop = CARD_H - 96;
  const statTop = footTop - 186;
  const headline = keepTogether(spec.headline);
  const noteH = spec.note ? 38 : 0;
  const room = statTop - 24 - noteH - (y + 22);
  const tall = (px: number, lines: number) => px * 0.8 + (lines - 1) * Math.round(px * 1.02) + px * 0.26;
  const sizes = [84, 78, 72, 66, 60, 54, 48, 44];
  let head = fit(ctx, headline, (px) => `700 ${px}px ${DISPLAY}`, sizes, W, 3);
  while (tall(head.px, head.lines.length) > room && head.px > sizes[sizes.length - 1])
    head = fit(ctx, headline, (px) => `700 ${px}px ${DISPLAY}`, sizes.filter((s) => s < head.px), W, 3);
  ctx.font = `700 ${head.px}px ${DISPLAY}`; ctx.fillStyle = c.ink;
  if (head.lines.length > 1) {
    let lo = W / 3, hi = W;
    while (hi - lo > 2) { const mid = (lo + hi) / 2; if (wrap(ctx, headline, mid).length <= head.lines.length) hi = mid; else lo = mid; }
    head.lines = wrap(ctx, headline, hi);
  }
  const lh = Math.round(head.px * 1.02);
  y += 22 + head.px * 0.8;
  for (const l of head.lines) { ctx.fillText(l, X, y); y += lh; }

  // The note, in the support colour just above the figures, so a missing rating is said outright.
  if (spec.note) {
    const nt = fit(ctx, spec.note, (px) => `600 ${px}px ${TEXT}`, [22, 20, 18], W, 1);
    ctx.font = `600 ${nt.px}px ${TEXT}`; ctx.fillStyle = c.support;
    ctx.fillText(nt.lines[0], X, statTop - 18);
  }

  // Key figures, in columns under a strong rule, anchored to the footer.
  ctx.fillStyle = c.strong; ctx.fillRect(X, statTop, W, 2);
  const n = Math.max(spec.stats.length, 1), gap = 36, colW = (W - gap * (n - 1)) / n;
  spec.stats.forEach((s, i) => {
    const x = X + i * (colW + gap);
    const ss = segs(s.value);
    let px = 60;
    ctx.font = `800 ${px}px ${DISPLAY}`;
    while (px > 30 && segWidth(ctx, ss) > colW) { px -= 2; ctx.font = `800 ${px}px ${DISPLAY}`; }
    let sx = x;
    for (const sg of ss) { ctx.fillStyle = tone(sg.tone); ctx.fillText(sg.text, sx, statTop + 76); sx += ctx.measureText(sg.text).width; }
    ctx.font = `400 21px ${TEXT}`; ctx.fillStyle = c.mute;
    const lab = fit(ctx, s.label, (p) => `400 ${p}px ${TEXT}`, [21, 19, 17, 16, 15], colW, 3);
    ctx.font = `400 ${lab.px}px ${TEXT}`;
    lab.lines.forEach((l, j) => ctx.fillText(l, x, statTop + 112 + j * Math.round(lab.px * 1.35)));
  });

  // Footer: the sample and the data date on the left, the site on the right.
  ctx.fillStyle = c.rule; ctx.fillRect(X, footTop, W, 1);
  const fy = footTop + 52;
  ctx.font = `800 30px ${DISPLAY}`;
  const brandA = "Back Three ", brandB = "Lab", site = ` · ${SITE}`;
  const wA = ctx.measureText(brandA).width, wB = ctx.measureText(brandB).width;
  ctx.font = `400 20px ${TEXT}`;
  const wS = ctx.measureText(site).width;
  let bx = X + W - (wA + wB + wS);
  ctx.font = `800 30px ${DISPLAY}`;
  ctx.fillStyle = c.ink; ctx.fillText(brandA, bx, fy); bx += wA;
  ctx.fillStyle = c.accent; ctx.fillText(brandB, bx, fy); bx += wB;
  ctx.font = `400 20px ${TEXT}`; ctx.fillStyle = c.mute; ctx.fillText(site, bx, fy);

  const leftW = W - (wA + wB + wS) - 32;
  const meta = `${spec.sample} · ${spec.date}`;
  const m = fit(ctx, meta, (p) => `400 ${p}px ${TEXT}`, [20, 18, 16], leftW, 2);
  ctx.font = `400 ${m.px}px ${TEXT}`; ctx.fillStyle = c.mute;
  const my = m.lines.length > 1 ? fy - m.px * 0.7 : fy;
  m.lines.forEach((l, j) => ctx.fillText(l, X, my + j * Math.round(m.px * 1.3)));

  return canvas;
}

/** Draw the card in the current theme and save it as a PNG. */
export async function downloadCard(spec: CardSpec) {
  const canvas = await renderCard(spec);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${spec.file.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
