/** Horizontal bar list used by Players and Who benefits. The colour shows position:
 *  blue forwards (default), green midfielders, coral defenders. */
export interface BarItem { key: string; player: string; club: string; value: number; tone?: "mid" | "def" | ""; title?: string }

export function Bars({ items }: { items: BarItem[] }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="bars">
      {items.map((i) => (
        <div className={`br ${i.tone ?? ""}`} key={i.key} title={i.title}>
          <div className="lab"><b>{i.player}</b> <small>{i.club}</small></div>
          <div className="tr"><i style={{ width: `${((100 * i.value) / max).toFixed(1)}%` }} /></div>
          <div className="v">{i.value}</div>
        </div>
      ))}
    </div>
  );
}

/** Tone from a full position name ("Midfielder") or an FBref code ("MFDF"). */
export function toneOf(position: string | null | undefined): "mid" | "def" | "" {
  const p = position ?? "";
  return p === "Midfielder" || p.startsWith("MF") ? "mid" : p === "Defender" || p.startsWith("DF") ? "def" : "";
}
