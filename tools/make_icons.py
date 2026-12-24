"""Build the extension icons from one vector-like master drawing."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


ROOT = Path(__file__).resolve().parents[1]
ICON_DIR = ROOT / "extension" / "icons"
MASTER_SIZE = 1024
FONT_CANDIDATES = [
    Path(r"C:\Windows\Fonts\segoeuib.ttf"),
    Path(r"C:\Windows\Fonts\arialbd.ttf"),
]


def diagonal_gradient(size: int, top_left: tuple[int, int, int], bottom_right: tuple[int, int, int]) -> Image.Image:
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    t = np.clip((x * 0.58 + y * 0.42) / (size - 1), 0.0, 1.0)
    # A small smoothstep makes the middle colour feel richer, not muddy.
    t = t * t * (3.0 - 2.0 * t)
    top_left_arr = np.array(top_left, dtype=np.float32)
    bottom_right_arr = np.array(bottom_right, dtype=np.float32)
    rgb = top_left_arr[None, None, :] * (1.0 - t[..., None]) + bottom_right_arr[None, None, :] * t[..., None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)), "RGB").convert("RGBA")


def rounded_mask(size: int, inset: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((inset, inset, size - inset - 1, size - inset - 1), radius=radius, fill=255)
    return mask


def find_ruble_font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if not path.exists():
            continue
        font = ImageFont.truetype(str(path), size)
        if font.getmask("₽").getbbox() is not None:
            return font
    raise RuntimeError("No installed font has the Russian ruble sign (₽)")


def build_master() -> Image.Image:
    size = MASTER_SIZE
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # Rounded indigo tile.
    tile = diagonal_gradient(size, (105, 78, 255), (43, 24, 124))
    tile.putalpha(rounded_mask(size, 42, 218))
    canvas.alpha_composite(tile)

    # Soft light pools add depth without adding visual noise at 16 px.
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((575, -150, 1120, 395), fill=(115, 101, 255, 125))
    gd.ellipse((-210, 560, 430, 1200), fill=(39, 208, 185, 54))
    glow = glow.filter(ImageFilter.GaussianBlur(95))
    glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", (size, size), 0), rounded_mask(size, 42, 218)))
    canvas.alpha_composite(glow)

    # Thin luminous orbit behind the pin.
    orbit = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    od = ImageDraw.Draw(orbit)
    od.ellipse((110, 84, 922, 896), outline=(255, 255, 255, 27), width=5)
    od.ellipse((162, 136, 870, 844), outline=(255, 255, 255, 16), width=3)
    canvas.alpha_composite(orbit)

    # Pin geometry: round head plus pointed stem, unioned by drawing the same
    # fill on both shapes.
    pin_points = [(332, 500), (692, 500), (512, 842)]
    pin_shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(pin_shadow)
    sd.ellipse((273, 233, 751, 711), fill=(17, 8, 62, 150))
    sd.polygon([(323, 515), (701, 515), (512, 868)], fill=(17, 8, 62, 150))
    pin_shadow = pin_shadow.filter(ImageFilter.GaussianBlur(26))
    canvas.alpha_composite(pin_shadow)

    pin = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    pd = ImageDraw.Draw(pin)
    pin_colour = (253, 252, 255, 255)
    pd.ellipse((277, 212, 747, 682), fill=pin_colour)
    pd.polygon(pin_points, fill=pin_colour)
    canvas.alpha_composite(pin)

    # Cut-out head with a bright ruble sign.
    cutout = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    cd = ImageDraw.Draw(cutout)
    cd.ellipse((354, 289, 670, 605), fill=(55, 31, 151, 255))
    canvas.alpha_composite(cutout)

    font = find_ruble_font(190)
    sign_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(sign_layer)
    bbox = sdraw.textbbox((0, 0), "₽", font=font)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    tx = 512 - text_w / 2 - bbox[0]
    ty = 446 - text_h / 2 - bbox[1]
    sdraw.text((tx, ty), "₽", font=font, fill=(255, 255, 255, 255))
    canvas.alpha_composite(sign_layer)

    # A small mint status dot echoes the badge shown on the map.
    dot = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dot)
    dd.ellipse((704, 172, 842, 310), fill=(17, 12, 71, 255))
    dd.ellipse((721, 189, 825, 293), fill=(73, 226, 193, 255))
    canvas.alpha_composite(dot)

    return canvas


def main() -> None:
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    master = build_master()
    master.save(ICON_DIR / "icon-master.png", optimize=True)

    for size in (16, 32, 48, 128):
        icon = master.resize((size, size), Image.Resampling.LANCZOS)
        if size <= 32:
            icon = icon.filter(ImageFilter.UnsharpMask(radius=0.55, percent=55, threshold=1))
        icon.save(ICON_DIR / f"icon{size}.png", optimize=True)

    print("Icons written to", ICON_DIR)
    for path in sorted(ICON_DIR.glob("icon*.png")):
        with Image.open(path) as image:
            print(f"  {path.name}: {image.size[0]}x{image.size[1]}")


if __name__ == "__main__":
    main()
