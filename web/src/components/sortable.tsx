import { useMemo, useState } from "react";

/** One sortable column. `value` gives what to sort by; text sorts A-Z first, numbers high-to-low
 *  unless `ascending` says low is better (goals against, say). */
export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => number | string;
  numeric?: boolean;
  ascending?: boolean;
  className?: string;   // extra class on the header cell, e.g. "hide-s"
}

type Dir = "ascending" | "descending";
const firstDir = <T,>(c: Column<T>): Dir => (c.ascending || !c.numeric ? "ascending" : "descending");

/** Sort state for a table: click a header to sort by it, click again to reverse. */
export function useSort<T>(rows: T[], columns: Column<T>[], initial: string) {
  const [state, setState] = useState<{ key: string; dir: Dir }>(() => {
    const c = columns.find((x) => x.key === initial) ?? columns[0];
    return { key: c.key, dir: firstDir(c) };
  });
  const col = columns.find((c) => c.key === state.key) ?? columns[0];
  const sorted = useMemo(() => {
    const sign = state.dir === "ascending" ? 1 : -1;
    // Stable sort, so ties keep the order the data came in.
    return rows.map((r, i) => [r, i] as const).sort(([a, i], [b, j]) => {
      const va = col.value(a), vb = col.value(b);
      const d = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return d * sign || i - j;
    }).map(([r]) => r);
  }, [rows, col, state.dir]);
  const toggle = (key: string) => setState((s) => {
    const c = columns.find((x) => x.key === key)!;
    if (s.key !== key) return { key, dir: firstDir(c) };
    return { key, dir: s.dir === "ascending" ? "descending" : "ascending" };
  });
  return { sorted, sortKey: state.key, dir: state.dir, toggle };
}

/** Header cells for the columns, each a button so the table sorts from the keyboard too. */
export function SortHeaders<T>({ columns, sortKey, dir, toggle }: {
  columns: Column<T>[]; sortKey: string; dir: Dir; toggle: (key: string) => void;
}) {
  return <>{columns.map((c) => {
    const on = c.key === sortKey;
    return (
      <th key={c.key} className={[c.numeric ? "n" : "", c.className ?? ""].join(" ").trim() || undefined} aria-sort={on ? dir : "none"}>
        <button type="button" className="sort" onClick={() => toggle(c.key)}>
          {c.label}<span className="arrow" aria-hidden="true">{on ? (dir === "ascending" ? " ↑" : " ↓") : ""}</span>
        </button>
      </th>
    );
  })}</>;
}
