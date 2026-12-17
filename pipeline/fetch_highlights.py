"""Find each played match's highlights video on CBS Sports Golazo's YouTube channel.

Writes data/highlights.csv (season, date, home, away, video_id), which analyze.py turns into a direct
watch link; a match with no row keeps the YouTube search link.

Source: the YouTube Data API v3 (key YOUTUBE_API_KEY in the environment or .env; sent only in the
X-Goog-Api-Key header, never printed or put in a URL). The channel's uploads playlist is listed newest
first, 50 videos a request (1 quota unit each), back to the start of the 36-team format. No search calls.

Matching: a title must say "highlights", name two clubs this site knows (aliases below) and not be a
reaction, preview, press conference or the like; it then belongs to the match between those two clubs
played 0-3 days before the video went up (either order of names, so the two legs of a tie stay apart by
date). If the title carries a score, it must be the match's score. Extended highlights beat plain ones.

The file is rewritten from the channel on every run, so a video taken down drops out. Any failure (no
key, an HTTP error, an unreadable answer) is a WARNING: the existing file is kept and the exit code is 0.
"""
import csv
import http.client
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MATCHES = ROOT / "data" / "matches.csv"
OUT = ROOT / "data" / "highlights.csv"
API = "https://www.googleapis.com/youtube/v3/"
HANDLE = "@CBSSportsGolazo"
FIELDS = ["season", "date", "home", "away", "video_id"]
WINDOW_DAYS = 3          # a video counts for a match played this many days before it went up, or that day
MAX_PAGES = 600          # 30,000 uploads: far past the format's start; a guard against an endless listing
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")

# Other spellings in video titles -> the club names in matches.csv. Accents, case and punctuation are
# ignored (norm), so "Atletico Madrid" already finds "Atlético Madrid". A name not found is printed.
ALIASES = {
    "Bayern Munich": ["Bayern", "Bayern München", "FC Bayern", "FC Bayern München"],
    "Atlético Madrid": ["Atlético de Madrid", "Atleti"],
    "PSG": ["Paris Saint-Germain", "Paris SG", "Paris"],
    "Man City": ["Manchester City"],
    "Man United": ["Manchester United", "Man Utd"],
    "Dortmund": ["Borussia Dortmund", "BVB"],
    "Leverkusen": ["Bayer Leverkusen", "Bayer 04 Leverkusen"],
    "PSV": ["PSV Eindhoven"],
    "Newcastle": ["Newcastle United"],
    "Tottenham": ["Tottenham Hotspur", "Spurs"],
    "Salzburg": ["Red Bull Salzburg", "RB Salzburg"],
    "LASK": ["LASK Linz"],
    "Sabah": ["Sabah FK"],
    "Copenhagen": ["FC Copenhagen", "FC København", "København"],
    "Pafos": ["Pafos FC", "Paphos"],
    "Kairat Almaty": ["Kairat"],
    "Inter": ["Inter Milan", "Internazionale"],
    "Milan": ["AC Milan"],
    "Slavia Prague": ["Slavia Praha"],
    "Sparta Prague": ["Sparta Praha"],
    "RB Leipzig": ["Leipzig"],
    "Sporting CP": ["Sporting", "Sporting Lisbon"],
    "Marseille": ["Olympique de Marseille", "Olympique Marseille"],
    "Red Star Belgrade": ["Red Star", "Crvena Zvezda"],
    "Union Saint-Gilloise": ["Union SG", "Union St-Gilloise", "Union St Gilloise"],
    "Shakhtar Donetsk": ["Shakhtar"],
    "Dinamo Zagreb": ["GNK Dinamo Zagreb"],
    "Olympiacos": ["Olympiakos"],
    "Eintracht Frankfurt": ["Frankfurt"],
    "Stuttgart": ["VfB Stuttgart"],
    "Monaco": ["AS Monaco"],
    "Brest": ["Stade Brestois"],
    "Lille": ["LOSC Lille", "LOSC"],
    "Lens": ["RC Lens"],
    "Athletic Club": ["Athletic Bilbao"],
    "Real Betis": ["Betis"],
    "Young Boys": ["BSC Young Boys"],
    "Benfica": ["SL Benfica"],
    "Porto": ["FC Porto"],
    "Ajax": ["AFC Ajax"],
    "Club Brugge": ["Club Bruges", "Brugge"],
    "Celtic": ["Celtic FC"],
    "Como": ["Como 1907"],
    "Viking": ["Viking FK"],
    "Slovan Bratislava": ["Slovan"],
    "Sturm Graz": ["SK Sturm Graz"],
    "Girona": ["Girona FC"],
    "Juventus": ["Juve"],
    "Qarabağ": ["Qarabağ FK", "Qarabag FK"],
}
# Spellings seen in CBS Sports Golazo titles (checked against the channel's uploads, 16 Dec 2026)
ALIASES["Slovan Bratislava"] += ["Bratislava"]
ALIASES["Villarreal"] = ["Villareal"]          # sic: CBS's spelling of Villarreal v Juventus, 1 Oct 2025
ALIASES["Man United"] += ["Manchester Utd"]
EXCLUDE = re.compile(r"\b(?:reaction|reacts?|preview|press conference|presser|interview|every goal|all goals|"
                     r"analysis|breakdown|post-?game|post game|pre-?game|watch ?along|live|predictions?|debate|"
                     r"best of|top 10|skills|film room)\b", re.I)   # whole words: "live" must not catch Liverpool
