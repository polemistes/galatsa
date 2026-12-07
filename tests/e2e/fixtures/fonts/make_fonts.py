# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes the font files the tests of the presentation's own fonts use.

The glyphs are boxes, wider than the program's own fonts', so that a text in
them breaks its lines elsewhere and is seen to be in them. Made with
fontTools (https://github.com/fonttools/fonttools, MIT):

    python3 tests/e2e/fixtures/fonts/make_fonts.py

The files are written next to this script, and for the text extension's
unit tests into packages/extensions/text/test-fonts/ (a package's tests read
only files of their own package), and checked in.
"""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

HERE = Path(__file__).parent
OUT = [HERE, HERE.parents[3] / "packages" / "extensions" / "text" / "test-fonts"]
CHARS = [chr(c) for c in range(0x21, 0x7F)] + list("æøåÆØÅéü–’")
UPM = 1000
LICENSE = "Made for the tests of Galatsa. GPL-3.0-or-later, like the program."


def box(pen, width, bold, italic):
    """A box with a hole: the glyph of every character."""
    slant = 180 if italic else 0
    edge = 140 if bold else 70
    x0, x1, y0, y1 = 60, width - 60, 0, 700

    def shift(x, y):
        return (x + slant * y / 700, y)

    for points in (
        [(x0, y0), (x0, y1), (x1, y1), (x1, y0)],
        [(x0 + edge, y0 + edge), (x1 - edge, y0 + edge), (x1 - edge, y1 - edge), (x0 + edge, y1 - edge)],
    ):
        pen.moveTo(shift(*points[0]))
        for p in points[1:]:
            pen.lineTo(shift(*p))
        pen.closePath()


def build(path, family, style, *, bold=False, italic=False, fs_type=0, cff=False, flavor=None):
    width = 900 if bold else 800
    names = [".notdef", "space"] + [f"uni{ord(c):04X}" for c in CHARS]
    fb = FontBuilder(UPM, isTTF=not cff)
    fb.setupGlyphOrder(names)
    cmap = {0x20: "space"}
    cmap.update({ord(c): f"uni{ord(c):04X}" for c in CHARS})
    fb.setupCharacterMap(cmap)
    metrics = {n: (width, 60) for n in names}
    metrics["space"] = (400, 0)
    if cff:
        charstrings = {}
        for n in names:
            pen = T2CharStringPen(metrics[n][0], None)
            if n != "space":
                box(pen, width, bold, italic)
            charstrings[n] = pen.getCharString()
        fb.setupCFF(f"{family}-{style}".replace(" ", ""), {"FullName": f"{family} {style}"}, charstrings, {})
    else:
        glyphs = {}
        for n in names:
            pen = TTGlyphPen(None)
            if n != "space":
                box(pen, width, bold, italic)
            glyphs[n] = pen.glyph()
        fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=900, descent=-250)
    fb.setupNameTable(
        {
            "copyright": "Copyright the Galatsa authors",
            "familyName": family,
            "styleName": style,
            "uniqueFontIdentifier": f"{family} {style} test",
            "fullName": f"{family} {style}",
            "psName": f"{family}-{style}".replace(" ", ""),
            "licenseDescription": LICENSE,
            "licenseInfoURL": "https://www.gnu.org/licenses/gpl-3.0.html",
        }
    )
    selection = (0x20 if bold else 0) | (0x01 if italic else 0) or 0x40
    fb.setupOS2(
        usWeightClass=700 if bold else 400,
        fsType=fs_type,
        fsSelection=selection,
        sTypoAscender=900,
        sTypoDescender=-250,
        usWinAscent=900,
        usWinDescent=250,
    )
    fb.font["head"].macStyle = (1 if bold else 0) | (2 if italic else 0)
    fb.setupPost()
    if flavor:
        fb.font.flavor = flavor
    for out in OUT:
        out.mkdir(exist_ok=True)
        fb.save(out / path)


build("GalatsaBoxes-Regular.ttf", "Galatsa Boxes", "Regular")
build("GalatsaBoxes-Bold.ttf", "Galatsa Boxes", "Bold", bold=True)
build("GalatsaBoxes-Italic.woff", "Galatsa Boxes", "Italic", italic=True, flavor="woff")
build("GalatsaBoxes-BoldItalic.otf", "Galatsa Boxes", "Bold Italic", bold=True, italic=True, cff=True)
build("GalatsaRestricted-Regular.ttf", "Galatsa Restricted", "Regular", fs_type=0x2)
build("GalatsaPreview-Regular.otf", "Galatsa Preview", "Regular", fs_type=0x4, cff=True)
# Not a font: a WOFF2 header and nothing else, for the refusal.
for out in OUT:
    (out / "not-read.woff2").write_bytes(b"wOF2\x00\x01\x00\x00" + bytes(40))
