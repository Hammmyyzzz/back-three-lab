<#
.SYNOPSIS
  After a 2026/27 matchday: fetch the new Sportmonks player stats, rebuild everything, build the site,
  commit and push.

.DESCRIPTION
  The step GitHub cannot do (the Sportmonks data stays on this machine), plus everything after it:
    1. git pull, so results the scheduled workflow already committed are here first
    2. Sportmonks player stats for newly finished matches (fetch_sportmonks.py, one request a
       second; raw responses in data/raw/sportmonks/, gitignored), then sportmonks_extract.py
    3. new results from football-data.org, then the whole pipeline (update_live.py), which writes
       data/app_data.json (ratings from Sportmonks) and data/player_ratings.json, and copies app_data.json
       to app/ and web/public/
       Before the pipeline: the top-5 league matches finished since the last run (fetch_sportmonks_leagues.py,
       raw in data/raw/sportmonks/leagues/, gitignored) and sportmonks_league_extract.py, so the CL ratings' league
       prior uses them; after it, league_ratings.py rewrites the Leagues page's files (web/public/leagues/)
    4. npm run build (type-check and bundle)
    5. commit the changed data files and push; the push starts the Pages deploy

  Sportmonks' written consent (11 Dec 2026) covers derived numbers only. So the one Sportmonks-derived file
  committed is data/player_ratings.json (per-90s, percentiles, ratings, roles, with FBref minutes and match
  counts), which CI keeps. Raw Sportmonks data (responses, the per-match file, the season totals
  data/players_sportmonks.csv) stays on this machine, gitignored, and is never staged. Stops at the first
  failure and commits nothing.

  Without Sportmonks access (the trial ends before 22 Dec 2026): fetch_sportmonks.py warns and leaves
  data/sportmonks/NO_ACCESS, this script skips the extract, and ratings.py keeps data/player_ratings.json as it
  is, so the site goes on saying "Player ratings through Matchday N". Results and everything else still update.
  The same for the leagues: fetch_sportmonks_leagues.py leaves data/sportmonks/leagues/NO_ACCESS, and the league
  extract and ratings are skipped, so the Leagues page keeps its last files.

  League data (Sportmonks' league terms, 15 Dec 2026): web/public/leagues/*.json are derived numbers plus each
  player's total minutes and matches; tests/test_league_site_files.py checks them.

.PARAMETER SkipResults
  Do not ask football-data.org for results (no FOOTBALL_DATA_KEY, or the workflow
  already has them); just rerun the pipeline.

.PARAMETER NoPush
  Do everything, commit, but do not push.

.EXAMPLE
  .\update_local.ps1
#>
param([switch]$SkipResults, [switch]$NoPush)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$env:PYTHONIOENCODING = "utf-8"
$py = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

function Invoke-Step([string]$name, [scriptblock]$cmd) {
    Write-Host ""
    Write-Host "== $name" -ForegroundColor Cyan
    & $cmd
    if ($LASTEXITCODE -ne 0) { throw "Stopped: '$name' failed (exit code $LASTEXITCODE). Nothing was committed." }
}

if (-not (Test-Path $py)) { throw "No Python environment at $py. See CLAUDE.md (Commands) to create it." }

# Only data files are committed below, so refuse to start with other edits in tracked files.
$dirty = git status --porcelain --untracked-files=no
if ($dirty) {
    Write-Host $dirty
    throw "Tracked files have uncommitted changes. Commit or stash them first."
}

Invoke-Step "Pull results the scheduled workflow committed" { git pull --ff-only }
Invoke-Step "Sportmonks player stats, newly finished matches" { & $py pipeline/fetch_sportmonks.py --schedules }
if (Test-Path "data/sportmonks/NO_ACCESS") {
    Write-Host ""
    Write-Host "WARNING: no Sportmonks access ($((Get-Content 'data/sportmonks/NO_ACCESS' -Raw).Trim())). Skipping the extract; the published player ratings are kept." -ForegroundColor Yellow
} else {
    Invoke-Step "Sportmonks: one row per player per match" { & $py pipeline/sportmonks_extract.py }
}
Invoke-Step "Top-5 leagues: matches finished since the last run" { & $py pipeline/fetch_sportmonks_leagues.py --schedules }
$leagueAccess = -not (Test-Path "data/sportmonks/leagues/NO_ACCESS")
if ($leagueAccess) {
    Invoke-Step "Top-5 leagues: one row per player per match" { & $py pipeline/sportmonks_league_extract.py }
} else {
    Write-Host ""
    Write-Host "WARNING: no Sportmonks league access ($((Get-Content 'data/sportmonks/leagues/NO_ACCESS' -Raw).Trim())). Keeping the published league ratings." -ForegroundColor Yellow
}
if ($SkipResults) {
    Invoke-Step "Pipeline (results skipped)" { & $py pipeline/update_live.py --pipeline-only }
} else {
    Invoke-Step "Results from football-data.org, then the pipeline" { & $py pipeline/update_live.py }
}

if ($leagueAccess) {
    Invoke-Step "Top-5 league ratings (the Leagues page's files)" { & $py pipeline/league_ratings.py }
    Invoke-Step "Check the league files (derived numbers, minutes and matches only)" { & $py -m pytest tests/test_league_site_files.py -q }
}

# update_live.py copies data/app_data.json to both apps; make sure all three are identical.
$hashes = "data", "app", "web\public" | ForEach-Object { (Get-FileHash (Join-Path $_ "app_data.json")).Hash }
if (($hashes | Select-Object -Unique).Count -ne 1) { throw "app_data.json differs between data/, app/ and web/public/." }
Write-Host "app_data.json is the same in data/, app/ and web/public/"

Push-Location web
try {
    if (-not (Test-Path node_modules)) { Invoke-Step "Install web dependencies" { npm ci } }
    Invoke-Step "Build the web app" { npm run build }
} finally { Pop-Location }

$files = @(
    "data/raw/cl_2026-27_uefa.csv", "data/raw/cl_2026-27_knockout.csv", "data/knockout_2026-27.csv", "data/matches.csv", "data/fixtures.csv", "data/matches_old_format.csv",
    "data/app_data.json", "data/predictor.json", "app/app_data.json", "web/public/app_data.json", "README.md",
    "web/public/og.png",   # the link preview, redrawn by og_image.py on every run
    "data/highlights.csv",   # CBS Sports Golazo video IDs for played matches (fetch_highlights.py)
    "data/player_ratings.json",   # Sportmonks-derived numbers only (its terms); never the raw files
    "data/team_style.json",       # club style rates and places (team_style.py): derived numbers only
    "web/public/leagues"          # league ratings: derived numbers plus total minutes and matches (league terms)
) | Where-Object { Test-Path $_ }
Invoke-Step "Stage data files" { git add -- $files }
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
    Write-Host ""
    Write-Host "Nothing changed; nothing to commit." -ForegroundColor Green
    exit 0
}
git diff --cached --stat
$today = Get-Date -Format "yyyy-MM-dd"
Invoke-Step "Commit" { git commit -m "Rebuild after the latest 2026/27 results ($today)" }
if ($NoPush) {
    Write-Host "Committed; not pushed (-NoPush)." -ForegroundColor Green
} else {
    Invoke-Step "Push (starts the Pages deploy)" { git push }
    Write-Host ""
    Write-Host "Done: pushed; GitHub Pages redeploys in a few minutes." -ForegroundColor Green
}
