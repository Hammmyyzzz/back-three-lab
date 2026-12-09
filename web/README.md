# Back Three Lab: TypeScript + React app

The production front end. It reads the same `app_data.json` the Python pipeline makes,
with every field typed in `src/types.ts`.

## Run it

```
cd web
npm install
npm run dev        # http://localhost:5173, reloads as you edit
npm run build      # type-checks, then builds to web/dist
```

After changing the Python pipeline, copy the new data in:
`copy ..\data\app_data.json public\` (Windows) or `cp ../data/app_data.json public/`.

## How it's organised

- `src/types.ts`: the data contract between Python and TypeScript. Change a field in Python, change it here, and `npm run build` shows every component that breaks.
- `src/data.ts`: loading, plus the Poisson predictor (the same maths as `analyze.py`).
- `src/components/`: one file per view: `TeamTable`, `Players`, `Benefit`, `Simulator`, `Predictor`, `Matches` (plus the shared `Bars`).

## Roadmap (split between Hamza and Huzaim)

Ported so far: team table with sorting, team detail, simulator, predictor (with the availability
adjustment), players (all seasons, per season, FBref advanced stats), who benefits, and the match log
with highlight links and the Upcoming forecasts. Each tab has its own URL hash (`#players`).
Still in the HTML prototype (`app/index.html`), ready to port:

1. **Rating race chart** (good first chart; try the `recharts` library)
2. **Leagues** and **Models** views
3. **Routing** with React Router so each club gets its own URL (`/team/arsenal`)

Bigger features after that:

- **Knockout simulation:** extend `simulate.py` to play out the bracket and give title odds
- **Database:** move `data/` into DuckDB and query it with SQL in the pipeline

## Deploy

`.github/workflows/deploy.yml` rebuilds the data and the site on every push to `main`
and publishes to GitHub Pages. Turn it on in the repo's Settings → Pages → Source: GitHub Actions.
