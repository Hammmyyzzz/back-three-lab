import { useState } from "react";
import type { FormatClub, FormatCountry, FormatEffect, PlayerAll } from "../types";
import { Bars } from "./Bars";
import { SortHeaders, useSort, type Column } from "./sortable";

const NAT: Record<string, string> = {
  ENG: "England", ESP: "Spain", GER: "Germany", ITA: "Italy", FRA: "France", POR: "Portugal", NED: "Netherlands",
  BEL: "Belgium", SCO: "Scotland", AUT: "Austria", SUI: "Switzerland", CZE: "Czechia", CRO: "Croatia", SRB: "Serbia",
  SVK: "Slovakia", UKR: "Ukraine", MCO: "Monaco", TUR: "Türkiye", NOR: "Norway", GRE: "Greece", DEN: "Denmark",
  KAZ: "Kazakhstan", AZE: "Azerbaijan", CYP: "Cyprus",
};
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
  const all = rows.flatMap((r) => [r.a, r.b]);
  const lo = Math.min(...all), hi = Math.max(...all);
  const X = (v: number) => 4 + (92 * (v - lo)) / (hi - lo || 1);
  const scorers = players.slice().sort((a, b) => b.goals - a.goals).slice(0, 8);

  const era: [string, string][] = [
    [nw.goals_pg.toFixed(2), `goals a match in the league phase, vs ${o.goals_pg.toFixed(2)} in the old group stage`],
    [`${nw.draw_pct}%`, `draws, vs ${o.draw_pct}% before (${signed(nw.draw_pct - o.draw_pct, 1)} pts)`],
    [`${nw.big_wins_pct}%`, `matches won by 3+ goals, vs ${o.big_wins_pct}%`],
    [`${nw.home_win_pct}%`, `home wins, vs ${o.home_win_pct}%`],
  ];

  return (
    <section>
      <h2>{top && bot ? `${top.team} gained most from the new format; ${bot.team} lost most` : "Who benefits from the new format"}</h2>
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

      <h3 className="gap">Clubs: {depth ? "rounds reached" : "points per game"}, old format → new format</h3>
      <div className="controls">
        <button className="chip" aria-pressed={!depth} onClick={() => setDepth(false)}>Points per game</button>
        <button className="chip" aria-pressed={depth} onClick={() => setDepth(true)}>Rounds reached</button>
      </div>
      <div className="legend">
        <span><i className="dot" style={{ background: "var(--faint)" }} />Old format, 2021/22–2023/24</span>
        <span><i className="dot" style={{ background: "var(--green)" }} />New format, better</span>
        <span><i className="dot" style={{ background: "var(--coral)" }} />New format, worse</span>
      </div>
      {rows.map((c) => {
        const good = c.d >= 0, left = Math.min(X(c.a), X(c.b)), width = Math.abs(X(c.b) - X(c.a));
        return (
          <div className="db" key={c.team} title={`${c.team}: ${c.old_matches} old-format matches, ${c.new_matches} new`}>
            <div className="team">{c.team}</div>
            <div className="track" aria-label={`${c.a.toFixed(2)} to ${c.b.toFixed(2)}`}>
              <i style={{ left: `${left}%`, width: `${width}%` }} />
              <b style={{ left: `${X(c.a)}%`, background: "var(--faint)" }} />
              <b style={{ left: `${X(c.b)}%`, background: good ? "var(--green)" : "var(--coral)" }} />
            </div>
            <div className={`v ${good ? "up2" : "dn2"}`}>{good ? "+" : ""}{c.d.toFixed(2)}</div>
          </div>
        );
      })}

      <div className="two gap">
        <div>
          <h3>Countries</h3>
          <p className="lede">Points per game for each country’s clubs, old format against new.</p>
          <div className="scroll">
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
          </div>
        </div>
        <div>
          <h3>Players</h3>
          {scorers[0] && <p className="lede">Eight league games instead of six means more chances: {scorers[0].player} has at least {scorers[0].goals} Champions League goals across the three new-format seasons.</p>}
          <Bars items={scorers.map((p) => ({ key: p.player, player: p.player, club: p.club, value: p.goals }))} />
        </div>
      </div>
      <p className="note">The old format (32 clubs, six group games) is used here only as a comparison baseline; every other stat in the app is new-format only. Clubs need 12+ matches in each era. Rounds reached count a league-phase or play-off exit and an old group-stage exit the same, as “out before the last 16”.</p>
    </section>
  );
}
