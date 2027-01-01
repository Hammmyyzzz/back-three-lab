import type { PlayerRatings, PosGroup } from "../types";
import { useWidth } from "./charts";
import { GROUP_PLURAL } from "./ratingUtil";

/** Short spoke labels: the rated stats' full names are too long for a chart. A stat not listed uses its full label. */
const SHORT: Record<string, string> = {
  np_goals: "NP goals", shots_on_target: "On target", fouled: "Fouls won", tackles_won: "Tackles won",
  interceptions: "Intercepts", save_pct: "Save %", goals_against: "Goals against", key_passes: "Key passes",
  pass_pct: "Pass %", final_third_passes: "Final-third passes", dribbles: "Dribbles", duels_won: "Duels won",
  aerials_won: "Aerials won", clearances: "Clearances", recoveries: "Recoveries", long_balls_won: "Long balls",
  blocks: "Blocks", dispossessed: "Dispossessed", accurate_crosses: "Crosses", duel_pct: "Duel %", aerial_pct: "Aerial %",
  dribbled_past: "Dribbled past", chances_created: "Chances", big_chances_created: "Big chances",
  team_ga_on: "Team GA", team_sot_on: "Team SoT against", back_pass_pct: "Back-pass %", long_ball_pct: "Long-ball %",
  loss_per_touch: "Lost per touch", dribble_pct: "Dribble %", stop_pct: "Dribblers stopped %",
  shot_acc_pct: "On target %", conv_pct: "Goals per shot", cross_pct: "Cross %", ft_pass_pct: "Final-third share",
};
export const shortLabel = (data: PlayerRatings, k: string) => SHORT[k] ?? data.stats[k]?.label ?? k;

export interface RadarSeries { name: string; pct: Record<string, number | null | undefined>; tone: "a" | "b" }

/** The role's rated stats as spokes, grouped by job, in the order of the jobs. */
export function radarSpokes(data: PlayerRatings, g: PosGroup): { job: string; label: string; stats: string[] }[] {
  const jobs = Object.entries(data.scores?.[g] ?? {});
  if (!jobs.length) return [{ job: "rated", label: "Rated stats", stats: data.features[g] ?? [] }];
  const seen = new Set<string>();
  return jobs.map(([job, d]) => {
    const stats = d.stats.filter((k) => !seen.has(k) && data.stats[k]);
    stats.forEach((k) => seen.add(k));
    return { job, label: d.label, stats };
  }).filter((j) => j.stats.length);
}

/**
 * Percentile radar: each spoke a rated stat of the role, 0 at the centre and 100 (best in the role) at the edge, lower-is-
 * better stats already turned round. Rings at 25, 50 and 75; a fine rule between jobs. Drawn at its real width so the
 * text stays 13px; under 520px the spokes lose their names and the jobs keep theirs (the stat list is under the chart).
 */
export function Radar({ data, g, series, caption }: { data: PlayerRatings; g: PosGroup; series: RadarSeries[]; caption?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(560);
  const spokes = radarSpokes(data, g);
  const keys = spokes.flatMap((s) => s.stats);
  if (keys.length < 3 || !series.length) return null;
  const size = Math.min(w, 620), wide = size >= 520;
  // Labels run out sideways, so the sides need the room; above and below, one line of text is enough.
  const pad = wide ? 96 : 64, R = size / 2 - pad, c = size / 2, vpad = 34, H = 2 * (R + vpad), cy = R + vpad;
  const n = keys.length, step = (2 * Math.PI) / n;
  const ang = (i: number) => -Math.PI / 2 + i * step;
  const at = (i: number, r: number) => [c + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))] as const;
  const val = (s: RadarSeries, k: string) => { const v = s.pct[k]; return v == null ? null : Math.max(0, Math.min(100, v)); };
  // A missing figure is drawn at the centre, and its dot is left out.
  const poly = (s: RadarSeries) => keys.map((k, i) => at(i, (R * (val(s, k) ?? 0)) / 100).map((x) => x.toFixed(1)).join(",")).join(" ");
  // Job boundaries: a rule half a step before each job's first spoke.
  let idx = 0;
  const bounds = spokes.map((s) => { const first = idx; idx += s.stats.length; return { ...s, first, last: idx - 1 }; });
  const anchor = (i: number) => { const x = Math.cos(ang(i)); return Math.abs(x) < 0.2 ? "middle" : x > 0 ? "start" : "end"; };
  const names = series.map((s) => s.name).join(" and ");
  const desc = `${names}: percentile among ${GROUP_PLURAL[g]} on ${n} rated stats. ` +
    keys.map((k) => `${data.stats[k]?.label ?? k} ${series.map((s) => { const v = val(s, k); return v == null ? "no figure" : Math.round(v); }).join(" v ")}`).join("; ") + ".";
  return (
    <figure className="radar" ref={ref}>
      <svg className="chart fixed" width={size} height={H} viewBox={`0 0 ${size} ${H}`} role="img" aria-label={desc}>
        {[25, 50, 75, 100].map((r) => (
          <polygon key={r} className={r === 100 ? "baseline radar-ring" : "grid radar-ring"}
            points={keys.map((_, i) => at(i, (R * r) / 100).map((x) => x.toFixed(1)).join(",")).join(" ")} />
        ))}
        {keys.map((k, i) => { const [x, y] = at(i, R); return <line key={k} className="grid" x1={c} y1={cy} x2={x} y2={y} />; })}
        {bounds.length > 1 && bounds.map((b) => {
          const a = ang(b.first) - step / 2, [x, y] = [c + R * Math.cos(a), cy + R * Math.sin(a)];
          return <line key={`b-${b.job}`} className="axis-line" x1={c} y1={cy} x2={x} y2={y} />;
        })}
        <text className="radar-tick" x={c + 3} y={cy - R / 2 - 3}>50</text>
        {series.map((s) => (
          <g key={s.name + s.tone} className={`radar-series ${s.tone === "a" ? "accent" : "support"}`}>
            <polygon points={poly(s)} />
            {keys.map((k, i) => {
              const v = val(s, k);
              if (v == null) return null;
              const [x, y] = at(i, (R * v) / 100);
              return <circle key={k} cx={x} cy={y} r={3.5}><title>{`${s.name}, ${data.stats[k]?.label ?? k}: ${Math.round(v)} of 100`}</title></circle>;
            })}
          </g>
        ))}
        {wide ? keys.map((k, i) => {
          const [x, y] = at(i, R + 12);
          return <text key={k} className="lab halo" x={x} y={y} dy="0.35em" textAnchor={anchor(i)}>{shortLabel(data, k)}</text>;
        }) : bounds.map((b) => {
          const mid = (b.first + b.last) / 2, [x, y] = at(mid, R + 14);
          return <text key={b.job} className="axis-title halo" x={x} y={y} dy="0.35em" textAnchor={anchor(mid)}>{b.label}</text>;
        })}
      </svg>
      <figcaption className="note">
        {series.length > 1 && <span className="radar-key">{series.map((s) => <span key={s.tone} className={`key-${s.tone}`}>{s.name}</span>)}</span>}
        {caption ?? `Out of 100 among ${GROUP_PLURAL[g]}: the edge is the best in the role, the middle ring the average.`}
        {" "}Adjusted for opponents and possession as in the rating, so a spoke can differ from the raw per-90 place in the table.
        {wide && bounds.length > 1 && <> Jobs clockwise from the top: {bounds.map((b) => b.label).join(", ")}.</>}
      </figcaption>
    </figure>
  );
}
