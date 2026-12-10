/** "Data: Sportmonks", linked, on every page that shows the player statistics (Sportmonks' terms: credit it
 *  wherever its figures are used). FBref is credited the same way while it is the source. */
export function DataCredit({ source }: { source: "FBref" | "Sportmonks" }) {
  const href = source === "Sportmonks" ? "https://www.sportmonks.com" : "https://fbref.com";
  return (
    <p className="data-credit">
      Data: <a href={href} target="_blank" rel="noopener noreferrer">{source}</a>
    </p>
  );
}
