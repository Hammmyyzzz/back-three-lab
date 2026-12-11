"""Design tokens: every font family, font size and colour on the site comes from the :root block of web/src/styles.css.

Fails if a font-family, font-size or colour literal is written anywhere else: the rest of styles.css, the React
components, the canvas card (web/src/components/card.ts) or the link-preview image (pipeline/og_image.py). Canvas
pixel sizes in card.ts and og_image.py are the 1200×675 card's own geometry and are not checked; their colours and
families are. The tokens are listed in README.md under "Design".
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "web" / "src"
STYLES = SRC / "styles.css"

COLOUR = re.compile(r"#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(")
NAMED = re.compile(r"(?<![\w-])(?:white|black|red|blue|green|orange|grey|gray|navy|silver)(?![\w-])", re.I)
LENGTH = re.compile(r"(?<![\w-])\d*\.?\d+(?:px|em|rem|pt|vw|%)")


def split_styles():
    css = re.sub(r"/\*.*?\*/", "", STYLES.read_text(encoding="utf-8"), flags=re.S)
    start = css.index(":root {")
    end = css.index("}", start)
    return css[start:end], css[:start] + css[end + 1:]


def declarations(css):
    for m in re.finditer(r"([\w-]+)\s*:\s*([^;{}]+)", css):
        yield m.group(1).strip().lower(), m.group(2).strip()


class Tokens(unittest.TestCase):
    def test_root_defines_the_scale(self):
        root, _ = split_styles()
        defined = set(re.findall(r"--([\w-]+)\s*:", root))
        for t in ["bg", "ink", "mute", "accent", "support", "display", "text", "mono", "fs-xs", "fs-sm", "fs-md", "fs-lg",
                  "fs-h1", "fs-h2", "fs-h3", "w-regular", "w-bold", "radius", "control-h", "sp-1", "sp-4", "line"]:
            self.assertIn(t, defined, f"token --{t} missing from :root")
        text_sizes = [t for t in defined if re.fullmatch(r"fs-(xs|sm|md|lg)", t)]
        self.assertEqual(len(text_sizes), 4, "the text type scale is four sizes")

    def test_stylesheet_uses_only_tokens(self):
        _, rest = split_styles()
        bad = []
        for prop, val in declarations(rest):
            if prop.startswith("--"):
                bad.append(f"token defined outside :root: --{prop}")
            if prop in ("mask-image", "-webkit-mask-image"):
                continue  # alpha masks: only the alpha of the colour matters
            if COLOUR.search(val) or NAMED.search(val):
                bad.append(f"colour literal: {prop}: {val}")
            if prop == "font-family" and not re.fullmatch(r"var\(--(display|text|mono)\)|inherit", val):
                bad.append(f"font-family: {val}")
            if prop == "font-size" and not re.fullmatch(r"var\(--fs-[\w-]+\)|inherit", val):
                bad.append(f"font-size: {val}")
            if prop == "font":
                if not re.search(r"var\(--(display|text|mono)\)|^inherit$", val):
                    bad.append(f"font without a family token: {val}")
                if re.search(r"\b\d00\b|\b(bold|normal)\b", re.sub(r"var\([^)]*\)", "", val)):
                    bad.append(f"font weight literal: {val}")
                size = re.sub(r"/[^\s]+", "", val)  # drop the line-height after the slash
                if LENGTH.search(size):
                    bad.append(f"font size literal: {val}")
            if prop == "font-weight" and not re.fullmatch(r"var\(--w-[\w-]+\)|inherit", val):
                bad.append(f"font-weight: {val}")
        self.assertEqual(bad, [], "\n".join(bad))

    def test_components_use_only_tokens(self):
        bad = []
        for f in sorted(SRC.rglob("*.ts*")):
            text = f.read_text(encoding="utf-8")
            rel = f.relative_to(ROOT).as_posix()
            for i, line in enumerate(text.splitlines(), 1):
                code = re.sub(r"//.*$", "", line)
                if COLOUR.search(code):
                    bad.append(f"{rel}:{i} colour literal")
                if re.search(r"\b(fontSize|fontFamily|fontWeight|letterSpacing|color|background|fill|stroke)\s*:", code) and "style=" in code:
                    bad.append(f"{rel}:{i} inline font or colour style")
                if re.search(r'\b(fill|stroke)="(?!none")', code):
                    bad.append(f"{rel}:{i} SVG colour attribute (use a class)")
                # "Inter" is also a club: a quoted club name ("Inter", "Inter Milan") is not a font family.
                fonts = re.sub(r'"Inter( Milan)?"', "", code)
                if re.search(r"(Barlow|Inter\b|Big Shoulders|Public Sans|JetBrains|Arial|Helvetica|monospace|sans-serif)", fonts) and f.name != "card.ts":
                    bad.append(f"{rel}:{i} font family named in a component")
        card = (SRC / "components" / "card.ts").read_text(encoding="utf-8")
        self.assertNotRegex(card, r"[\"'](?:Barlow|Inter|Big Shoulders|Public Sans|JetBrains|Arial)", "card.ts names a font family instead of reading the tokens")
        self.assertNotRegex(card, r"`[1-9]00 ", "card.ts writes a font weight instead of the weight tokens")
        self.assertEqual(bad, [], "\n".join(bad))

    def test_link_preview_reads_the_tokens(self):
        og = (ROOT / "pipeline" / "og_image.py").read_text(encoding="utf-8")
        self.assertIsNone(COLOUR.search(og), "og_image.py has its own colours instead of reading styles.css")


if __name__ == "__main__":
    unittest.main()
