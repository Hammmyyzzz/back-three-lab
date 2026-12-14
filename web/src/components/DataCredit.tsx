/** "Data: Sportmonks", linked, on every page that shows the player statistics (Sportmonks' terms: credit it
 *  wherever its figures are used). FBref and UEFA are credited the same way while they are a source. With minutes
 *  (Sportmonks ratings: its terms allow derived numbers only), that source is credited for the minutes and match
 *  counts. `also` names a second source of the figures shown (e.g. FBref for earlier seasons, UEFA for this one). */
type Source = "FBref" | "Sportmonks" | "UEFA";
const HREF: Record<Source, string> = {
  FBref: "https://fbref.com", Sportmonks: "https://www.sportmonks.com",
  UEFA: "https://www.uefa.com/uefachampionsleague/statistics/",
};
const link = (s: Source) => <a href={HREF[s]} target="_blank" rel="noopener noreferrer">{s}</a>;

export function DataCredit({ source, minutes, also }: { source: Source; minutes?: Source | null; also?: Source | null }) {
  return (
    <p className="data-credit">
      Data: {link(source)}
      {also && also !== source && <>{", "}{link(also)}</>}
      {minutes && source !== minutes && <>{" "}· totals, minutes and matches: {link(minutes)}</>}
    </p>
  );
}
