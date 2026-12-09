# Player availability (2026/27)

`availability_2026-27.csv` lists players who will miss, or may miss, a club's
next Champions League match. Fill it in by hand before each matchday;
`pipeline/availability.py` reads it and the Predictor shows the effect.

| column | what to write |
|---|---|
| `matchday` | 1-8, the league-phase matchday the absence is for |
| `team` | the club as the app names it (as in the Predictor's list), e.g. `Arsenal`, `PSG`, `Man City` |
| `player` | the name exactly as in `data/players_advanced.csv` (FBref, season 2026/27) for that club |
| `status` | `injured`, `suspended` or `doubtful` |
| `source_url` | a link to where you read it (club site, league site, reputable outlet) |
| `date_checked` | the day you checked it, `YYYY-MM-DD` |

Example row to copy (the format only, not a real report):

```
7,Arsenal,Bukayo Saka,injured,https://www.arsenal.com/news/team-news,2027-01-19
```

Rules:
- `injured` and `suspended` players count in the adjustment; `doubtful` ones are shown but not counted.
- The build stops with an error if a club or player name doesn't match, a status, matchday,
  link or date is malformed, or a player is listed twice for one matchday. Players who haven't
  played in this season's competition aren't in the player data, so they can't be listed.
- Only rows for each club's next unplayed match are used; older rows can stay as a record.
- What it does: a club's expected goals x (1 - missing players' share of its goals + assists),
  and its opponent's expected goals x (1 + missing defenders' and goalkeepers' share of its
  defender and goalkeeper minutes). The goals-model test in `predictor.py` doesn't cover this.
