# Player availability (2026/27)

`availability_2026-27.csv` lists players who will miss, or may miss, a club's
Champions League matches. Fill it in by hand before each matchday;
`pipeline/availability.py` reads it, the Predictor shows the effect on the next match,
and the Simulator and Bracket show "With known absences" figures beside the tested ones.

| column | what to write |
|---|---|
| `matchday` | 1-8: the first league-phase matchday the absence covers |
| `team` | the club as the app names it (as in the Predictor's list), e.g. `Arsenal`, `PSG`, `Man City` |
| `player` | the name exactly as in the player data (`data/players_advanced.csv`, season 2026/27) when `player_data` is `yes` |
| `status` | `injured`, `suspended` or `doubtful` (sources disagree, or the return is unclear) |
| `injury` | the injury in plain words, or the reason for a suspension (e.g. `suspension: third yellow card`) |
| `injury_date` | `YYYY-MM-DD`, or `unknown` |
| `out_until` | the expected return, `YYYY-MM-DD`: the row covers every match from `matchday` to that day, knockouts included. Empty: that matchday only (a one-match ban). `unknown`: doubtful players only, shown but never counted |
| `player_data` | `yes` if the player is in our 2026/27 player data (only these count in the adjustment), `no` if not. Checked both ways, so a misspelt name stops the build |
| `source_url` | a link to where you read it (club site first, then a major outlet) |
| `source_url_2` | optional second source, e.g. when sources disagree |
| `date_checked` | the day you checked it, `YYYY-MM-DD` |

Example row to copy (the format only, not a real report):

```
7,Arsenal,Bukayo Saka,suspended,suspension: third yellow card,2026-12-09,,yes,https://www.arsenal.com/news/team-news,,2027-01-19
7,Arsenal,Bukayo Saka,injured,hamstring,2027-01-10,2027-03-31,yes,https://www.arsenal.com/news/team-news,,2027-01-19
```
(the first for one match, the second until the end of March)

Research coverage: `availability_coverage_2026-27.csv` records, for every club, how well its absences were
researched (`good`, `limited` or `poor`, with the date and a note). While any club is `poor`, the known-absences
figures are not published at all (Simulator, Bracket, Predictor): the site shows "Known-absences view returns once
injury research covers every club." instead, so researched clubs are not marked down while unresearched ones look
fully fit. Update a club's row after researching it; the view comes back by itself when no club is `poor`.

Rules:
- `injured` and `suspended` players in the player data count in the adjustment; `doubtful` players and
  players not in the player data are shown but not counted.
- The build stops with an error if a club or player name doesn't match, a status, matchday,
  link or date is malformed, `out_until` is before the row's first match, or a player is
  listed twice for one match. Players who haven't
  played in this season's competition aren't in the player data, so they can't be listed.
- The Predictor uses the rows covering each club's next unplayed match; the Simulator and Bracket
  use every row for every simulated match it covers. Played matches are never changed; older rows can
  stay as a record.
- Knockout matches are dated by the last day of each leg's window (`KO_CALENDAR` in
  `pipeline/bracket_rules.py`), so a player counts as missing a knockout leg only if out for all of it.
- A player can't be covered twice for the same match (two overlapping rows stop the build).
- What it does: a club's expected goals x (1 - missing players' share of its goals + assists),
  and its opponent's expected goals x (1 + missing defenders' and goalkeepers' share of its
  defender and goalkeeper minutes). The goals-model test in `predictor.py` doesn't cover this.
