"""Builds 1200x630 blog cover images from gameplay screenshots.

Usage: python3 tools/make-covers.py <screenshot dir>
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).parent
OUT = HERE.parent / 'public/img/blog'
TITLE = ImageFont.truetype(str(HERE / 'fonts/LilitaOne-Regular.ttf'), 88)
KICK = ImageFont.truetype(str(HERE / 'fonts/LilitaOne-Regular.ttf'), 34)
SMALL = ImageFont.truetype(str(HERE / 'fonts/Nunito.ttf'), 28)
SMALL.set_variation_by_name('Black')
ICON = Image.open(HERE.parent / 'public/img/icon.png').convert('RGBA').resize((64, 64))
YELLOW, GREEN, WHITE = (255, 204, 51), (88, 204, 2), (255, 255, 255)
W, H = 1200, 630


def cover_crop(img):
    """Scales and crops to fill 1200x630, keeping the middle."""
    scale = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    x, y = (img.width - W) // 2, (img.height - H) // 2
    return img.crop((x, y, x + W, y + H))


def shadow_text(base, xy, text, font, fill):
    layer = Image.new('RGBA', base.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((xy[0] + 5, xy[1] + 7), text, font=font, fill=(20, 6, 40, 230))
    base.alpha_composite(layer.filter(ImageFilter.GaussianBlur(3)))
    ImageDraw.Draw(base).text(xy, text, font=font, fill=fill, stroke_width=4, stroke_fill=(30, 10, 60))


def make(shot, kicker, lines, out):
    src = Image.open(shot).convert('RGB')
    # Trim the in game HUD at the top and the room bar at the bottom.
    src = src.crop((40, round(src.height * 0.1), src.width - 40, round(src.height * 0.9)))
    img = cover_crop(src).convert('RGBA')
    shade = Image.new('RGBA', (W, H))
    d = ImageDraw.Draw(shade)
    for x in range(W):
        a = int(235 * max(0.0, 1 - x / (W * 0.78)) ** 1.2)
        d.line([(x, 0), (x, H)], fill=(26, 10, 52, a))
    img.alpha_composite(shade)

    img.alpha_composite(ICON, (56, 44))
    ImageDraw.Draw(img).text((134, 54), 'BombGang', font=KICK, fill=WHITE)

    y = 150
    shadow_text(img, (60, y), kicker.upper(), KICK, YELLOW)
    y += 56
    for i, line in enumerate(lines):
        shadow_text(img, (56, y), line, TITLE, GREEN if i == len(lines) - 1 else WHITE)
        y += 96

    pill = 'playbombsquad.com'
    d = ImageDraw.Draw(img)
    tw = d.textlength(pill, font=SMALL)
    d.rounded_rectangle((56, H - 92, 56 + tw + 48, H - 40), radius=26, fill=GREEN)
    d.text((80, H - 88), pill, font=SMALL, fill=WHITE)

    badge = Image.new('RGBA', (300, 120), (0, 0, 0, 0))
    b = ImageDraw.Draw(badge)
    b.rounded_rectangle((8, 8, 292, 112), radius=30, fill=YELLOW, outline=(30, 10, 60), width=5)
    b.text((150, 60), 'PLAY FREE', font=KICK, fill=(30, 10, 60), anchor='mm')
    badge = badge.rotate(-8, expand=True, resample=Image.BICUBIC)
    img.alpha_composite(badge, (W - badge.width - 40, H - badge.height - 30))

    img.convert('RGB').save(out, quality=86, optimize=True, progressive=True)


if __name__ == '__main__':
    shots = Path(sys.argv[1])
    for c in json.loads((HERE / 'covers.json').read_text()):
        make(shots / c['shot'], c['kicker'], c['lines'], OUT / c['out'])
        print('wrote', c['out'])
