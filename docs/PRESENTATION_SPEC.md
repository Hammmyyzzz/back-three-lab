# Back Three Lab: presentation spec (draft, 11 Dec 2026)

How every number on the site is shown. The maths stays as it is; this decides only what a reader sees and how
it reads. Every change to the site is checked against this page, and an automated page check enforces the rules
marked **[check]**. Anything not covered here gets added once you decide on it, so it isn't guessed at again.

Status: **draft for your decision.** Strike or change anything below.

---

## 1. Ratings

1. **A rating is a plain number out of 100: "93", never "93rd".** Job scores work the same way. **[check]**
2. **The scale is said once per block,** e.g. "Out of 100, against 77 central midfielders", not on every number.
3. **Every rating carries its likely range** beside it or just under it: "81–96 likely". The tooltip explains it as
   "where 90% of resamples of his matches put it". **[check]**
4. **Colour bands are the same on every page:** red, orange, yellow, light green, green for 0–100. Colour never
   stands alone: the number is always printed.
5. **No rating shows a dash, never a 0.** The reason goes in the tooltip, e.g. "no figure in Sportmonks" or
   "under 900 minutes".
6. **"Rating" means the role rating only.** Stat percentiles are called "rank among <role>", so the two are
   never confused.

## 2. Roles

1. **Six roles, always named in full:** Goalkeeper, Centre-back, Full-back, Central midfielder,
   Attacking midfielder, Forward. No codes (CB, AM) in visible text. **[check]**
2. **A player's role comes from the line-ups,** not FBref. FBref's broad position (MF, DF) is never shown next
   to a role, because it contradicts it.
3. **Main role and second role:** the main role is where he started the most minutes; a second role needs a
   quarter of them. Each is always labelled "main role" or "second role".
4. **Each role's rating is worked out separately.** Wherever two roles appear together, say so (one shared
   sentence, `SEPARATE_ROLES`).
5. **Every player page has "Ratings by role",** listing each role he is rated in, each linking to that role's list.

## 3. Lists (By position)

1. **Second-role players are shown by default,** marked "second role". The toggle is "Hide second roles".
2. **Every row has the same parts:** rank, player (links to his page), club, minutes, rating with its range, job
   scores, and a Compare link. **Every row has a Compare link, the top row included** (it compares with the
   runner-up). **[check]**
3. **Default sort is by rating, high to low.** The headline names the top row as the table opens, so the two
   always agree.
4. **Small groups:** under 25 players, a note above the table says the ratings move a lot with one player's
   figures.

## 4. Player pages, top to bottom

1. **Header:** name, club, one headline figure.
2. **Rating block:** rating, range, job scores with ranges, then "Ratings by role".
3. **Stats per 90:** his real numbers, grouped under the job each belongs to. Each stat shows its per-90 value
   and its rank among his role (0–100, already turned round where lower is better). Stats not in the rating
   are folded under "Other stats".
4. **Leaderboards:** published goals and assists, with "a dash means not on that list".
5. **FBref season by season:** raw totals.
6. **Source line:** "Data: Sportmonks · totals, minutes and matches: FBref".

## 5. Numbers and units

1. **Per-90 figures have two decimals** (0.62). Rates have one decimal and a % (59.9%). Counts have thousands
   separators (2,169).
2. **The unit is said only when it isn't the column's unit,** e.g. "of duels" for a %. "lower is better" is
   written wherever it applies.
3. **No word is printed twice in a row,** and no "NaN", "undefined", "null" or empty brackets. **[check]**
4. **A dash (–) means "no figure"** and its meaning is said once on the page.

## 6. Sources and wording (Sportmonks terms)

1. **Sportmonks:** ratings, per-90s, percentiles and roles only. **Never a raw Sportmonks count.**
2. **FBref:** every total, minute and match count shown.
3. **Every page using Sportmonks figures has the credit line,** with links to both. **[check]**
4. **Plain words:** "likely" ranges, "rank among", "out of 100". No "percentile" or "AUC" outside Methods.
5. **A limit of the data is said as a limit,** e.g. "event data cannot see positioning". It is never hidden by
   changing a number by hand.

