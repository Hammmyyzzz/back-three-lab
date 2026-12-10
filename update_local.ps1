<#
.SYNOPSIS
  After a 2026/27 matchday: refresh the FBref data, rebuild everything, build the site, commit and push.

.DESCRIPTION
  The one step GitHub cannot do (FBref blocks servers), plus everything after it:
    1. git pull, so results the scheduled workflow already committed are here first
    2. FBref season totals for 2026/27, re-downloaded (fetch_fbref.py --refresh 2627)
    3. FBref match reports for the new 2026/27 matches (fetch_match_logs.py 2627)
    4. new results from football-data.org, then the whole pipeline (update_live.py),
       which writes data/app_data.json and copies it to app/ and web/public/
    5. npm run build (type-check and bundle)
    6. commit the changed data files and push; the push starts the Pages deploy

  FBref is fetched slowly on purpose (at least 7 s between requests plus jitter, see
  pipeline/fbref_strict.py): a matchday of 18 matches takes roughly 15 minutes. A Chrome
  window opens; leave it open. If FBref shows a CAPTCHA or blocks a request, the fetch
  stops at once (exit code 2) without solving or retrying it, and this script stops too.
  Stops at the first failure and commits nothing.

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
    if ($LASTEXITCODE -eq 2) { throw "Stopped: FBref showed a CAPTCHA or blocked a request during '$name'. Nothing was solved, retried or committed; wait before running again." }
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
Invoke-Step "FBref season totals, 2026/27 (re-downloaded)" { & $py pipeline/fetch_fbref.py --refresh 2627 }
Invoke-Step "FBref match reports, new 2026/27 matches" { & $py pipeline/fetch_match_logs.py 2627 }
if ($SkipResults) {
    Invoke-Step "Pipeline (results skipped)" { & $py pipeline/update_live.py --pipeline-only }
} else {
    Invoke-Step "Results from football-data.org, then the pipeline" { & $py pipeline/update_live.py }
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
    "data/players_matches.csv", "data/players_matches_fetched.json", "data/players_advanced.csv",
    "data/raw/cl_2026-27_uefa.csv", "data/matches.csv", "data/fixtures.csv", "data/matches_old_format.csv",
    "data/app_data.json", "data/predictor.json", "app/app_data.json", "web/public/app_data.json", "README.md"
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
Invoke-Step "Commit" { git commit -m "Refresh 2026/27 FBref data and rebuild ($today)" }
if ($NoPush) {
    Write-Host "Committed; not pushed (-NoPush)." -ForegroundColor Green
} else {
    Invoke-Step "Push (starts the Pages deploy)" { git push }
    Write-Host ""
    Write-Host "Done: pushed; GitHub Pages redeploys in a few minutes." -ForegroundColor Green
}
