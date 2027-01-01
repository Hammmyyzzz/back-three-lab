import { useEffect, useMemo, useRef, useState } from "react";
import type { AppData } from "../types";
import { TEAM_ALIASES, fullName, playerHref, requestPlayers, teamHref, type CoreData } from "../data";
import { href, navigate } from "../paths";
import { Kit } from "./ui";

interface Item { kind: "Club" | "Player" | "Page"; label: string; meta: string; url: string; words: string[]; names: string[]; team?: string; weight: number }

/** Lower case, accents off ("Mbappé" finds "mbappe"), punctuation to spaces. */
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** How well a query matches: every query word must start a word of the item (or sit inside its name, for 3+ letters);
 *  whole-name and first-word matches rank higher. 0: no match. */
function score(q: string, qWords: string[], it: Item): number {
  let s = 0;
  for (const n of it.names) {
    if (n === q) s = Math.max(s, 100);
    else if (n.startsWith(q)) s = Math.max(s, 80);
  }
  if (!s) {
    for (const w of qWords) {
      if (it.words.some((x) => x.startsWith(w))) s += 50;
      else if (w.length >= 3 && it.names.some((n) => n.includes(w))) s += 20;
      else return 0;
    }
    s /= qWords.length;
  }
  return s + it.weight;
}

const ROLE: Record<string, string> = { GK: "Goalkeeper", CB: "Centre-back", FB: "Full-back", CM: "Central midfielder",
  AM: "Attacking midfielder", ST: "Striker", W: "Winger" };

/** Search for any club, player or section: the button in the masthead, Ctrl+K or ⌘K, or / anywhere outside a field. */
export function Search({ data, full, pages }: { data: CoreData | null; full: AppData | null; pages: readonly (readonly [string, string])[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  const open = () => {
    const d = dialog.current;
    if (!d || d.open) return;
    requestPlayers();  // players arrive with players.json; clubs and pages are searchable until then
    setQ(""); setSel(0);
    d.showModal();
    input.current?.focus();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey) && !e.altKey) { e.preventDefault(); open(); }
      else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); open(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const [t, l] of pages) {
      out.push({ kind: "Page", label: l, meta: "Section", url: href(t), words: norm(`${l} ${t}`).split(" "), names: [norm(l)], weight: 2 });
    }
    if (data) {
      const aliases = new Map<string, string[]>();
      for (const [a, t] of Object.entries(TEAM_ALIASES)) aliases.set(t, [...(aliases.get(t) ?? []), a]);
      const live = new Set(data.teams.filter((t) => t.season === "2026/27").map((t) => t.team));
      for (const t of data.all_teams) {
        const names = [t.team, fullName(t.team), ...(aliases.get(t.team) ?? [])].map(norm);
        out.push({ kind: "Club", label: t.team, team: t.team, url: teamHref(t.team),
          meta: `${t.played} matches · ${t.seasons} season${t.seasons === 1 ? "" : "s"}${live.has(t.team) ? " · in 2026/27" : ""}`,
          words: [...new Set(names.join(" ").split(" "))], names, weight: 6 + (live.has(t.team) ? 2 : 0) });
      }
    }
    if (full) {
      const rated = new Map(full.player_ratings.players.map((p) => [p.id, p]));
      const seen = new Set<string>();
      const add = (id: string, label: string, club: string, minutes: number) => {
        if (seen.has(id)) return;
        seen.add(id);
        const r = rated.get(id), g = r ? (r.headline ?? r.main) : null, v = g ? r?.groups[g]?.rating : null;
        const meta = [club, g ? ROLE[g] : null, v != null ? `rated ${Math.round(v)}` : null].filter(Boolean).join(" · ");
        const names = [norm(label)];
        // Players rank by minutes among equal matches, so the regular finds come first.
        out.push({ kind: "Player", label, meta, url: playerHref(id), words: names[0].split(" "), names, weight: Math.min(5, minutes / 600) });
      };
      for (const p of full.players.all) add(p.id, p.player, p.club, p.minutes ?? 0);
      for (const p of full.player_ratings.players) add(p.id, p.player, p.clubs[p.clubs.length - 1] ?? "", p.minutes ?? 0);
    }
    return out;
  }, [data, full, pages]);

  const results = useMemo(() => {
    const nq = norm(q);
    if (!nq) return items.filter((i) => i.kind === "Page");
    const words = nq.split(" ");
    return items.map((it) => [score(nq, words, it), it] as const).filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0] || a[1].label.localeCompare(b[1].label)).slice(0, 12).map(([, it]) => it);
  }, [q, items]);
  useEffect(() => setSel(0), [q]);

  const go = (it: Item | undefined) => {
    if (!it) return;
    dialog.current?.close();
    navigate(it.url);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); go(results[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); dialog.current?.close(); }
  };
  useEffect(() => { document.getElementById(`search-opt-${sel}`)?.scrollIntoView({ block: "nearest" }); }, [sel]);

  return (
    <>
      <button type="button" className="search-btn" onClick={open} aria-label="Search clubs, players and pages" aria-keyshortcuts="Control+K Meta+K /">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M12.6 12.6 17 17" /></svg>
        <span className="search-label">Search</span>
        <kbd className="search-kbd">{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog ref={dialog} className="search-dialog" aria-label="Search"
        onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
        <div className="search-box">
          <div className="search-field">
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M12.6 12.6 17 17" /></svg>
            <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown}
              placeholder="Search clubs, players and pages" aria-label="Search clubs, players and pages" autoComplete="off" spellCheck={false}
              role="combobox" aria-expanded="true" aria-controls="search-list" aria-activedescendant={results.length ? `search-opt-${sel}` : undefined} />
            <button type="button" className="search-close" onClick={() => dialog.current?.close()}>Esc</button>
          </div>
          <ul id="search-list" className="search-list" role="listbox" aria-label="Results">
            {results.map((it, i) => (
              <li key={it.url} id={`search-opt-${i}`} role="option" aria-selected={i === sel}
                onMouseMove={() => setSel(i)} onClick={() => go(it)}>
                <span className="search-kind">{it.team ? <Kit team={it.team} /> : null}{it.kind}</span>
                <span className="search-name">{it.label}</span>
                <span className="search-meta">{it.meta}</span>
              </li>
            ))}
          </ul>
          {!results.length && <p className="search-empty">Nothing matches “{q}”.{!full && " Players are still loading."}</p>}
          {results.length > 0 && !full && q && <p className="search-empty">Players are still loading.</p>}
          <p className="search-hint"><kbd>↑</kbd><kbd>↓</kbd> to choose, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close</p>
        </div>
      </dialog>
    </>
  );
}
