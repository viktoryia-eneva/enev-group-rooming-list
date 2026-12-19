"""Enev Rooming logo: the Enev Group family logo (from Enev Dispatch's icon)
with the lower panel redrawn: ENEV ROOMING, a gold bed, the company line."""
import sys
from statistics import median
from PIL import Image, ImageDraw, ImageFilter, ImageFont

src, out = sys.argv[1], sys.argv[2]
K = 4                                   # draw at 4x, then scale down
base = Image.open(src).convert('RGB')
W = 512 * K
im = base.resize((W, W), Image.LANCZOS)
px = base.load()

# 1. Clear the old words and bus: each row gets the panel's own teal
clear = Image.new('RGB', (W, W))
cd = ImageDraw.Draw(clear)
for y in range(296, 470):
    teal = [px[x, y] for x in range(70, 442) if px[x, y][0] < 40 and px[x, y][2] > 60]
    if not teal:
        continue
    colour = tuple(int(median(c[i] for c in teal)) for i in range(3))
    cd.rectangle([0, y * K, W, (y + 1) * K], fill=colour)
mask = Image.new('L', (W, W), 0)
md = ImageDraw.Draw(mask)
md.ellipse([(256 - 218) * K, (256 - 218) * K, (256 + 218) * K, (256 + 218) * K], fill=255)  # inside the gold ring
md.rectangle([0, 0, W, 300 * K], fill=0)
mask = mask.filter(ImageFilter.GaussianBlur(5 * K))
im.paste(clear, (0, 0), mask)

# 2. Gold, like the rest of the family: light top, deep middle, light edge
def gold_fill(size):
    g = Image.new('RGB', size)
    d = ImageDraw.Draw(g)
    stops = [(0.0, (255, 244, 196)), (0.35, (236, 196, 104)), (0.62, (176, 122, 38)), (0.85, (226, 182, 92)), (1.0, (250, 226, 150))]
    for y in range(size[1]):
        t = y / max(1, size[1] - 1)
        for (a, ca), (b, cb) in zip(stops, stops[1:]):
            if a <= t <= b:
                f = (t - a) / (b - a)
                d.line([(0, y), (size[0], y)], fill=tuple(int(ca[i] + (cb[i] - ca[i]) * f) for i in range(3)))
                break
    return g

def paint(shape_mask, box):
    """Gold through a mask, with a soft dark shadow under it."""
    shadow = shape_mask.filter(ImageFilter.GaussianBlur(3 * K)).point(lambda v: int(v * 0.75))
    im.paste((3, 30, 36), (K * 2, K * 3), shadow)
    x0, y0, x1, y1 = box
    g = gold_fill((x1 - x0, y1 - y0))
    full = Image.new('RGB', (W, W))
    full.paste(g, (x0, y0))
    im.paste(full, (0, 0), shape_mask)

def text_mask(text, font, cy, spacing=0):
    m = Image.new('L', (W, W), 0)
    d = ImageDraw.Draw(m)
    widths = [d.textlength(ch, font=font) for ch in text]
    total = sum(widths) + spacing * (len(text) - 1)
    x = (W - total) / 2
    top, bottom = font.getbbox('ENVRG')[1], font.getbbox('ENVRG')[3]
    y = cy - (top + bottom) / 2
    for ch, w in zip(text, widths):
        d.text((x, y), ch, font=font, fill=255)
        x += w + spacing
    return m, (int((W - total) / 2), int(y + top), int((W + total) / 2) + 1, int(y + bottom) + 1)

title = ImageFont.truetype('C:/Windows/Fonts/BOOKOSB.TTF', 39 * K)
small = ImageFont.truetype('C:/Windows/Fonts/BOOKOSB.TTF', 15 * K)

m, box = text_mask('ENEV ROOMING', title, 333 * K, spacing=1 * K)
paint(m, box)

# 3. A line, a little gold bed, a line (Dispatch has a bus here)
icon = Image.new('L', (W, W), 0)
d = ImageDraw.Draw(icon)
cy = 384 * K
d.rounded_rectangle([118 * K, cy - 1.3 * K, 206 * K, cy + 1.3 * K], radius=K, fill=255)
d.rounded_rectangle([306 * K, cy - 1.3 * K, 394 * K, cy + 1.3 * K], radius=K, fill=255)
u = 1.5 * K                                # the bed, 48 x 31 units, headboard on the left
bx, by = 256 * K - 24 * u, cy - 2 * u
def r(x0, y0, x1, y1, rad=2):
    d.rounded_rectangle([bx + x0 * u, by + y0 * u, bx + x1 * u, by + y1 * u], radius=rad * u, fill=255)
r(0, -15, 6, 16)        # headboard
r(42, -2, 48, 16)       # footboard
r(4, -1, 46, 8, 3)      # mattress
r(9, -8, 20, -2.5, 3)   # pillow
r(21, -7, 45, -1.5, 3)  # blanket
paint(icon, (118 * K, int(cy - 26 * K), 394 * K, int(cy + 24 * K)))

m, box = text_mask('ENEV GROUP', small, 432 * K, spacing=3 * K)
paint(m, box)

final = im.resize((512, 512), Image.LANCZOS)
final.save(out)
print('saved', out)
