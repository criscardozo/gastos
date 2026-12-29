#!/usr/bin/env python3
"""Draw the two source drawings, ./source/icon-light.svg and icon-dark.svg.

Run:  python3 docs/design/app-icon/draw-source.py
Needs `fonttools`, which Homebrew's python will not `pip install` globally:
    python3 -m venv /tmp/icon-venv && /tmp/icon-venv/bin/pip install fonttools
    /tmp/icon-venv/bin/python docs/design/app-icon/draw-source.py
Then run build-icon.py (every shipped icon) and build-banner.py (the README
banner) — all three, in that order, whenever the mark changes.

The mark (Cristian, 28/12/2026: «algo simple y directo» — the house, with a
peso sign): a house and, cut into it, a "$". It replaced a house under a budget
gauge with a heart in it, which read as three things at home-screen size.

Why this is a script and not two hand-written SVGs:

- **The "$" is the app's own.** It is the dollar glyph of Outfit, the typeface
  the app is set in, at the 800 weight, read from the copy the iOS target
  bundles and written as a PATH. A <text> element would render in whatever
  font the viewer has — and Xcode's SVG assets have none.
- **Centred by arithmetic.** The house's bounding box is centred on the canvas
  in both axes. The sign is centred on the house horizontally by its INK (a
  glyph's advance box is not its ink: centring by `text-anchor` left it a unit
  to the left) and sits SIGN_DROP below the house's box centre.
- **Both appearances from one drawing**, so they cannot drift.
"""
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.resolve().parents[2]
FONT = REPO / "apps/ios/Gastos/Resources/Fonts/Outfit-Variable.ttf"

# docs/design/tokens.md: accent, and the icon's own dark field.
CORAL = "#FF5C39"
WHITE = "#FFFFFF"
NIGHT = "#1A1614"

CANVAS = 512
CENTRE = CANVAS / 2

# The house on the 512 grid, its bounding box centred on the canvas: 97..415
# across (the roof's round caps) and 124.5..387.5 down (roof apex to floor).
# HOUSE_BOX is that box (x0, y0, x1, y1) for whoever lays the mark out — the
# banner does — so nobody types its width and height a second time.
HOUSE_BOX = (97.0, 124.5, 415.0, 387.5)
ROOF_STROKE = 42
ROOF = "M118 263.5 L256 145.5 L394 263.5"
ROOF_FILL = "150,257.5 256,163.5 362,257.5"
BODY = "M150 250.5 H362 V365.5 a22 22 0 0 1 -22 22 H172 a22 22 0 0 1 -22 -22 Z"

# The farthest the house reaches from the canvas centre: the body's rounded
# bottom corners, sqrt(84² + 109.5²) + 22. build-icon.py checks its safe areas
# against this.
REACH = 160.0

# The sign: cap size in canvas units, and how far below the house's box centre
# its ink is centred. Dead centre put it up under the roof's apex, where the
# house is narrowest; 15.6 is the distance from the box centre to the house's
# centre of AREA (measured from a render, before the house was moved to the
# canvas centre: 276.1 against 260.5), which is where the eye puts the middle
# of a shape that is heavier at the bottom.
SIGN_SIZE = 150
SIGN_DROP = 15.6
SIGN_WEIGHT = 800


def house(fill: str) -> str:
    return (
        f'<polygon points="{ROOF_FILL}" fill="{fill}"/>'
        f'<path d="{ROOF}" fill="none" stroke="{fill}" stroke-width="{ROOF_STROKE}" '
        'stroke-linecap="round" stroke-linejoin="round"/>'
        f'<path d="{BODY}" fill="{fill}"/>'
    )


def sign(fill: str) -> str:
    """Outfit's "$" as a path, its ink centred where the docstring says."""
    try:
        from fontTools.pens.boundsPen import BoundsPen
        from fontTools.pens.svgPathPen import SVGPathPen
        from fontTools.ttLib import TTFont
        from fontTools.varLib.instancer import instantiateVariableFont
    except ModuleNotFoundError:
        raise SystemExit(
            "fonttools is not installed for this python. It draws the \"$\" from the app's font.\n"
            "  python3 -m venv /tmp/icon-venv && /tmp/icon-venv/bin/pip install fonttools\n"
            "  then run this script with /tmp/icon-venv/bin/python"
        ) from None

    font = instantiateVariableFont(TTFont(FONT), {"wght": SIGN_WEIGHT}, inplace=False)
    glyphs = font.getGlyphSet()
    glyph = glyphs[font.getBestCmap()[ord("$")]]
    bounds = BoundsPen(glyphs)
    glyph.draw(bounds)
    x0, y0, x1, y1 = bounds.bounds
    pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
    glyph.draw(pen)
    s = SIGN_SIZE / font["head"].unitsPerEm
    # Font units have y up; the canvas has y down.
    tx = CENTRE - s * (x0 + x1) / 2
    ty = CENTRE + SIGN_DROP + s * (y0 + y1) / 2
    return (
        f'<path d="{pen.getCommands()}" fill="{fill}" '
        f'transform="translate({tx:.2f} {ty:.2f}) scale({s:.4f} {-s:.4f})"/>'
    )


def drawing(field: str, house_fill: str) -> str:
    # The field is the FIRST <rect>: build-icon.py reads it as the field and
    # everything after it as the art. The sign takes the field's colour, which
    # is what makes it read as cut out of the house.
    return (
        f'<svg width="{CANVAS}" height="{CANVAS}" viewBox="0 0 {CANVAS} {CANVAS}" '
        'xmlns="http://www.w3.org/2000/svg">\n'
        "  <!-- GENERATED by draw-source.py: edit that, not this. -->\n"
        f'  <rect width="{CANVAS}" height="{CANVAS}" rx="115" fill="{field}" />\n'
        f"  {house(house_fill)}\n"
        f"  {sign(field)}\n"
        "</svg>\n"
    )


def main() -> None:
    for theme, field, fill in (("light", CORAL, WHITE), ("dark", NIGHT, CORAL)):
        path = HERE / "source" / f"icon-{theme}.svg"
        path.write_text(drawing(field, fill))
        print(f"  {path.relative_to(REPO)}")


if __name__ == "__main__":
    main()
