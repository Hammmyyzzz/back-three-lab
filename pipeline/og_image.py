"""Redraw web/public/og.png, the link-preview image, from the current app_data.json on every run.

The same 1200x675 card as the site's Download image (web/src/components/card.ts), in the dark theme (the
site's default) and the site's fonts (Big Shoulders Display and Public Sans, SIL Open Font License, in
pipeline/fonts/), so a shared link always previews with the latest figures and data date. Run last in the pipeline.
"""
from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = Path(__file__).resolve().parent / "fonts"
OUT = ROOT / "web" / "public" / "og.png"
W_, H_ = 1200, 675
SITE = "hammmyyzzz.github.io/back-three-lab"
STYLES = ROOT / "web" / "src" / "styles.css"


def dark_tokens() -> dict[str, str]:
    """The dark-theme colour tokens, read from the top of web/src/styles.css (the one place colours are defined)."""
    css = STYLES.read_text(encoding="utf-8")
    found = {k: dark for k, _light, dark in re.findall(r"--([a-z-]+):\s*light-dark\((#[0-9a-fA-F]{3,8}),\s*(#[0-9a-fA-F]{3,8})\)", css)}
    names = {"bg": "bg", "ink": "ink", "mute": "mute", "rule": "rule", "strong": "strong-rule", "accent": "accent", "fill": "accent-fill"}
    missing = [v for v in names.values() if v not in found]
    if missing:
        raise SystemExit(f"og_image: colour tokens not found in styles.css: {missing}")
    return {k: found[v] for k, v in names.items()}


C = dark_tokens()

_cache: dict = {}


def font(kind: str, px: int) -> ImageFont.FreeTypeFont:
    """kind: display (headlines and figures, --w-display), brand (the wordmark, --w-brand), text400, text600."""
    key = (kind, px)
    if key not in _cache:
        file = {"display": "BigShouldersDisplay-800.ttf", "brand": "BigShouldersDisplay-900.ttf",
                "text400": "PublicSans-400.ttf", "text600": "PublicSans-600.ttf"}[kind]
        _cache[key] = ImageFont.truetype(str(FONTS / file), px)
    return _cache[key]


def wrap(f, text: str, width: float) -> list[str]:
    """Greedy wrap that breaks only at ordinary spaces (a no-break space keeps "93 v 88" together)."""
    lines, line = [], ""
    for w in [x for x in re.split(r"[ \t\n]+", text) if x]:
        nxt = f"{line} {w}" if line else w
        if line and f.getlength(nxt) > width:
            lines.append(line); line = w
        else:
            line = nxt
    if line:
        lines.append(line)
    return lines


def fit(kind: str, text: str, sizes: list[int], width: float, max_lines: int):
    for px in sizes:
        f = font(kind, px)
        lines = wrap(f, text, width)
        if len(lines) <= max_lines and all(f.getlength(l) <= width for l in lines):
            return px, lines
    px = sizes[-1]
    return px, wrap(font(kind, px), text, width)[:max_lines]


def keep_together(t: str) -> str:
    t = re.sub(r"(\d[\d.,%]*) (v|–) (\d)", "\\1\u00a0\\2\u00a0\\3", t)
    return re.sub(r"(\S) (\d+%)", "\\1\u00a0\\2", t)


