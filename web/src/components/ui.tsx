import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { fullName, teamHref } from "../data";

/** A club's key in the kit tokens: "Atlético Madrid" -> "atletico-madrid" (--kit-atletico-madrid in styles.css). */
export const kitSlug = (team: string) =>
  team.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The two kit-colour custom properties for a club; a club without kit tokens gets the neutral chart colour. */
export const kitVars = (team: string): CSSProperties => {
  const s = kitSlug(team);
  return { "--k1": `var(--kit-${s}, var(--faint))`, "--k2": `var(--kit-${s}-2, var(--faint))` } as CSSProperties;
};

/** A small chip in the club's kit colours (colours only, never a badge). */
export function Kit({ team }: { team: string }) {
  return <i className="kit" aria-hidden="true" style={kitVars(team)} />;
}

/** A club's name with its kit chip, linked to its report unless `link` is false. */
export function Club({ team, link = true, label }: { team: string; link?: boolean; label?: ReactNode }) {
  return (
    <span className="club" title={fullName(team) !== team ? fullName(team) : undefined}>
      <Kit team={team} />{link ? <a href={teamHref(team)}>{label ?? team}</a> : (label ?? team)}</span>
  );
}

/**
 * A small "i" that opens a note: explanations, ranges and method notes live here instead of in the page text.
 * Opens on hover (mouse), tap or keyboard; closes on a tap elsewhere or Escape. The note stays in the page for
 * screen readers (described by the button).
 */
export function Info({ children, label = "About this", end = false }: { children: ReactNode; label?: string; end?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useRef(`tip-${Math.random().toString(36).slice(2, 9)}`).current;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span className={`info${open ? " open" : ""}${end ? " end" : ""}`} ref={ref}>
      <button type="button" className="info-btn" aria-label={label} aria-expanded={open} aria-describedby={id} onClick={() => setOpen(!open)}>i</button>
      <span className="tip" role="tooltip" id={id}>{children}</span>
    </span>
  );
}

/** Tier 1-5 on the site's one low-to-high scale, for a 0-100 percentile or rating. */
export const tier = (v: number) => (v >= 80 ? 5 : v >= 60 ? 4 : v >= 40 ? 3 : v >= 20 ? 2 : 1);

/** A percentile or rating as a colour-coded chip (the same scale on every page). */
export function Rk({ v, children, title }: { v: number | null | undefined; children?: ReactNode; title?: string }) {
  if (v == null) return <>{children ?? "–"}</>;
  return <span className={`rk t${tier(v)}`} title={title}>{children ?? Math.round(v)}</span>;
}

/** Heatmap cell props for a probability (0-1). The ramp skips the middle shades (41-65%), where neither dark nor
 *  light text reaches 4.5:1 in both themes: chances under 60% get a light cell with dark text (0-40%), 60% and over a
 *  dark cell with light text (66-88%). */
export function heat(p: number, extra = "") {
  const q = Math.max(0, Math.min(1, p));
  const hot = q >= 0.6;
  const k = Math.round(hot ? 66 + (q - 0.6) / 0.4 * 22 : q / 0.6 * 40);
  return { className: `${extra} heat${hot ? " hot" : ""}`.trim(), style: { "--heat": `${k}%` } as CSSProperties };
}

/** The page's shape while its data loads. */
export function Skeleton({ rows = 0 }: { rows?: number }) {
  return (
    <div className="skel" aria-busy="true" aria-label="Loading">
      <i className="s-h" /><i className="s-l" /><i className="s-l" />
      {rows ? Array.from({ length: rows }, (_, k) => <i key={k} className="s-r" />) : <i className="s-c" />}
    </div>
  );
}

type Theme = "dark" | "light";
const readTheme = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** Dark (the default) or light; saved in localStorage and set before first paint by public/theme.js. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("btl-theme", theme); } catch { /* storage blocked: the choice lasts this visit */ }
  }, [theme]);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="theme-toggle" onClick={() => setTheme(next)} aria-label={`Switch to the ${next} theme`}>
      <i aria-hidden="true" />{theme === "dark" ? "Light" : "Dark"}
    </button>
  );
}

/** A play icon for highlight links. */
export function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true"><circle className="play-bg" cx="10" cy="10" r="8.5" /><path className="play" d="M8 6.2v7.6l6-3.8z" /></svg>
  );
}

/** The page's one huge number with a short label (and an optional note). */
export function HeroNum({ value, label, info, tone = "ink" }: { value: ReactNode; label: ReactNode; info?: ReactNode; tone?: "accent" | "ink" }) {
  return (
    <div className={`hero-num ${tone}`}>
      <b>{value}</b>
      <span>{label}{info && <Info label="About this number" end>{info}</Info>}</span>
    </div>
  );
}

/** Headline block with the hero number beside it (under it on a phone). */
export function PageHead({ children, num }: { children: ReactNode; num?: ReactNode }) {
  return <div className={`page-head${num ? "" : " solo"}`}><div>{children}</div>{num}</div>;
}
