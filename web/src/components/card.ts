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
type Tone = "bg" | "ink" | "mute" | "rule" | "strong" | "accent" | "support";
const TOKEN: Record<Tone, string> = {
  bg: "--bg", ink: "--ink", mute: "--mute", rule: "--rule", strong: "--strong-rule", accent: "--accent", support: "--support",
};

/** The design tokens at the top of styles.css, resolved for a theme: the card has no colours of its own. */
function palette(theme: Theme): Record<Tone, string> {
  const probe = document.createElement("span");
  probe.style.colorScheme = theme;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const out = {} as Record<Tone, string>;
  for (const [k, v] of Object.entries(TOKEN) as [Tone, string][]) {
    probe.style.color = `var(${v})`;
    out[k] = getComputedStyle(probe).color;
  }
  probe.remove();
  return out;
}
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// Families and weights from the tokens, read when a card is drawn (the stylesheet is loaded by then).
let DISPLAY = "", TEXT = "", W_TEXT = "", W_BOLD = "", W_DISPLAY = "", W_BRAND = "";
function readType() {
  DISPLAY = css("--display"); TEXT = css("--text");
  W_TEXT = css("--w-regular"); W_BOLD = css("--w-bold"); W_DISPLAY = css("--w-display"); W_BRAND = css("--w-brand");
}

export const currentTheme = (): Theme => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

/** Wait for the web fonts in the weights the card uses, so the canvas never falls back mid-draw. */
async function fontsReady() {
  readType();
  await Promise.all([`${W_DISPLAY} 80px ${DISPLAY}`, `${W_BRAND} 80px ${DISPLAY}`, `${W_TEXT} 24px ${TEXT}`, `${W_BOLD} 24px ${TEXT}`]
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
  const c = palette(theme);
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W * scale; canvas.height = CARD_H * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.textBaseline = "alphabetic";
  const tone = (t?: Seg["tone"]) => (t === "a" ? c.accent : t === "b" ? c.support : t === "mute" ? c.mute : c.ink);

  const X = 72, W = CARD_W - 2 * X;
  ctx.fillStyle = c.bg; ctx.fillRect(0, 0, CARD_W, CARD_H);
  // An accent band along the top edge: the card's mark when it is seen away from the site.
  ctx.fillStyle = c.accent; ctx.fillRect(0, 0, CARD_W, 10);

  // Kicker, in the accent colour like the page's.
  let y = 88;
  ctx.font = `${W_BOLD} 21px ${TEXT}`; ctx.fillStyle = c.accent;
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
  let head = fit(ctx, headline, (px) => `${W_DISPLAY} ${px}px ${DISPLAY}`, sizes, W, 3);
  while (tall(head.px, head.lines.length) > room && head.px > sizes[sizes.length - 1])
    head = fit(ctx, headline, (px) => `${W_DISPLAY} ${px}px ${DISPLAY}`, sizes.filter((s) => s < head.px), W, 3);
  ctx.font = `${W_DISPLAY} ${head.px}px ${DISPLAY}`; ctx.fillStyle = c.ink;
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
    const nt = fit(ctx, spec.note, (px) => `${W_BOLD} ${px}px ${TEXT}`, [21, 20, 18], W, 1);
    ctx.font = `${W_BOLD} ${nt.px}px ${TEXT}`; ctx.fillStyle = c.support;
    ctx.fillText(nt.lines[0], X, statTop - 18);
  }

  // Key figures, in columns under a strong rule, anchored to the footer.
  ctx.fillStyle = c.strong; ctx.fillRect(X, statTop, W, 2);
  const n = Math.max(spec.stats.length, 1), gap = 36, colW = (W - gap * (n - 1)) / n;
  spec.stats.forEach((s, i) => {
    const x = X + i * (colW + gap);
    const ss = segs(s.value);
    let px = 60;
    ctx.font = `${W_DISPLAY} ${px}px ${DISPLAY}`;
    while (px > 30 && segWidth(ctx, ss) > colW) { px -= 2; ctx.font = `${W_DISPLAY} ${px}px ${DISPLAY}`; }
    let sx = x;
    for (const sg of ss) { ctx.fillStyle = tone(sg.tone); ctx.fillText(sg.text, sx, statTop + 76); sx += ctx.measureText(sg.text).width; }
    ctx.font = `${W_TEXT} 21px ${TEXT}`; ctx.fillStyle = c.mute;
    const lab = fit(ctx, s.label, (p) => `${W_TEXT} ${p}px ${TEXT}`, [21, 19, 17, 16, 15], colW, 3);
    ctx.font = `${W_TEXT} ${lab.px}px ${TEXT}`;
    lab.lines.forEach((l, j) => ctx.fillText(l, x, statTop + 112 + j * Math.round(lab.px * 1.35)));
  });

  // Footer: the sample and the data date on the left, the site on the right.
  ctx.fillStyle = c.rule; ctx.fillRect(X, footTop, W, 1);
  const fy = footTop + 52;
  ctx.font = `${W_BRAND} 30px ${DISPLAY}`;
  const brandA = "Back Three ", brandB = "Lab", site = ` · ${SITE}`;
  const wA = ctx.measureText(brandA).width, wB = ctx.measureText(brandB).width;
  ctx.font = `${W_TEXT} 20px ${TEXT}`;
  const wS = ctx.measureText(site).width;
  let bx = X + W - (wA + wB + wS);
  ctx.font = `${W_BRAND} 30px ${DISPLAY}`;
  ctx.fillStyle = c.ink; ctx.fillText(brandA, bx, fy); bx += wA;
  ctx.fillStyle = c.accent; ctx.fillText(brandB, bx, fy); bx += wB;
  ctx.font = `${W_TEXT} 20px ${TEXT}`; ctx.fillStyle = c.mute; ctx.fillText(site, bx, fy);

  const leftW = W - (wA + wB + wS) - 32;
  const meta = `${spec.sample} · ${spec.date}`;
  const m = fit(ctx, meta, (p) => `${W_TEXT} ${p}px ${TEXT}`, [20, 18, 16], leftW, 2);
  ctx.font = `${W_TEXT} ${m.px}px ${TEXT}`; ctx.fillStyle = c.mute;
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