def render(spec: dict) -> Image.Image:
    im = Image.new("RGB", (W_, H_), C["bg"])
    d = ImageDraw.Draw(im)
    X, W = 72, W_ - 144
    d.rectangle([0, 0, W_, 10], fill=C["fill"])
    y = 88
    d.text((X, y), spec["kicker"], font=font("text600", 21), fill=C["mute"], anchor="ls")

    foot_top = H_ - 96
    stat_top = foot_top - 186
    headline = keep_together(spec["headline"]).upper()
    room = stat_top - 24 - (y + 22)
    tall = lambda px, n: px * 0.8 + (n - 1) * round(px * 1.02) + px * 0.26
    sizes = [84, 78, 72, 66, 60, 54, 48, 44]
    px, lines = fit("display", headline, sizes, W, 3)
    while tall(px, len(lines)) > room and px > sizes[-1]:
        px, lines = fit("display", headline, [s for s in sizes if s < px], W, 3)
    f = font("display", px)
    if len(lines) > 1:   # balance the lines, as text-wrap: balance does on the page
        lo, hi = W / 3, W
        while hi - lo > 2:
            mid = (lo + hi) / 2
            if len(wrap(f, headline, mid)) <= len(lines): hi = mid
            else: lo = mid
        lines = wrap(f, headline, hi)
    y += 22 + px * 0.8
    for l in lines:
        d.text((X, y), l, font=f, fill=C["ink"], anchor="ls")
        y += round(px * 1.02)

    d.rectangle([X, stat_top, X + W, stat_top + 1], fill=C["strong"])
    n, gap = max(len(spec["stats"]), 1), 36
    col = (W - gap * (n - 1)) / n
    for i, s in enumerate(spec["stats"]):
        x = X + i * (col + gap)
        vp = 60
        while vp > 30 and font("display", vp).getlength(s["value"]) > col:
            vp -= 2
        d.text((x, stat_top + 76), s["value"], font=font("display", vp), fill=C["ink"], anchor="ls")
        lp, ll = fit("text400", s["label"], [21, 19, 17, 16, 15], col, 3)
        for j, l in enumerate(ll):
            d.text((x, stat_top + 112 + j * round(lp * 1.35)), l, font=font("text400", lp), fill=C["mute"], anchor="ls")

    d.rectangle([X, foot_top, X + W, foot_top], fill=C["rule"])
    fy = foot_top + 52
    a, b, site = "BACK THREE ", "LAB", f" · {SITE}"
    wa, wb, ws = font("brand", 30).getlength(a), font("brand", 30).getlength(b), font("text400", 20).getlength(site)
    bx = X + W - (wa + wb + ws)
    d.text((bx, fy), a, font=font("brand", 30), fill=C["ink"], anchor="ls")
    d.text((bx + wa, fy), b, font=font("brand", 30), fill=C["accent"], anchor="ls")
    d.text((bx + wa + wb, fy), site, font=font("text400", 20), fill=C["mute"], anchor="ls")
    meta = f"{spec['sample']} · {spec['date']}"
    mp, ml = fit("text400", meta, [20, 18, 16], W - (wa + wb + ws) - 32, 2)
    my = fy - mp * 0.7 if len(ml) > 1 else fy
    for j, l in enumerate(ml):
        d.text((X, my + j * round(mp * 1.3)), l, font=font("text400", mp), fill=C["mute"], anchor="ls")
    return im


def main() -> None:
    app = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))
    y, m, dd = map(int, app["generated"].split("-"))
    when = f"{dd} {date(y, m, dd):%b %Y}"
    live = app["simulation"].get("2026/27|live", {})
    sims = live.get("n_sims") or live.get("sims")
    pr = app["player_ratings"]
    stats = [
        {"value": f"{len(app['matches']):,}", "label": "matches with results"},
        {"value": str(len(app["all_teams"])), "label": "clubs rated by Elo"},
        {"value": f"{len(pr['players']):,}", "label": f"players with {pr['min_minutes']:,}+ minutes, compared by position"},
    ]
    if sims:
        stats.append({"value": f"{sims:,}", "label": "simulations of the 2026/27 league phase"})
    spec = {
        "kicker": "Champions League data desk",
        "headline": "Every club, player and match of the 36-team Champions League, 2024/25 onward",
        "stats": stats,
        "sample": ", ".join(sorted(app["seasons"])),
        "date": f"data to {when}",
    }
    render(spec).save(OUT, optimize=True)
    print(f"og.png redrawn: {len(app['matches'])} matches, data to {when}")


if __name__ == "__main__":
    main()