# Another competition named in the title: never a Champions League main-draw match, even between two CL clubs
# (CBS titles name the competition after "|"; a few CL ones give only the round, e.g. "Round of 16 Leg 1").
OTHER_COMP = re.compile(r"\b(?:serie a|coppa|supercoppa|carabao|efl|league one|league two|championship|fa cup|"
                        r"friendly|friendlies|qualifiers?|qualifying|europa|conference league|super cup|"
                        r"club world cup|world cup|nations league|scottish|saudi|mls|nwsl|women)\b", re.I)


def norm(s: str) -> str:
    """Lower case, accents off (ø and ł by hand: Unicode keeps them whole), punctuation to spaces."""
    s = s.replace("ø", "o").replace("Ø", "O").replace("ł", "l")
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).casefold()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def name_table(clubs) -> dict:
    table = {norm(c): c for c in clubs}
    for club, others in ALIASES.items():
        if club in clubs:
            for o in others:
                table.setdefault(norm(o), club)
    return table


# "A vs. B", "A vs B", "A v B" or "A 2-1 B"; the clubs are cut at the title's separators.
SEP = re.compile(r"\s*(?:\||:|\s[-–—]\s|\(|\[|!|\bextended highlights\b|\bhighlights\b)\s*", re.I)
VS = re.compile(r"\s+(?:vs\.?|v\.?)\s+", re.I)
SCORE = re.compile(r"\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\s+")
TAIL_SCORE = re.compile(r"^(.*?)\s+(\d{1,2})\s*[-–]\s*(\d{1,2})$")


def parse_title(title: str):
    """(left club text, right club text, (goals, goals) or None), or None if the title is not one match's
    highlights. Club texts are raw; resolve them with name_table."""
    if "highlight" not in title.casefold() or EXCLUDE.search(title) or OTHER_COMP.search(title):
        return None
    m = VS.search(title) or SCORE.search(title)
    if not m:
        return None
    score = (int(m.group(1)), int(m.group(2))) if m.re is SCORE else None
    left = SEP.split(title[:m.start()])[-1].strip()
    right = SEP.split(title[m.end():])[0].strip()
    tail = TAIL_SCORE.match(right)   # "A vs. B 2-1": the score follows the second club
    if tail:
        right = tail.group(1)
        score = score or (int(tail.group(2)), int(tail.group(3)))
    return left, right, score


def match_videos(videos, matches):
    """videos: (video_id, title, published date); matches: matches.csv rows. Returns ({match key: video_id},
    titles that looked like highlights but named a club not found)."""
    table = name_table({r["home"] for r in matches} | {r["away"] for r in matches})
    by_pair = {}
    for r in matches:
        by_pair.setdefault(frozenset((r["home"], r["away"])), []).append(r)
    best, unknown = {}, []
    for vid, title, published in videos:
        p = parse_title(title)
        if not p:
            continue
        a, b = table.get(norm(p[0])), table.get(norm(p[1]))
        if not a or not b or a == b:
            unknown.append(title)
            continue
        for r in by_pair.get(frozenset((a, b)), []):
            played = date.fromisoformat(r["date"])
            if not played <= published <= played + timedelta(days=WINDOW_DAYS):
                continue
            if p[2] is not None:   # a title's score is in the title's order of names
                hg, ag = int(r["home_goals"]), int(r["away_goals"])
                if p[2] != ((hg, ag) if a == r["home"] else (ag, hg)):
                    continue
            key = (r["season"], r["date"], r["home"], r["away"])
            rank = (0 if "extended" in title.casefold() else 1, published, vid)
            if key not in best or rank < best[key][0]:
                best[key] = (rank, vid)
    return {k: v for k, (_, v) in best.items()}, unknown