## 7. Layout

1. **No horizontal page overflow at any width from 320 to 1920 px;** wide tables scroll inside their own box.
   **[check]**
2. **Wide tables say so on phones:** "More columns to the right".
3. **Info tooltips hold the detail;** the page itself holds one short sentence per block.

## 8. Every change, before it ships

1. **Automated page check:** every page, every role list, and the awkward players (the top of a list, a second
   role only, no FBref row, a small group, no rating). It fails on any **[check]** rule above and on console
   errors.
2. **The existing data tests and build pass.**
3. **Screenshots at 1280 and 400 px** of what changed, shown to you before pushing.

---

# Decisions, round 1 (11 Dec 2026)

Answered by the user. These override anything above that disagrees. Open follow-ups are in round 2.

## Weighting: player ratings

- **A1. Minutes:** small samples are pulled towards the role average. The fewer the minutes, the more the rating is
  drawn towards 50, so only a long run of minutes reaches the top or bottom. (Strength: round 2.)
- **A2. Seasons:** all new-format seasons count equally.
- **A3. "This season" view:** By position and player pages get an "All seasons" (default) / "This season" switch,
  with a lower minimum for the season in progress. (Minimum: round 2.)
- **A4. Knockouts:** the same weight as the league phase. The user's note: what should count more is *every stat*
  against a big team (defined by Elo), in any phase.
- **A5. Top 8:** matches against the top 8 by Elo count extra in the rating itself, not just on Compare.
  (How much: round 2.)
- **A6. Opponent strength:** kept, and extended to **all stats** (passes, big chances, duels…), not just attacking
  ones. (Rates and lower-is-better stats: round 2.)
- **A7. Possession adjustment:** kept.
- **A8. Headline role:** the role he rates best in, provided he has a quarter of his starting minutes there.

## Weighting: what each role is rated on

- **B1. Goalkeepers:** shot stopping ×2, distribution ×1 (unchanged).
- **B2. Centre-backs:** the user wants a more equal formula that rates defenders like Saliba (leader of one of the best
  defences, locks up top players) highly. (Formula options: round 2.)
- **B3. Full-backs:** all jobs equal (defending, passing, creating, carrying).
- **B4. Central and defensive midfielders:** passing ×2 and defending ×2; creating, carrying and scoring ×1.
- **B5. Attacking midfielders:** creating ×2; scoring, carrying and link play ×1 (unchanged).
- **B6. Forwards:** split into strikers and wingers, each with its own weights. (Weights: round 2.)
- **B7. Work rate:** a small "work rate" job (×1) for forwards and attacking midfielders. (Stats: round 2.)

## Compare

- **C1. Clear edge:** only when the likely ranges don't overlap (unchanged).
- **C2. Minutes warning:** shown when one player has under half the other's minutes.
- **C3. Different roles:** each player always in his own headline role.

## Teams and predictions

- **D1. Team performance index:** unchanged (30 / 30 / 25 / 15).
- **D2. Home advantage:** the same for every club (unchanged).
- **D3. Absences:** the absence-adjusted odds become the headline. (Labelling: round 2.)
- **D4. Model changes:** a feature goes in only if it tests better walk-forward (unchanged).

## Players (leaders)

- **E1.** Totals by default, with a per-90 switch (per 90 needs 450+ minutes).

## Presentation

- **F1. Reader:** fans first, with the detail one click away.
- **F2. Stat ranks:** plain numbers everywhere, labelled "rank among <role>"; "percentile" only on Methods.
- **F3. Likely ranges:** on the main rating only; job score ranges on hover.
- **F4. Text:** one short sentence per block on the page; the rest in tooltips or Methods.
- **F5. Role codes:** allowed in tight spots (table headers, phones), with full names elsewhere.
- **F6. Unpushed work:** held until these decisions are built in.

# Decisions, round 2 (11 Dec 2026)

## Minutes, big games and opponents

