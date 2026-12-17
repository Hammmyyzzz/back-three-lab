import { useMemo, useState, type PointerEvent } from "react";
import { fmtDate, num, teamHref } from "../data";
import type { Season } from "../types";
import { useWidth, ticks, Figure } from "./charts";
import { Club, Info } from "./ui";

type Hist = Record<string, [number, number][]>;
const LIVE: Season = "2026/27";
const LABELLED = 6;   // clubs named at the line ends: the top of the field by current rating
const GAP = 16;       // least vertical space between two end labels

/** A club's rating after match i: its latest rating at or before i, or null outside the matches it played. */
function at(h: [number, number][], i: number): number | null {
  if (!h.length || i < h[0][0] || i > h[h.length - 1][0]) return null;
  let lo = 0, hi = h.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (h[mid][0] <= i) lo = mid; else hi = mid - 1; }
  return h[lo][1];
}

/**
 * The rating race: every club's Elo after each new-format match on one chart (ported from the prototype's header
 * figure). Every club is a thin muted line; the top six still playing this season are named at their line ends; the
 * chosen club is yellow. Hovering finds the nearest club's line (cyan) with its rating and the date; a click or tap
 * makes it the chosen club. The list under the chart is the same data as a table.
 */
export function RatingRace({ history, dates, seasonStarts }: {
  history: Hist; dates: string[]; seasonStarts: Record<Season, number>;
}) {
  const total = dates.length;
  const liveFrom = seasonStarts[LIVE] ?? 0;
  // Latest rating of every club, best first; "active" clubs have played this season.
  const latest = useMemo(() => Object.entries(history)
    .filter(([, h]) => h.length)
    .map(([team, h]) => ({ team, elo: Math.round(h[h.length - 1][1]), last: h[h.length - 1][0], active: h[h.length - 1][0] >= liveFrom }))
    .sort((a, b) => b.elo - a.elo || a.team.localeCompare(b.team)), [history, liveFrom]);
  const leader = latest.find((r) => r.active)?.team ?? latest[0]?.team ?? "";
  const [picked, setPicked] = useState(leader);
  const [hover, setHover] = useState<{ i: number; team: string } | null>(null);
  const [showAll, setShowAll] = useState(false);

  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width < 560;
  const height = narrow ? 320 : 420, top = 24, bottom = 40, left = 48, right = narrow ? 104 : 150;
  const vals = Object.values(history).flatMap((h) => h.map(([, e]) => e));
  const t = ticks(Math.min(...vals), Math.max(...vals), 5);
  const lo = t.values[0] - t.step / 2, hi = t.values[t.values.length - 1] + t.step / 2;
  const plotW = width - left - right;
  const x = (i: number) => left + (i / Math.max(1, total - 1)) * plotW;
  const y = (e: number) => top + (1 - (e - lo) / (hi - lo)) * (height - top - bottom);
  const path = (h: [number, number][]) => h.map(([i, e], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(e).toFixed(1)}`).join("");
  const seasons = (Object.entries(seasonStarts) as [Season, number][]).sort((a, b) => a[1] - b[1]);

  // End labels: the top active clubs plus the chosen one, pushed apart so none overlap, then kept inside the plot.
  const ends = latest.filter((r) => r.active).slice(0, LABELLED);
  if (picked && !ends.some((r) => r.team === picked)) { const p = latest.find((r) => r.team === picked); if (p) ends.push(p); }
  const labels = ends.map((r) => ({ ...r, ly: y(r.elo) })).sort((a, b) => a.ly - b.ly);
  for (let k = 1; k < labels.length; k++) if (labels[k].ly - labels[k - 1].ly < GAP) labels[k].ly = labels[k - 1].ly + GAP;
  const over = labels.length ? labels[labels.length - 1].ly - (height - bottom) : 0;
  if (over > 0) labels.forEach((l) => { l.ly -= over; });
  const short = (team: string) => (narrow && team.length > 11 ? team.split(" ")[0] : team);

  // Hover: the match under the pointer, then the club whose line is nearest it there.
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left, py = e.clientY - box.top;
    if (px < left || px > width - right) { setHover(null); return; }
    const i = Math.round(((px - left) / plotW) * (total - 1));
    let best: string | null = null, dist = Infinity;
    for (const [team, h] of Object.entries(history)) {
      const v = at(h, i);
      if (v == null) continue;
      const d = Math.abs(y(v) - py);
      if (d < dist) { dist = d; best = team; }
    }
    setHover(best && dist < 24 ? { i, team: best } : { i, team: "" });
  };
  const hv = hover?.team ? at(history[hover.team], hover.i) : null;
  const pv = hover ? at(history[picked] ?? [], hover.i) : null;
  const order = (team: string) => (team === picked ? 2 : hover?.team === team ? 1 : 0);
  const drawn = Object.entries(history).sort((a, b) => order(a[0]) - order(b[0]));
  const mine = latest.find((r) => r.team === picked);
  const rows = showAll ? latest : latest.filter((r) => r.active);

  return (
    <section className="race">
      <h2 className="section-rule head-row">The rating race
        <Info label="About the rating race">Elo rating after each match of the 36-team format, league phase and knockouts. Every club starts at 1500; a win moves the rating more against a stronger side and by a bigger margin. Lines stop when a club is out. The same ratings feed the performance index and the Predictor.</Info></h2>
      <div className="controls">
        <label className="small" htmlFor="race-club">Club</label>
        <select id="race-club" value={picked} onChange={(e) => setPicked(e.target.value)}>
          {latest.map((r) => <option key={r.team} value={r.team}>{r.team} ({num(r.elo)}{r.active ? "" : ", out"})</option>)}
        </select>
      </div>
      <Figure caption={<>
        {mine && <span><Club team={picked} /> {mine.active ? "now" : `last rated ${fmtDate(dates[mine.last])} at`} {num(mine.elo)}.</span>}
        <span>Hover or tap a line to find a club; select it to follow it.</span>
      </>}>
        <div ref={ref} className="race-plot">
          <svg className="chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
            aria-label={`Elo rating of every club after each match since September 2024. ${latest.filter((r) => r.active).slice(0, 3).map((r) => `${r.team} ${r.elo}`).join(", ")} lead.`}
            onPointerMove={onMove} onPointerLeave={() => setHover(null)}
            onClick={() => { if (hover?.team) setPicked(hover.team); }}
            style={{ touchAction: "pan-y", cursor: hover?.team ? "pointer" : undefined }}>
            {t.values.map((v) => (
              <g key={v}>
                <line className="grid" x1={left} x2={width - right} y1={y(v)} y2={y(v)} />
                <text x={left - 8} y={y(v) + 4.5} textAnchor="end">{num(v)}</text>
              </g>
            ))}
            <text className="axis-title" x={left} y={top - 6} textAnchor="start">Elo rating</text>
            {seasons.map(([s, i], k) => {
              const end = k + 1 < seasons.length ? seasons[k + 1][1] : total;
              return (
                <g key={s}>
                  {k > 0 && <line className="baseline" x1={x(i)} x2={x(i)} y1={top} y2={height - bottom} strokeDasharray="2 3" />}
                  <text x={(x(i) + x(end - 1)) / 2} y={height - bottom + 20} textAnchor="middle">
                    {narrow ? s.slice(2) : s}{s === LIVE && !narrow ? " so far" : ""}
                  </text>
                </g>
              );
            })}
            {drawn.map(([team, h]) => {
              const cls = team === picked ? "accent" : team === hover?.team ? "support" : "muted-line";
              return <path key={team} d={path(h)} fill="none" className={cls} strokeWidth={cls === "muted-line" ? 1 : cls === "accent" ? 3 : 2}
                strokeLinejoin="round" opacity={cls === "muted-line" ? 0.7 : 1} />;
            })}
            {labels.map((l) => {
              const last = history[l.team][history[l.team].length - 1];
              return (
                <g key={l.team}>
                  <circle className={l.team === picked ? "accent" : "rise"} cx={x(last[0])} cy={y(last[1])} r={l.team === picked ? 4.5 : 3} />
                  <a href={teamHref(l.team)}>
                    <text className={`halo ${l.team === picked ? "accent" : "lab"}`} x={width - right + 10} y={l.ly + 4.5}>
                      {short(l.team)} {num(l.elo)}
                    </text>
                  </a>
                </g>
              );
            })}
            {hover && (
              <g pointerEvents="none">
                <line className="axis-line" x1={x(hover.i)} x2={x(hover.i)} y1={top} y2={height - bottom} />
                {pv != null && <circle className="accent" cx={x(hover.i)} cy={y(pv)} r={4} />}
                {hv != null && hover.team !== picked && <circle className="support" cx={x(hover.i)} cy={y(hv)} r={4} />}
              </g>
            )}
          </svg>
          {hover && (
            <div className="race-tip" role="status" style={{ left: Math.min(x(hover.i) + 12, width - 200), top: top }}>
              <div className="race-tip-date">{fmtDate(dates[hover.i])}</div>
              {pv != null && <div><span className="race-key accent" />{picked} <b>{num(Math.round(pv))}</b></div>}
              {hv != null && hover.team !== picked && <div><span className="race-key support" />{hover.team} <b>{num(Math.round(hv))}</b></div>}
            </div>
          )}
        </div>
      </Figure>
      <details className="fold race-list">
        <summary>Every club's rating, as a list</summary>
        <div className="controls">
          <button type="button" className="chip" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? "Only clubs in 2026/27" : "Include clubs not in 2026/27"}
          </button>
        </div>
        <table>
          <thead><tr><th className="n" scope="col">#</th><th scope="col">Club</th><th className="n" scope="col">Elo</th><th className="n" scope="col">Last match</th></tr></thead>
          <tbody>
            {rows.map((r, k) => (
              <tr key={r.team}>
                <td className="n">{k + 1}</td>
                <td><Club team={r.team} /></td>
                <td className="n">{num(r.elo)}</td>
                <td className="n">{fmtDate(dates[r.last])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
