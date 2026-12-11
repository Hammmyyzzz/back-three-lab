import { useEffect, useRef, useState } from "react";
import type { FormatClub, FormatCountry, FormatEffect, PlayerAll } from "../types";
import { NAT } from "../data";
import { Bars } from "./Bars";
import { Dumbbell, Figure } from "./charts";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";
import { HeroNum, Info, PageHead } from "./ui";

const signed = (v: number, d = 2) => `${v > 0 ? "+" : ""}${v.toFixed(d)}`;
const COUNTRY_COLUMNS: Column<FormatCountry>[] = [
  { key: "country", label: "Country", value: (c) => NAT[c.country] ?? c.country, className: "pin" },
  { key: "old", label: "Old", value: (c) => c.old_ppg, numeric: true },
  { key: "new", label: "New", value: (c) => c.new_ppg, numeric: true },
  { key: "change", label: "Change", value: (c) => c.change, numeric: true },
  { key: "clubs", label: "Clubs a season", value: (c) => c.new_clubs_per_season, numeric: true, className: "hide-s" },
];

interface EraRow { label: string; old: number; now: number; fmt: (v: number) => string; note?: string }

/** The four format-wide figures as paired bars: the old format alone, then the new one beside it. */
function EraBars({ rows, showNew }: { rows: EraRow[]; showNew: boolean }) {
  return (
    <div className="era-bars" role="table" aria-label="Old format against the new">
      {rows.map((r) => {
        const max = Math.max(r.old, r.now) * 1.08 || 1;
        return (
          <div className="era-row" role="row" key={r.label}>
            <span className="era-lab" role="rowheader">{r.label}{r.note && <small> {r.note}</small>}</span>
            <span className="era-track" role="cell"><i className="was" style={{ width: `${(100 * r.old) / max}%` }} /><b className="num">{r.fmt(r.old)}</b></span>
            <span className={`era-track${showNew ? "" : " off"}`} role="cell"><i className="now" style={{ width: `${(100 * (showNew ? r.now : 0)) / max}%` }} /><b className="num">{showNew ? r.fmt(r.now) : ""}</b></span>
          </div>
        );
      })}
      <p className="keyline"><span><i className="was-k" />Old format</span>{showNew && <span><i className="now-k" />New format</span>}</p>
    </div>
  );
}

/**
 * Scroll story (this page only): old format, new format, biggest winners, biggest losers. On a wide screen the chart
 * sticks beside the steps and follows the step in the middle of the screen; on a phone each step carries its own chart.
 * Nothing takes over the scroll.
 */
function Story({ steps }: { steps: { title: string; text: React.ReactNode; chart: React.ReactNode }[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
    }), { rootMargin: "-45% 0px -45% 0px" });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [steps.length]);
  return (
    <div className="story">
      <div className="story-steps">
        {steps.map((s, i) => (
          <div key={s.title} className={`story-step${i === active ? " active" : ""}`} data-step={i} ref={(el) => { refs.current[i] = el; }}>
            <p className="story-n num">{i + 1}/{steps.length}</p>
            <h2>{s.title}</h2>
            <p className="story-text">{s.text}</p>
            <div className="story-inline">{s.chart}</div>
          </div>
        ))}
      </div>
      <div className="story-chart" aria-hidden="true"><div className="swap" key={active}>{steps[active].chart}</div></div>
    </div>
  );
}

