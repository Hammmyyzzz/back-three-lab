import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { num, teamHref } from "../data";
import { kitVars } from "./ui";

/** Width of a container in CSS pixels, so charts are drawn at their real size and
 *  their text stays at 13px on a phone instead of being scaled down. */
export function useWidth<T extends HTMLElement>(fallback = 800) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setW(Math.max(280, Math.round(el.getBoundingClientRect().width)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** About five round tick values covering [lo, hi]. */
export function ticks(lo: number, hi: number, target = 5) {
  const span = hi - lo || 1;
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= target + 1) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return { values: out, step };
}

const href = teamHref;

export interface DumbbellRow { key: string; label: string; a: number; b: number; link?: boolean }

/**
 * Old-against-new dot plot: one row per club, a hollow dot for the old value and a solid one
 * for the new. mode "highlight" colours only the named rows (rest muted); mode "direction"
 * colours each new dot by whether it went up (accent) or down (support).
 */
export function Dumbbell({ rows, fmt, axisTitle, mode, highlight = {}, labelled, oldLabel, newLabel, changeFmt, gapAfter, tickValues, tickFmt }: {
  rows: DumbbellRow[]; fmt: (v: number) => string; axisTitle: string;
  mode: "highlight" | "direction"; highlight?: Record<string, "accent" | "support" | "rise">;
  /** Rows whose two values are written beside the dots (highlight mode); default: every highlighted row. */
  labelled?: string[];
  oldLabel: string; newLabel: string; changeFmt: (d: number) => string;
  /** Leave a small gap after this row index, to separate two groups (e.g. top and bottom of a ranking). */
  gapAfter?: number;
  /** Fixed axis ticks instead of computed ones, and how to write them. */
  tickValues?: number[]; tickFmt?: (v: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width < 560;
  const labelW = narrow ? 104 : 150, changeW = narrow ? 42 : 64, rowH = 28, top = 34, bottom = 46;
  // Highlight mode writes values beside the highlighted dots, so leave room for them either side.
  const pad = mode === "highlight" && !narrow ? 40 : 0;
  const plotL = labelW + 18 + pad, plotR = width - changeW - 10 - pad;
  const all = rows.flatMap((r) => [r.a, r.b]);
  const t = tickValues ? { values: tickValues } : ticks(Math.min(...all), Math.max(...all), narrow ? 4 : 6);
  const lo = Math.min(t.values[0], ...all), hi = Math.max(t.values[t.values.length - 1], ...all);
  const x = (v: number) => plotL + ((v - lo) / (hi - lo || 1)) * (plotR - plotL);
  const gap = gapAfter != null && gapAfter < rows.length - 1 ? 22 : 0;
  const rowY = (i: number) => top + i * rowH + rowH / 2 + (gapAfter != null && i > gapAfter ? gap : 0);
  const height = top + rows.length * rowH + gap + bottom;
  const axisY = height - bottom + 4;
  const show = new Set(labelled ?? Object.keys(highlight));
  const tone = (r: DumbbellRow) => (mode === "direction" ? (r.b >= r.a ? "rise" : "support") : highlight[r.key]);

  return (
    <div ref={ref}>
      <svg className="chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`${axisTitle}: ${rows.map((r) => `${r.label} ${fmt(r.a)} to ${fmt(r.b)}`).join("; ")}`}>
        {t.values.map((v) => (
          <g key={v}>
            <line className="grid" x1={x(v)} x2={x(v)} y1={top - 8} y2={axisY} />
            <line className="axis-line" x1={x(v)} x2={x(v)} y1={axisY} y2={axisY + 5} />
            <text x={x(v)} y={axisY + 20} textAnchor="middle">{(tickFmt ?? fmt)(v)}</text>
          </g>
        ))}
        <line className="axis-line" x1={plotL} x2={plotR} y1={axisY} y2={axisY} />
        <text className="axis-title" x={(plotL + plotR) / 2} y={height - 6} textAnchor="middle">{axisTitle}</text>
        <text className="axis-title" x={width} y={rowY(0) - (narrow ? 26 : 12)} textAnchor="end">Change</text>
        {rows.map((r, i) => {
          const y = rowY(i), c = tone(r), xa = x(r.a), xb = x(r.b), named = !!c && mode === "highlight" && show.has(r.key);
          const label = <text className={`lab${named ? " strong" : ""}`} x={labelW} y={y + 4.5} textAnchor="end">{r.label}</text>;
          return (
            <g key={r.key}>
              {r.link ? <a href={href(r.key)}>{label}</a> : label}
              {r.link && <g style={kitVars(r.key)} aria-hidden="true">
                <rect className="kit-r" x={labelW + 5} y={y - 6} width={8} height={12} rx={1} />
                <rect className="kit-r2" x={labelW + 9} y={y - 6} width={4} height={12} />
              </g>}
              <line className={c ? c : "muted-line"} x1={xa} x2={xb} y1={y} y2={y} strokeWidth={c ? 2.5 : 2} />
              <circle className="old" cx={xa} cy={y} r={5} />
              <circle className={c ?? "faint"} cx={xb} cy={y} r={6} />
              {/* Direct labels: name the two dots on the first row instead of a legend. */}
              {i === 0 && (() => {
                // Each label sits on the outer side of its dot. If the outer one would run into the Change column
                // it turns inward (ending at its dot), and if the two labels would then touch, the inner one moves up a line.
                const charW = 7.2, edge = width - changeW - 6;
                const up = xa < xb, outer = up ? newLabel : oldLabel, xo = up ? xb : xa, xi = up ? xa : xb, inner = up ? oldLabel : newLabel;
                const turn = xo + outer.length * charW > edge;
                const clash = turn && xo + 6 - outer.length * charW < xi + 6;
                const textAt = (text: string, xx: number, anchor: "start" | "end", dy: number, cls?: string) =>
                  <text x={xx} y={y - dy} textAnchor={anchor} className={cls}>{text}</text>;
                const outerEl = turn ? textAt(outer, xo + 6, "end", 12, up ? c : undefined) : textAt(outer, xo, "start", 12, up ? c : undefined);
                const innerEl = textAt(inner, xi, "end", clash ? 26 : 12, up ? undefined : c);
                return <>{outerEl}{innerEl}</>;
              })()}
              {named && !narrow && (
                <>
                  <text x={xa + (xa < xb ? -9 : 9)} y={y + 4.5} textAnchor={xa < xb ? "end" : "start"}>{fmt(r.a)}</text>
                  <text className={c} x={xb + (xa < xb ? 10 : -10)} y={y + 4.5} textAnchor={xa < xb ? "start" : "end"}>{fmt(r.b)}</text>
                </>
              )}
              <text x={width} y={y + 4.5} textAnchor="end" className={c ?? undefined}>{changeFmt(r.b - r.a)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Elo rating over every new-format match: every club as a thin muted line, the chosen club
 * in the accent colour with its current rating labelled at the end.
 */
export function EloChart({ history, team, seasonStarts, total }: {
  history: Record<string, [number, number][]>; team: string;
  seasonStarts: Record<string, number>; total: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width < 560;
  const height = narrow ? 268 : 348, top = 24, bottom = 40, left = 48, right = narrow ? 52 : 70;
  const vals = Object.values(history).flatMap((h) => h.map(([, e]) => e));
  const t = ticks(Math.min(...vals), Math.max(...vals), 5);
  const lo = t.values[0] - t.step / 2, hi = t.values[t.values.length - 1] + t.step / 2;
  const x = (i: number) => left + (i / Math.max(1, total - 1)) * (width - left - right);
  const y = (e: number) => top + (1 - (e - lo) / (hi - lo)) * (height - top - bottom);
  const path = (h: [number, number][]) => h.map(([i, e], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(e).toFixed(1)}`).join("");
  const mine = history[team] ?? [];
  const last = mine[mine.length - 1];
  const seasons = Object.entries(seasonStarts).sort((a, b) => a[1] - b[1]);

  return (
    <div ref={ref}>
      <svg className="chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`${team} Elo rating across the new format${last ? `, now ${num(Math.round(last[1]))}` : ""}`}>
        {t.values.map((v) => (
          <g key={v}>
            <line className="grid" x1={left} x2={width - right} y1={y(v)} y2={y(v)} />
            <text x={left - 8} y={y(v) + 4.5} textAnchor="end">{num(v)}</text>
          </g>
        ))}
        <text className="axis-title" x={left} y={top - 4} textAnchor="start" dy={-2}>Elo rating</text>
        {seasons.map(([s, i], k) => {
          const end = k + 1 < seasons.length ? seasons[k + 1][1] : total;
          return (
            <g key={s}>
              {k > 0 && <line className="baseline" x1={x(i)} x2={x(i)} y1={top} y2={height - bottom} strokeDasharray="2 3" />}
              <text x={(x(i) + x(end - 1)) / 2} y={height - bottom + 20} textAnchor="middle">{s}</text>
            </g>
          );
        })}
        <text className="axis-title" x={(left + width - right) / 2} y={height - 4} textAnchor="middle">Matches in date order, by season</text>
        {Object.entries(history).filter(([t]) => t !== team).map(([t, h]) => (
          <path key={t} d={path(h)} fill="none" className="muted-line" strokeWidth={1} opacity={0.7} />
        ))}
        {mine.length > 0 && <path d={path(mine)} fill="none" className="accent" strokeWidth={3} />}
        {last && (
          <>
            <circle className="accent" cx={x(last[0])} cy={y(last[1])} r={4.5} />
            <text className="accent" x={x(last[0]) + 8} y={y(last[1]) + 4.5}>{num(Math.round(last[1]))}</text>
          </>
        )}
      </svg>
    </div>
  );
}

/** A figure with its caption underneath, the way a newspaper graphic carries a source line. */
export function Figure({ children, caption }: { children: ReactNode; caption: ReactNode }) {
  return <figure style={{ margin: 0 }}>{children}<figcaption className="caption">{caption}</figcaption></figure>;
}