- **A1. Pull towards the average:** halfway at 900 minutes (the qualifying minimum). Players with few minutes, such as
  Arda Güler, drop; Pedri and other high-minute players rise. Order among the role changes; shown ratings stay 0–100.
- **A2. This season view:** 270 minutes minimum (three full matches).
- **A3. Big games:** every stat in a match against a season's top 8 by end-of-season Elo counts 1.5 times, in any phase.
- **A4.** The opponent scaling and the big-team weight are both kept.
- **A5. Opponent adjustment:** applies to every count (lower-is-better counts scale the other way); rates such as
  pass %, duel % and save % are left as they are.
- **A6. Headline role:** only picks which rating is shown first. Each role's group stays "main role by minutes", so
  no rating changes because of it.

## What each role is rated on

- **B1. Centre-backs:** defending, duels and passing equal (×1 each), plus team defence ×2. Team defence: the club's
  goals and shots on target conceded per 90 while he is on the pitch, minutes-weighted. Expected ranks of 80:
  Marquinhos 2, Van Dijk 3, Gabriel 4, Pacho 6, Konaté 7, Saliba ~10, Huijsen ~28, Bastoni ~33, Cubarsí ~40.
- **B2. Team defence:** centre-backs and full-backs. (Full-back weight: round 3.)
- **B3. Strikers vs wingers:** from the line-up drawing. The middle of a front three, or a front line of one or two,
  is a striker; the outside of a front three and wide midfielders are wingers (29 strikers, 50 wingers today).
- **B4. Strikers:** scoring ×2; creating, carrying and work rate ×1.
- **B5. Wingers:** creating ×2, scoring ×2; carrying and work rate ×1.
- **B6. Work rate:** tackles won, interceptions, ball recoveries and duels won, adjusted for possession.

## Compare

- **C1. Different roles:** one line: "different roles: each rated against his own role, not like for like".

## Predictions

- **D1. Absence-adjusted odds:** the headline, labelled "with known absences", with the tested odds beside it. When
  absence coverage is not good enough, the tested odds are the headline, with a note.

## Presentation

- **F1. Role codes:** GK, CB, FB, CM, AM, ST, W, each with its full name on hover.

# Decisions, round 3 (11 Dec 2026)

## Weighting follow-ups

- **A1. Team defence:** opponent-adjusted, with the same top-8 ×1.5 weight as every other stat.
- **A2. Full-backs:** team defence ×1, so all five jobs are equal (defending, passing, creating, carrying, team defence).
- **A3. Work rate:** duels won as a count per 90, possession-adjusted.
- **A4. This season pull:** halfway at the This-season minimum (270 minutes now).

## Player pages

