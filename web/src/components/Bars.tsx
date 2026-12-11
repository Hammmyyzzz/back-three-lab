import { clubName, num, playerHref } from "../data";
import { Kit } from "./ui";

/** Horizontal bar list. The leader is drawn in the accent colour, the rest muted. */
export interface BarItem { key: string; id: string; player: string; club: string; value: number; title?: string; link?: boolean }

export function Bars({ items, metric }: { items: BarItem[]; metric: string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  const top = items.length ? items[0].value : null;
  return (
    <div className="bars" role="list">
      <div className="bars-axis" aria-hidden="true"><span>Player, club</span><span>0</span><span>{metric}</span></div>
      {items.map((i) => (
        <div className={`br ${i.value === top ? "lead" : ""}`} key={i.key} title={i.title} role="listitem">
          <div className="lab">{i.link === false ? <b>{i.player}</b> : <a href={playerHref(i.id)}>{i.player}</a>} <small><Kit team={clubName(i.club)} />{i.club}</small></div>
          <div className="tr"><i style={{ width: `${((100 * i.value) / max).toFixed(1)}%` }} /></div>
          <div className="v">{num(i.value)}</div>
        </div>
      ))}
    </div>
  );
}
