import os
import random
from PIL import Image, ImageDraw, ImageFont

CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
FONTS = [
    r"C:\Windows\Fonts\verdanab.ttf",
    r"C:\Windows\Fonts\tahomabd.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
]
FONTS = [f for f in FONTS if os.path.exists(f)]

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "synthetic_samples")


def render_captcha(code: str, rng: random.Random) -> Image.Image:
    w, h = 155, 50
    img = Image.new("RGB", (w, h), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    # scattered gray dots behind
    for _ in range(rng.randint(80, 130)):
        cx = rng.randint(2, w - 3)
        cy = rng.randint(2, h - 3)
        rad = rng.uniform(0.8, 3.0)
        lum = rng.randint(120, 235)
        draw.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=(lum, lum, lum))

    # tilted red glyphs
    x_cursor = 18
    for ch in code:
        fnt = ImageFont.truetype(rng.choice(FONTS), rng.randint(24, 28))
        patch = Image.new("RGBA", (40, 44), (255, 255, 255, 0))
        p_draw = ImageDraw.Draw(patch)
        p_draw.text((8, 6), ch, fill=(rng.randint(160, 200), 45, 45, 255), font=fnt)
        rot = patch.rotate(rng.uniform(-14, 14), resample=Image.BILINEAR)
        img.paste(rot, (x_cursor - 6, rng.randint(2, 8)), rot)
        x_cursor += rng.randint(22, 26)

    # occluding gray dots on top
    for _ in range(rng.randint(45, 75)):
        cx = rng.randint(10, w - 10)
        cy = rng.randint(6, h - 6)
        rad = rng.uniform(1.0, 3.2)
        lum = rng.randint(115, 230)
        draw.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=(lum, lum, lum))

    return img


def main(count: int = 8):
    os.makedirs(OUT_DIR, exist_ok=True)
    rng = random.Random(2026)
    for i in range(count):
        code = "".join(rng.choice(CHARS) for _ in range(5))
        im = render_captcha(code, rng)
        im.save(os.path.join(OUT_DIR, f"{i+1:02d}_{code}.png"))
    print(f"Generated {count} synthetic samples in {OUT_DIR}")


if __name__ == "__main__":
    main()
