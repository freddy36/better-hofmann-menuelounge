#!/usr/bin/env python3
"""Regenerates the extension icons and the Chrome Web Store promo tile.

Optional tooling: the generated PNGs are committed, so this only needs to run
when the artwork changes. Requires Pillow (`pip install pillow`).

    python3 scripts/make-images.py

Outputs
    extension/icons/icon{16,32,48,128}.png
    docs/store/promo-small-440x280.png, promo-small-440x280-en.png

The 128 px icon follows the Chrome Web Store guideline of a 96 px artwork with
16 px of transparent padding; the smaller sizes fill the whole canvas because
they are shown in the toolbar and on chrome://extensions.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
GREEN = (26, 94, 58, 255)
RED = (200, 16, 46, 255)
WHITE = (255, 255, 255, 255)
SUPERSAMPLE = 8


def draw_mark(size: int, padding: int = 0) -> Image.Image:
    """The mark: green tile with rounded top, white "H", red base line."""
    scale = SUPERSAMPLE
    canvas = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    art = (size - 2 * padding) * scale
    origin = padding * scale
    unit = art / 128  # the artwork is specified on a 128 px grid

    def box(x0, y0, x1, y1):
        return [origin + x0 * unit, origin + y0 * unit, origin + x1 * unit - 1, origin + y1 * unit - 1]

    draw.rounded_rectangle(box(0, 0, 128, 128), radius=18 * unit, fill=GREEN,
                           corners=(True, True, False, False))
    draw.rectangle(box(0, 110, 128, 128), fill=RED)
    draw.rectangle(box(39, 30, 53, 88), fill=WHITE)  # left stem
    draw.rectangle(box(75, 30, 89, 88), fill=WHITE)  # right stem
    draw.rectangle(box(39, 52, 89, 63), fill=WHITE)  # crossbar
    return canvas.resize((size, size), Image.LANCZOS)


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    names = ["Inter-Bold.otf", "DejaVuSans-Bold.ttf"] if bold else ["Inter-Regular.otf", "DejaVuSans.ttf"]
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


SUBTITLES = {
    "": ("Inoffizielle Erweiterung", "für menuelounge.com"),
    "-en": ("Unofficial extension", "for menuelounge.com"),
}


def draw_promo_tile(subtitle: tuple[str, str]) -> Image.Image:
    """440x280 tile: mark plus name. No third-party logos or product photos."""
    scale = 2
    tile = Image.new("RGBA", (440 * scale, 280 * scale), GREEN)
    draw = ImageDraw.Draw(tile)
    draw.rectangle([0, 256 * scale, 440 * scale, 280 * scale], fill=RED)

    mark = draw_mark(96 * scale)
    plate = Image.new("RGBA", (120 * scale, 120 * scale), (0, 0, 0, 0))
    ImageDraw.Draw(plate).rounded_rectangle([0, 0, 120 * scale - 1, 120 * scale - 1],
                                            radius=22 * scale, fill=WHITE)
    tile.alpha_composite(plate, (32 * scale, 68 * scale))
    tile.alpha_composite(mark, (44 * scale, 80 * scale))

    x = 176 * scale
    draw.text((x, 78 * scale), "better Hofmann", font=font(27 * scale, bold=True), fill=WHITE)
    draw.text((x, 112 * scale), "MenueLounge", font=font(27 * scale, bold=True), fill=WHITE)
    draw.text((x, 158 * scale), subtitle[0], font=font(14 * scale), fill=(230, 240, 234, 255))
    draw.text((x, 178 * scale), subtitle[1], font=font(14 * scale), fill=(230, 240, 234, 255))
    return tile.resize((440, 280), Image.LANCZOS).convert("RGB")


def main() -> None:
    icons = ROOT / "extension" / "icons"
    icons.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48):
        draw_mark(size).save(icons / f"icon{size}.png")
    draw_mark(128, padding=16).save(icons / "icon128.png")

    store = ROOT / "docs" / "store"
    store.mkdir(parents=True, exist_ok=True)
    for suffix, subtitle in SUBTITLES.items():
        draw_promo_tile(subtitle).save(store / f"promo-small-440x280{suffix}.png")
    print("wrote icons to", icons, "and promo tile to", store)


if __name__ == "__main__":
    main()
