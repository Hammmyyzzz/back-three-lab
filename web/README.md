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
- `src/components/`: one file per view: `TeamTable`, `Simulator`, `Predictor`.

## Roadmap (split between Hamza and Huzaim)

Ported so far: team table with sorting, team detail, simulator, predictor.
Still in the HTML prototype (`app/index.html`), ready to port:

1. **Rating race chart** (good first chart; try the `recharts` library)
2. **Players** view with position filters and the advanced FBref stats
3. **Match log** with search, filters and highlight links
4. **Leagues** and **Models** views
5. **Routing** with React Router so each club gets its own URL (`/team/arsenal`)

Bigger features after that:

- **Live 2026/27:** a scheduled GitHub Action that pulls new results, reruns the pipeline and redeploys
- **Knockout simulation:** extend `simulate.py` to play out the bracket and give title odds
- **Database:** move `data/` into DuckDB and query it with SQL in the pipeline

## Deploy

`.github/workflows/deploy.yml` rebuilds the data and the site on every push to `main`
and publishes to GitHub Pages. Turn it on in the repo's Settings → Pages → Source: GitHub Actions.