- **B1. Order:** headline rating → Ratings by role → Stats per 90 → season by season. (The old leaderboards block is
  gone: goals and assists are now UEFA's official figures, 11 Dec 2026.)
- **B2. Headline:** "Central midfielder · 91", with "likely 84–95, against 77 central midfielders" underneath.
- **B3. Job scores:** hidden behind "How this is worked out".
- **B4. Stat ranks:** a place, "4 of 77" (overrides F2's "rank among" wording for single stats).
- **B5. Other stats:** folded away under a click.
- **B6. Season by season:** totals with a per-90 switch.
- **B7. Unrated players:** a provisional rating marked "small sample". (Details: round 4.)
- **B8. This season:** a switch on the headline: All seasons / This season.

## By position

- **C1.** Opens on All seasons.
- **C2.** Full role names on wide screens, codes on phones.
- **C3.** Desktop: #, player, club, minutes, rating with range, jobs. Phones: #, player, rating, minutes; jobs one tap away.
- **C4.** The range stays under each rating in the list.
- **C5.** Latest club with its kit; earlier clubs on hover.
- **C6.** A search box that filters as you type.
- **C7.** The Compare link on each row stays.

# Decisions, round 4 (11 Dec 2026)

## Provisional ratings

- **A1.** For players with 450–899 minutes.
- **A2.** On player pages only.
- **A3.** Measured against the rated players in his role without joining that group, so no other rating moves.
- **A4.** "Winger · 62 (provisional)", with "small sample: 640 minutes, likely 35–80" underneath.

## Compare

- **B1.** Top: the two headline ratings side by side (each in his own role), then the one-sentence verdict.
- **B2.** A switch: All matches / Against the top 8, one column at a time.
- **B3.** Each stat row: each player's per-90 with his place underneath ("2.1 · 4 of 77"), then the verdict.
- **B4.** The role's rating stats grouped by job; the rest folded under "Not in the rating".
- **B5.** The All seasons / This season switch.
- **B6.** Goalkeeper v outfield allowed, with "a goalkeeper and an outfield player share almost no stats".

## Players

- **C1.** Opens on This season (2026/27 so far).
- **C2.** Top 20, with "Show 50".
- **C3.** Per 90 needs 450+ minutes everywhere.
- **C4.** Ties share a place ("=3"), fewer matches listed first.
- **C5.** One stat picker: Goals, Assists, Goals + assists, then every advanced stat.
- **C6.** Assists hover note: "UEFA's official count; other sites may differ by one or two".

## Teams and club pages

- **D1.** Season in progress: the league table order (points, then UEFA's tiebreaks), the index as a column.
- **D2.** Plain column names on wide screens; short codes with hover on phones.
- **D3.** Phones: Team, Pts, Index, GD; the rest one tap away.
- **D4.** Club page: Fixtures → Results → Squad → Season by season → Elo.
- **D5.** Squad: player, role, rating, minutes, goals, assists (UEFA's official goals and assists).

# Decisions, round 5 (11 Dec 2026)

## Home

- **A1.** During the season Home opens on the live season: the favourite to finish top, top-eight odds, and the next
  matchday's fixtures with chances.
- **A2.** The two link lists stay, each link with one live number ("Simulator · Arsenal 34% to top the table").

## Simulator and Bracket

- **B1.** The Simulator opens on 2026/27 live.
- **B2.** The past-season views go under a "Past seasons" heading below the live view.
- **B3.** The Bracket opens on the chance of reaching each round.
- **B4.** With known absences as the main column and the tested odds as a smaller column beside it, on every page;
  no button. (When coverage isn't good enough: tested odds are the headline, with a note; round 2 D1.)

## Predictor and Matches

- **C1.** The Predictor opens on the next fixture on the calendar (the biggest by combined Elo if several kick off
  together).
- **C2.** The five most likely scorelines with their chances; the full grid one click away.
- **C3.** Head-to-head: a one-line summary, the list folded away.
- **C4.** Matches opens on this season's results, latest matchday first.
- **C5.** Home / draw / away as three numbers on each result, the actual outcome's number highlighted.
- **C6.** "Upset · won at 14%".

## Track record

- **D1.** "Too early to judge: N of 50 forecasts scored" until 50 are scored; the running score shown, no verdict.
- **D2.** "Forecast error (lower is better)", with "RPS" on hover and the details on Methods.
- **D3.** The calibration chart is hidden until 100 forecasts are scored.

## Who benefits and Methods

- **E1.** Every club with 12+ matches in each format, sorted, in a table under the chart.
- **E2.** Methods: jump links at the top; each section opens with one plain sentence, the maths folded under "Details".
- **E3.** A table of every role's jobs, their stats and weights.

## Formats everywhere

- **F1.** Whole-number percentages; "<1%" and ">99%" instead of 0% and 100%.
- **F2.** Short club names everywhere, the full name on hover.
- **F3.** Dates as "9 Dec 2026".

# Decision, 11 Dec 2026: job weights tested, kept as they are

Three weightings were compared, each season rated on its own: as now, central midfielders equal, everything equal. They
were scored on UEFA's Team of the Season (outfield AUC 0.873 / 0.878 / 0.875) and season-to-season stability (0.380 /
0.378 / 0.386). Central midfielders equal scored a little better on both, but the samples are tiny (2-5 picks per role).
**The user kept the current weights.** Attacking midfielders could not be tested (no UEFA picks, too few repeat players).
