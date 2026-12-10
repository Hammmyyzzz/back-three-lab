import { useState } from "react";
import { downloadCard, type CardSpec } from "./card";

/** "Copy link" for the exact view in the address bar, and "Download image" for its card. */
export function Share({ card }: { card: () => CardSpec }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { /* no clipboard (an insecure page): the address bar still holds the link */ }
  };
  const save = async () => { setBusy(true); try { await downloadCard(card()); } finally { setBusy(false); } };
  return (
    <div className="share" role="group" aria-label="Share this view">
      <button className="chip" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>
      <button className="chip" onClick={save} disabled={busy}>{busy ? "Drawing…" : "Download image"}</button>
    </div>
  );
}
