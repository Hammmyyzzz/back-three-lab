# Back Three Lab

Interactive stats for every UEFA Champions League match since the 36-team league format began: 2024/25, 2025/26 and the 2026/27 league phase so far (477 matches).

## What's inside

- `data/raw/` – openfootball match files for 2024/25 and 2025/26 (public domain, CC0)
- `data/players_*.csv` – player scoring data (sources listed below)
- `pipeline/parse_matches.py` – turns the raw files into `data/matches.csv` (378 matches) with built-in checks
- `pipeline/analyze.py` – team tables, Elo ratings, logistic and linear regressions, writes `data/app_data.json`
- `pipeline/simulate.py` – 10,000 Monte Carlo replays of each league phase
- `pipeline/fetch_fbref.py` – advanced player stats from FBref (run on your own computer)
- `app/index.html` – the prototype web app (reads `app_data.json`)
- `web/` – the TypeScript + React app (see `web/README.md`)
- `.github/workflows/deploy.yml` – builds and publishes the site to GitHub Pages

## Run it

```
pip install pandas numpy scikit-learn scipy
python pipeline/parse_matches.py
python pipeline/analyze.py
python pipeline/predictor.py
python pipeline/simulate.py
cp data/app_data.json app/
cd app && python -m http.server 8000   # open http://localhost:8000
```

## Models

- **Goals model (the predictor):** Poisson regression with each club's attack and defence strength, home advantage (off at neutral venues), Elo gap and league strength, plus a Dixon-Coles low-score adjustment. Eight candidate feature sets were tested walk-forward on 2025/26 (fit only on earlier matches, predict the next matchday). The winner was then checked on 99 held-out 2026/27 matches: 65.7% correct results, RPS 0.185 vs 0.199 for the previous Elo-only model. Head-to-head, recent form and old-format records were tested and left out because they didn't improve accuracy.

- **Elo ratings:** every club starts at 1500, K = 32, home advantage 60 points, bigger wins move ratings more. Shoot-outs count as draws.
- **Logistic regression:** P(home win) from the pre-match Elo gap. Trained on 2024/25 (Matchday 3 onward), tested on all of 2025/26: 68.8% accuracy vs 51.0% baseline; Brier 0.219 vs 0.250.
- **Linear regression:** league-phase points from goals scored and conceded per game across 72 team-seasons (R² 0.88).
- **Performance index:** percentile blend of goals for (30%), goals against (30%), win rate (25%) and end-of-season Elo (15%).

## Sources

- Matches: https://github.com/openfootball/champions-league
- 2024/25 scorers and assists: MyFootballFacts (top 50)
- 2025/26 goals and assists: ESPN season leaderboards, top seven checked against UEFA.com
- 2026/27 results and fixtures: UEFA.com official league-phase page, cross-checked against Wikipedia (MD1-3) and a published MD5 table
- 2026/27 player leaders: ESPN, through Matchday 5
- Old-format baseline: openfootball 2021/22-2023/24

## What makes it different

Most stats sites (FotMob, FBref, Sofascore, WhoScored) show raw numbers. Back Three Lab adds analysis built for the new format:

- **Strength of schedule:** in the 36-team league phase every club plays 8 different opponents, so tables aren't comparable. SoS ranks how hard each schedule was (Inter's 2024/25 run to the final came against the easiest schedule in the field).
- **Expected points:** a linear model says how many points a team's scoring and conceding should earn, showing who was lucky or unlucky.
- **Tested predictions:** the logistic and Poisson models are trained on one season and scored on the next, with accuracy, Brier score and a calibration table shown in the app.
- **10,000-run simulations:** every league phase replayed with the real fixtures. PSG finished 15th in 2024/25, but the median replay at their true strength had them 3rd, before they won the whole competition.
- **Who benefits:** old format (2021/22-2023/24) vs new, per club and country. Barcelona and PSG gained the most points per game; Man City, Villarreal and RB Leipzig lost the most. League-phase goals per match rose from 3.11 to 3.44 and draws fell from 19.8% to 15%.
- **Live 2026/27 odds:** the real table plus the remaining fixtures simulated 10,000 times.
- **Match predictor:** any two clubs, with win/draw/loss odds, expected goals and a full scoreline grid.
- **Country comparison:** which leagues' clubs actually win in Europe.

## Get the advanced stats (tackles, duels, dribbles, cards, xG)

FBref blocks cloud servers, so run this on your own laptop:

```
pip install soccerdata
python pipeline/fetch_fbref.py      # writes data/players_advanced.csv
python pipeline/analyze.py          # the app now shows an "Advanced stats" tab
```

## Next steps (to make it a real app)

1. **Run `fetch_fbref.py`** (above) for tackles, duels, dribbles, cards and xG. It's written but untested from here, since FBref blocks this server.
2. **Per-goal log** with minute, scorer and the official highlight clip, once event data is in.
3. **2026/27 matches** as the season goes, so ratings and predictions update live.
4. **Predictions page:** use the logistic model on upcoming fixtures and track its hit rate publicly.

Unofficial project, not affiliated with UEFA.
