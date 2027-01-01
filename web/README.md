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
- `src/data.ts`: loading (the build serves `app_data.json` as `core.json` for the first paint and `players.json` for player pages; see `vite.config.ts`), plus the Poisson predictor (the same maths as `analyze.py`).
- `src/components/`: one file per view: `Home`, `TeamTable`, `TeamPage`, `Players`, `PlayerPage`, `Benefit`, `Simulator`, `Predictor`, `Matches`, `Methods`; shared pieces in `charts.tsx` (dot plot, Elo chart), `Bars.tsx` and `sortable.tsx`.
- `src/styles.css`: the whole visual system, with every design token in its `:root` block (see "Design" in the main README; `tests/test_design_tokens.py` enforces it). "Floodlit": pitch green-black (or chalk-white) ground, one floodlight-yellow accent for what matters most and a cyan second colour, kit-colour chips for clubs, heatmap probability tables, fine rules instead of cards, Big Shoulders Display for headlines, Public Sans for text and, with tabular figures, for stats (all self-hosted in `public/fonts/`), nothing below 13px. Dark by default; `public/theme.js` applies the saved theme before first paint.

## Roadmap

Ported so far: a finding-led home page, team table with sorting and the all-clubs rating race, club and player report
pages, a Methods page, simulator, bracket, predictor (with the availability adjustment), track record, players (all
seasons, per season, FBref advanced stats), Compare, By position, the top-5 Leagues page, who benefits, and the match
log with highlight links and the Upcoming forecasts. Each tab, club and player has its own address (`/players`, `/team/Arsenal`), built as a real page with its own link preview; old `#` links still open.
Everything in the HTML prototype (`app/index.html`) is now ported; the prototype stays only as a fallback.

The data also goes into DuckDB (`pipeline/build_db.py`), where the SQL layer is checked against app_data.json.

## Deploy

`.github/workflows/deploy.yml` rebuilds the data and the site on every push to `main`
and publishes to GitHub Pages. Turn it on in the repo's Settings → Pages → Source: GitHub Actions.