export function Benefit({ effect, players }: { effect: FormatEffect; players: PlayerAll[] }) {
  const [depth, setDepth] = useState(false);
  const countries = useSort(effect.countries, COUNTRY_COLUMNS, "change");
  const o = effect.old_group, nw = effect.new_league;
  const val = (c: FormatClub): [number | null, number | null] => (depth ? [c.old_depth, c.new_depth] : [c.old_ppg, c.new_ppg]);
  const rows = effect.clubs
    .filter((c) => c.old_matches >= 12 && c.new_matches >= 12)
    .flatMap((c) => { const [a, b] = val(c); return a != null && b != null ? [{ ...c, a, b, d: b - a }] : []; })
    .sort((x, y) => y.d - x.d);
  const top = rows[0], bot = rows[rows.length - 1];
  const scorers = players.slice().sort((a, b) => b.goals - a.goals).slice(0, 8);

  const p1 = (v: number) => `${v.toFixed(1)}%`;
  const era: EraRow[] = [
    { label: "Goals a game", old: o.goals_pg, now: nw.goals_pg, fmt: (v) => v.toFixed(2) },
    { label: "Draws", old: o.draw_pct, now: nw.draw_pct, fmt: p1, note: `(${signed(nw.draw_pct - o.draw_pct, 1)} pts)` },
    { label: "Won by 3+", old: o.big_wins_pct, now: nw.big_wins_pct, fmt: p1 },
    { label: "Home wins", old: o.home_win_pct, now: nw.home_win_pct, fmt: p1 },
  ];
  // The story always uses points per match, whatever the full chart below shows.
  const ppg = effect.clubs.filter((c) => c.old_matches >= 12 && c.new_matches >= 12)
    .map((c) => ({ ...c, d: c.new_ppg - c.old_ppg })).sort((x, y) => y.d - x.d);
  const risers = ppg.slice(0, 6), fallers = ppg.slice(-6).reverse();
  const club = (c: (typeof ppg)[number]) => ({ key: c.team, label: c.team, a: c.old_ppg, b: c.new_ppg, link: true });
  const dumb = (list: typeof ppg) => (
    <Dumbbell rows={list.map(club)} fmt={(v) => v.toFixed(2)} axisTitle="Points per match" mode="direction"
      oldLabel="Old" newLabel="New" changeFmt={(d) => `${d >= 0 ? "+" : ""}${d.toFixed(2)}`} />
  );
  const steps = [
    { title: "The old format", text: <>32 clubs, six group games, 2021/22 to 2023/24.</>, chart: <EraBars rows={era} showNew={false} /> },
    { title: "The new format", text: <>36 clubs, eight league games, one table.</>, chart: <EraBars rows={era} showNew /> },
    { title: "Biggest winners", text: <>{risers[0]?.team} lead the risers.</>, chart: dumb(risers) },
    { title: "Biggest losers", text: <>{fallers[0]?.team} fell furthest.</>, chart: dumb(fallers) },
  ];

  return (
    <section>
      <PageHead num={top && !depth && <HeroNum value={signed(top.d)} label={`${top.team}, points a game`} />}>
      <h1>{top && bot ? `${top.team} gained most; ${bot.team} lost most` : "Who benefits from the new format"}</h1>
      {top && bot && (
        <p className="lede head-row">
          Old format (2021/22–2023/24) v the 36-team format. League phase v old group stage.
          <Info label="About this comparison">{depth
            ? `Average round reached per season. ${top.team} went from ${top.a.toFixed(1)} to ${top.b.toFixed(1)}; ${bot.team} from ${bot.a.toFixed(1)} to ${bot.b.toFixed(1)}. Completed seasons only.`
            : `Points per Champions League match. ${top.team} rose from ${top.a.toFixed(2)} to ${top.b.toFixed(2)}, while ${bot.team} fell from ${bot.a.toFixed(2)} to ${bot.b.toFixed(2)}. More games against a wider spread of opponents rewards depth and punishes slow starts.`}</Info>
        </p>
      )}
      </PageHead>
      <Story steps={steps} />

      <h2 className="section-rule gap">Every club: {depth ? "rounds reached" : "points per match"}</h2>
      <div className="controls">
        <button className="chip" aria-pressed={!depth} onClick={() => setDepth(false)}>Points per match</button>
        <button className="chip" aria-pressed={depth} onClick={() => setDepth(true)}>Rounds reached</button>
      </div>
      <Figure caption={<>Hollow: old format. Solid: new. Risers yellow, fallers cyan. Clubs with 12+ matches in both.</>}>
        <Dumbbell
          rows={rows.map((c) => ({ key: c.team, label: c.team, a: c.a, b: c.b, link: true }))}
          fmt={(v) => v.toFixed(depth ? 1 : 2)}
          axisTitle={depth ? "Average round reached per season" : "Points per match"}
          mode="direction" oldLabel="Old format" newLabel="New format"
          changeFmt={(d) => `${d >= 0 ? "+" : ""}${d.toFixed(2)}`}
        />
      </Figure>

      <div className="two gap">
        <div>
          <h2 className="section-rule">Countries</h2>
          <p className="caption">Points per match, old v new.</p>
          <Scroll>
            <table>
              <thead><tr><SortHeaders columns={COUNTRY_COLUMNS} {...countries} /></tr></thead>
              <tbody>
                {countries.sorted.map((c) => (
                  <tr key={c.country}>
                    <td className="team pin">{NAT[c.country] ?? c.country}</td>
                    <td className="n">{c.old_ppg.toFixed(2)}</td>
                    <td className="n">{c.new_ppg.toFixed(2)}</td>
                    <td className={`n strong ${c.change >= 0 ? "up2" : "dn2"}`}>{signed(c.change)}</td>
                    <td className="n hide-s">{c.old_clubs_per_season} → {c.new_clubs_per_season}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </div>
        <div>
          <h2 className="section-rule">Players</h2>
          {scorers[0] && <p className="caption">Goals, three new-format seasons: eight league games, not six. Totals are “at least”.</p>}
          <Bars items={scorers.map((p) => ({ key: p.id, id: p.id, player: p.player, club: p.club, value: p.goals }))} metric="Goals" />
        </div>
      </div>
      <p className="note head-row"><span>The old format is a baseline here only; everything else is new-format.</span>
        <Info label="About the baseline">The old format (32 clubs, six group games) is used here only as a comparison baseline; every other stat in the app is new-format only. Clubs need 12+ matches in each era. Rounds reached count a league-phase or play-off exit and an old group-stage exit the same, as “out before the last 16”.</Info></p>
    </section>
  );
}
