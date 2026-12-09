import { useEffect, useState } from "react";
import type { PlayerRatings, PosGroup, RatedPlayer } from "../types";
import { clubName, ordinal, playerHref } from "../data";
import { GROUP_ONE, GROUP_PLURAL, compareHref, fmtStat, groupsOf, population } from "./ratingUtil";

/** Pick one player by typing: the list offers every rated player; only an exact name is taken. */
function Picker({ label, value, names, onPick }: { label: string; value: string; names: string[]; onPick: (n: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `pick-${label.replace(/\W/g, "")}`;
  return (
    <label className="picker">
      <span>{label}</span>
      <input list={`${id}-list`} value={text} aria-label={label} autoComplete="off"
        onChange={(e) => { setText(e.target.value); if (names.includes(e.target.value)) onPick(e.target.value); }}
        onBlur={() => setText(value)} />
      <datalist id={`${id}-list`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

function Side({ p, group, setGroup, tone, data }: {
  p: RatedPlayer; group: PosGroup; setGroup: (g: PosGroup) => void; tone: "a" | "b"; data: PlayerRatings;
}) {
  const r = p.groups[group];
  return (
    <div className={`cmp-head ${tone}`}>
      <h2><a href={playerHref(p.player)}>{p.player}</a></h2>
      <p className="muted">{p.clubs.map(clubName).join(", ")} · {p.minutes.toLocaleString()} minutes, {p.seasons.join(", ")}</p>
      <div className="controls tight">
        {groupsOf(p).map((g) => (
          <button key={g} className="chip" aria-pressed={g === group} onClick={() => setGroup(g)}>
            As a {GROUP_ONE[g]}{g === p.main ? "" : " (second role)"}
          </button>
        ))}
      </div>
      <p className="cmp-rating"><b>{r?.rating == null ? "–" : Math.round(r.rating)}</b>
        <span>statistical rating among {population(data, group).length} {GROUP_PLURAL[group]}, 0 to 100</span></p>
    </div>
  );
}

export function Compare({ data, args }: { data: PlayerRatings; args: string[] }) {
  const byName = new Map(data.players.map((p) => [p.player, p]));
  const names = [...byName.keys()].sort((x, y) => x.localeCompare(y));
  const pick = (n: string | undefined, fallback: string) => (n && byName.has(n) ? n : byName.has(fallback) ? fallback : names[0]);
  const [a, setA] = useState(() => pick(args[0], "Vitinha"));
  const [b, setB] = useState(() => pick(args[1], "Declan Rice"));
  const A = byName.get(a)!, B = byName.get(b)!;
  const [ga, setGa] = useState<PosGroup>(A.main), [gb, setGb] = useState<PosGroup>(B.main);
  useEffect(() => setGa(A.main), [A]);
  useEffect(() => setGb(B.main), [B]);
  // Keep the pair in the address so it can be shared, without the jump to the top a hash change makes.
  useEffect(() => { history.replaceState(null, "", compareHref(a, b)); }, [a, b]);

  const keys = [...new Set([...data.features[ga], ...data.features[gb]])];
  const ra = A.groups[ga]?.rating, rb = B.groups[gb]?.rating;
  const same = ga === gb;
  const title = ra != null && rb != null && same
    ? (Math.round(ra) === Math.round(rb)
      ? `${a} and ${b} both rate ${Math.round(ra)} as ${GROUP_PLURAL[ga]}`
      : `${ra > rb ? a : b} rates higher as ${GROUP_PLURAL[ga]}: ${Math.round(Math.max(ra, rb))} to ${Math.round(Math.min(ra, rb))}`)
    : `${a} and ${b}, per 90 minutes`;

  return (
    <section>
      <p className="kicker">Compare players</p>
      <h1>{title}</h1>
      <p className="lede">
        Per-90 figures from FBref across every new-format season, each set against players of the same position with
        {" "}{data.min_minutes}+ minutes. The bar is the percentile: 90 means better than 90% of that group.
      </p>
      <div className="controls">
        <Picker label="First player" value={a} names={names} onPick={setA} />
        <Picker label="Second player" value={b} names={names} onPick={setB} />
      </div>

      <div className="cmp-heads">
        <Side p={A} group={ga} setGroup={setGa} tone="a" data={data} />
        <Side p={B} group={gb} setGroup={setGb} tone="b" data={data} />
      </div>

      <div className="cmp-rows" role="table" aria-label={`${a} and ${b}, per 90 minutes and percentile`}>
        {keys.map((k) => {
          const s = data.stats[k];
          const cell = (p: RatedPlayer, g: PosGroup, tone: "a" | "b") => {
            const pc = p.groups[g]?.pct[k];
            const inGroup = data.features[g].includes(k);
            return (
              <div className={`cmp-side ${tone}`} role="cell">
                <span className="v">{fmtStat(k, p.per90[k])}</span>
                <span className="track">{inGroup && pc != null && <i style={{ width: `${pc}%` }} />}</span>
                <span className="p">{!inGroup ? "not in this role" : pc == null ? "–" : ordinal(Math.round(pc))}</span>
              </div>
            );
          };
          return (
            <div className="cmp-row" role="row" key={k}>
              {cell(A, ga, "a")}
              <div className="cmp-label" role="rowheader">{s.label}<small>{k === "save_pct" ? "per shot on target" : "per 90"}{s.lower_is_better ? ", lower is better" : ""}</small></div>
              {cell(B, gb, "b")}
            </div>
          );
        })}
      </div>

      <p className="note">
        Percentiles: share of {same ? GROUP_PLURAL[ga] : `${GROUP_PLURAL[ga]} (left) and ${GROUP_PLURAL[gb]} (right)`} with
        {" "}{data.min_minutes}+ new-format minutes that the player beats, grouped by main FBref position. A player FBref lists in
        two roles can be switched to the second. The per-90 figures here are raw; the statistical rating also adjusts for
        opponent strength (see <a href="#methods">Methods</a>). FBref has no passing, carrying, aerial or clearance data, so those
        parts of the game are missing, which matters most for deep midfielders and centre-backs.
      </p>
    </section>
  );
}