def api_key() -> str:
    key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    env = ROOT / ".env"
    if not key and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "YOUTUBE_API_KEY":
                key = value.strip().strip('"').strip("'")
    return key


class Unavailable(Exception):
    pass


TRIES = 4   # a dropped connection or a 5xx is retried, after 2, 4 and 8 seconds


def get(endpoint: str, params: dict, key: str) -> dict:
    url = API + endpoint + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"X-Goog-Api-Key": key, "Accept": "application/json"})
    for attempt in range(TRIES):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code >= 500 and attempt < TRIES - 1:
                time.sleep(2 ** (attempt + 1))
                continue
            try:
                reason = json.loads(e.read())["error"]["errors"][0]["reason"]
            except (ValueError, KeyError, IndexError, TypeError):
                reason = "no reason given"
            raise Unavailable(f"YouTube API returned HTTP {e.code} ({reason})") from None
        except (OSError, http.client.HTTPException, json.JSONDecodeError) as e:
            # URLError, timeouts and dropped connections (RemoteDisconnected) are all OSError or HTTPException
            if attempt < TRIES - 1:
                time.sleep(2 ** (attempt + 1))
                continue
            raise Unavailable(f"YouTube API could not be read after {TRIES} tries: {type(e).__name__}") from None


def uploads(key: str, since: date):
    """(video_id, title, published date) for the channel's uploads from `since` on, newest first."""
    ch = get("channels", {"part": "snippet,contentDetails", "forHandle": HANDLE}, key).get("items") or []
    if len(ch) != 1:
        raise Unavailable(f"channel {HANDLE} not found")
    print(f"Channel: {ch[0]['snippet']['title']} ({HANDLE})")
    playlist = ch[0]["contentDetails"]["relatedPlaylists"]["uploads"]
    out, token = [], None
    for _ in range(MAX_PAGES):
        params = {"part": "snippet,contentDetails", "playlistId": playlist, "maxResults": 50}
        if token:
            params["pageToken"] = token
        page = get("playlistItems", params, key)
        older = False
        for it in page.get("items", []):
            vid = it.get("contentDetails", {}).get("videoId", "")
            when = it.get("contentDetails", {}).get("videoPublishedAt") or it["snippet"].get("publishedAt", "")
            if not VIDEO_ID.match(vid) or not when:
                continue    # a private or deleted video has no date: skip it
            published = datetime.fromisoformat(when.replace("Z", "+00:00")).date()
            if published < since:
                older = True
                continue
            out.append((vid, it["snippet"].get("title", ""), published))
        token = page.get("nextPageToken")
        if older or not token:
            return out
    raise Unavailable(f"stopped after {MAX_PAGES} pages without reaching {since}")


def main():
    with MATCHES.open(encoding="utf-8", newline="") as f:
        matches = list(csv.DictReader(f))
    key = api_key()
    if not key:
        print("WARNING: YOUTUBE_API_KEY is not set (environment variable or .env); highlights.csv kept as it is")
        return
    since = min(date.fromisoformat(r["date"]) for r in matches)
    try:
        videos = uploads(key, since)
    except Unavailable as e:
        print(f"WARNING: {e}; highlights.csv kept as it is")
        return
    found, unknown = match_videos(videos, matches)
    rows = sorted(({"season": k[0], "date": k[1], "home": k[2], "away": k[3], "video_id": v}
                   for k, v in found.items()), key=lambda r: (r["date"], r["home"]))
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"{len(videos)} uploads read; {len(rows)} of {len(matches)} played matches have a video "
          f"-> {OUT.relative_to(ROOT)}")
    if unknown:
        print(f"{len(unknown)} highlights titles named a club not recognised (add an alias if it is a CL club):")
        for t in unknown[:40]:
            print("  " + t)
    missing = [r for r in matches if (r["season"], r["date"], r["home"], r["away"]) not in found]
    if missing:
        print(f"No video found for {len(missing)} matches, e.g.:")
        for r in missing[-10:]:
            print(f"  {r['date']} {r['home']} v {r['away']}")


if __name__ == "__main__":
    sys.exit(main())
