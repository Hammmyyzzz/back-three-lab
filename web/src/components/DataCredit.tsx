/** "Data: Sportmonks", linked, on every page that shows the player statistics (Sportmonks' terms: credit it
 *  wherever its figures are used). FBref is credited the same way while it is the source. With minutes="FBref"
 *  (Sportmonks ratings: its terms allow derived numbers only), FBref is credited for the minutes and match counts. */
export function DataCredit({ source, minutes }: { source: "FBref" | "Sportmonks"; minutes?: "FBref" | null }) {
  const href = source === "Sportmonks" ? "https://www.sportmonks.com" : "https://fbref.com";
  return (
    <p className="data-credit">
      Data: <a href={href} target="_blank" rel="noopener noreferrer">{source}</a>
      {minutes && source !== minutes && <>{" "}· totals, minutes and matches: <a href="https://fbref.com" target="_blank" rel="noopener noreferrer">FBref</a></>}
    </p>
  );
}
