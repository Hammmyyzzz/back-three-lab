# Player availability (2026/27)

`availability_2026-27.csv` lists players who will miss, or may miss, a club's
Champions League matches. Fill it in by hand before each matchday;
`pipeline/availability.py` reads it, the Predictor shows the effect on the next match,
and the Simulator and Bracket show "With known absences" figures beside the tested ones.

| column | what to write |
|---|---|
| `matchday` | 1-8, the league-phase matchday the absence is for (with `out_until`: the first one it covers) |
| `team` | the club as the app names it (as in the Predictor's list), e.g. `Arsenal`, `PSG`, `Man City` |
| `player` | the name exactly as in `data/players_advanced.csv` (FBref, season 2026/27) for that club |
| `status` | `injured`, `suspended` or `doubtful` |
| `source_url` | a link to where you read it (club site, league site, reputable outlet) |
| `date_checked` | the day you checked it, `YYYY-MM-DD` |
| `out_until` | optional: the expected return, `YYYY-MM-DD`. The row then covers every Champions League match of the club from `matchday` to that day, knockouts included. Leave empty for one matchday only |

Example row to copy (the format only, not a real report):

```
7,Arsenal,Bukayo Saka,injured,https://www.arsenal.com/news/team-news,2027-01-19,
7,Arsenal,Bukayo Saka,injured,https://www.arsenal.com/news/team-news,2027-01-19,2027-03-31
```
(the first for one match, the second until the end of March)

Rules:
- `injured` and `suspended` players count in the adjustment; `doubtful` ones are shown but not counted.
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
