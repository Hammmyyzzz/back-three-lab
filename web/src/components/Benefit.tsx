import { useState } from "react";
import type { FormatClub, FormatCountry, FormatEffect, PlayerAll } from "../types";
import { NAT } from "../data";
import { Bars } from "./Bars";
import { Dumbbell, Figure } from "./charts";
import { SortHeaders, useSort, type Column } from "./sortable";
import { Scroll } from "./Scroll";

const signed = (v: number, d = 2) => `${v > 0 ? "+" : ""}${v.toFixed(d)}`;
const COUNTRY_COLUMNS: Column<FormatCountry>[] = [
  { key: "country", label: "Country", value: (c) => NAT[c.country] ?? c.country, className: "pin" },
  { key: "old", label: "Old", value: (c) => c.old_ppg, numeric: true },
  { key: "new", label: "New", value: (c) => c.new_ppg, numeric: true },
  { key: "change", label: "Change", value: (c) => c.change, numeric: true },
  { key: "clubs", label: "Clubs a season", value: (c) => c.new_clubs_per_season, numeric: true, className: "hide-s" },
];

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

  const era: [string, string][] = [
    [nw.goals_pg.toFixed(2), `goals per match in the league phase, vs ${o.goals_pg.toFixed(2)} in the old group stage`],
    [`${nw.draw_pct.toFixed(1)}%`, `draws, vs ${o.draw_pct.toFixed(1)}% before (${signed(nw.draw_pct - o.draw_pct, 1)} percentage points)`],
    [`${nw.big_wins_pct.toFixed(1)}%`, `matches won by 3+ goals, vs ${o.big_wins_pct.toFixed(1)}%`],
    [`${nw.home_win_pct.toFixed(1)}%`, `home wins, vs ${o.home_win_pct.toFixed(1)}%`],
  ];

  return (
    <section>
      <p className="kicker">Who benefits</p>
      <h1>{top && bot ? `${top.team} gained most from the new format; ${bot.team} lost most` : "Who benefits from the new format"}</h1>
      {top && bot && (
        <p className="lede">
          {depth
            ? `Average round reached per season. ${top.team} went from ${top.a.toFixed(1)} to ${top.b.toFixed(1)}; ${bot.team} from ${bot.a.toFixed(1)} to ${bot.b.toFixed(1)}. Completed seasons only.`
            : `Points per Champions League match. ${top.team} rose from ${top.a.toFixed(2)} to ${top.b.toFixed(2)}, while ${bot.team} fell from ${bot.a.toFixed(2)} to ${bot.b.toFixed(2)}. More games against a wider spread of opponents rewards depth and punishes slow starts.`}
        </p>
      )}
      <div className="era">
        {era.map(([b, l]) => <div key={l}><b>{b}</b><small>{l}</small></div>)}
      </div>

      <h2 className="section-rule gap">Clubs: {depth ? "rounds reached" : "points per match"}, old format → new format</h2>
      <div className="controls">
        <button className="chip" aria-pressed={!depth} onClick={() => setDepth(false)}>Points per match</button>
        <button className="chip" aria-pressed={depth} onClick={() => setDepth(true)}>Rounds reached</button>
      </div>
      <Figure caption={<>Each row is a club with 12+ matches in both formats. Hollow dot: old format, 2021/22 to 2023/24. Solid dot: new format, from 2024/25. Clubs that improved are in blue and clubs that declined in orange; the change column gives the difference.</>}>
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
          <p className="lede">Points per match for each country’s clubs, old format against new.</p>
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
          {scorers[0] && <p className="lede">Eight league games instead of six means more chances: {scorers[0].player} has at least {scorers[0].goals} Champions League goals across the three new-format seasons.</p>}
          <Bars items={scorers.map((p) => ({ key: p.id, id: p.id, player: p.player, club: p.club, value: p.goals }))} metric="Goals" />
        </div>
      </div>
      <p className="note">The old format (32 clubs, six group games) is used here only as a comparison baseline; every other stat in the app is new-format only. Clubs need 12+ matches in each era. Rounds reached count a league-phase or play-off exit and an old group-stage exit the same, as “out before the last 16”.</p>
    </section>
  );
}
