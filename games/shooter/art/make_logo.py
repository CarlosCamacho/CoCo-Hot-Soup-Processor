# Writes logo.gif: the HYPER VALKYRIE title in angular, forward-leaning letters (cut like a blade at the stroke ends, the way
# Japanese arcade logos are), shaded like polished steel, with a one-pixel black outline; and the credit line in a small,
# thin font. Drawn here from strokes, no font file. Pixels are for the 160x200 screen, about 1.6 times as wide as high,
# so the letters are designed at real proportions and then squeezed to half width.
#
# Three pictures, one under the other in one sheet (the game cuts them apart with 'buffer'/'picload' areas):
#   rows  0-27  VALKYRIE, 144 x 28;   rows 28-43, x 0-67  HYPER, 68 x 16;   rows 28-34, x 72-139  BY CARLOS CAMACHO, 68 x 7
from PIL import Image, ImageDraw
PALETTE = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
           (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
S = 8                                     # supersampling

# Strokes on a 10 x 20 box per letter: (x0, y0, x1, y1). Verticals are thick, horizontals thinner (brush contrast).
L = {
 'H': [(1,0,1,20,'v'),(9,0,9,20,'v'),(1,10,9,9,'h')],
 'Y': [(0,0,5,10,'d'),(10,0,5,10,'d'),(5,9,5,20,'v')],
 'P': [(1,0,1,20,'v'),(1,1,8,1,'h'),(9,1,9,10,'v'),(1,10,8,10,'h')],
 'E': [(1,0,1,20,'v'),(1,1,10,1,'h'),(1,10,8,10,'h'),(1,19,10,19,'h')],
 'R': [(1,0,1,20,'v'),(1,1,8,1,'h'),(9,1,9,9,'v'),(1,10,8,10,'h'),(5,10,10,20,'d')],
 'V': [(0,0,5,20,'d'),(10,0,5,20,'d')],
 'A': [(5,0,0,20,'d'),(5,0,10,20,'d'),(2,13,8,13,'h')],
 'L': [(1,0,1,20,'v'),(1,19,10,19,'h')],
 'K': [(1,0,1,20,'v'),(10,0,2,11,'d'),(4,9,10,20,'d')],
 'I': [(5,0,5,20,'v')],
}
THICK = {'v': 2.3, 'd': 2.2, 'h': 1.9}

def word(text, lw, lh, gap, slant):
    """text in letters lw x lh (real pixels), returns a 1-bit mask at real pixel size (before the squeeze)."""
    W = len(text) * (lw + gap) + int(lh * slant) + 4
    im = Image.new('L', (W * S, lh * S), 0)
    d = ImageDraw.Draw(im)
    sx, sy = lw / 10, lh / 20
    for i, ch in enumerate(text):
        ox = 2 + i * (lw + gap)
        for x0, y0, x1, y1, k in L[ch]:
            t = THICK[k] * sx
            pts = []
            for (x, y) in ((x0, y0), (x1, y1)):
                X = ox + x * sx + (lh - y * sy) * slant      # lean forward
                pts.append((X * S, y * sy * S))
            d.line(pts, fill=255, width=int(t * S))
            # blade cut: the top of every stroke is sliced off on a slant
            top = min(pts, key=lambda p: p[1])
            d.polygon([(top[0] - 3 * S, top[1] - 1), (top[0] + 3 * S, top[1] - 1), (top[0] - 3 * S, top[1] + 1.2 * S)], fill=0)
        # an underside cut on the right of each letter for the brush feel
    m = im.resize((W, lh), Image.LANCZOS).point(lambda v: 255 if v > 110 else 0)
    bb = m.getbbox()
    return m.crop((bb[0], 0, bb[2], lh))

def squeeze(m):
    """Half width: a screen pixel is on if either of the two real pixels is."""
    W, H = m.size
    out = Image.new('L', ((W + 1) // 2, H), 0)
    for y in range(H):
        for x in range(0, W, 2):
            if m.getpixel((x, y)) or (x + 1 < W and m.getpixel((x + 1, y))): out.putpixel((x // 2, y), 255)
    return out

def steel(mask, w, h, bands):
    """Center the letters in w x h, shade them by row (bands: list of (until_fraction, entry)), outline in black."""
    pic = [[0] * w for _ in range(h)]
    mw, mh = mask.size
    ox, oy = (w - mw) // 2, (h - mh) // 2
    on = {(x + ox, y + oy) for y in range(mh) for x in range(mw) if mask.getpixel((x, y))}
    for (x, y) in on:
        f = (y - oy) / max(1, mh - 1)
        c = next(e for u, e in bands if f <= u)
        if (x, y - 1) not in on: c = 6                       # a bright top edge
        pic[y][x] = c
    for y in range(h):
        for x in range(w):
            if pic[y][x] == 0 and any((x + dx, y + dy) in on for dx in (-1, 0, 1) for dy in (-1, 0, 1)): pic[y][x] = 1
    return pic

# Chrome: light sky in the top half, a dark horizon, then a warm lower half.
BIG = [(0.18, 5), (0.40, 4), (0.50, 9), (0.56, 2), (0.70, 3), (0.86, 4), (1.0, 12)]
SMALL = [(0.25, 5), (0.5, 4), (0.62, 2), (0.85, 3), (1.0, 4)]
big = steel(squeeze(word('VALKYRIE', 27, 26, 7, 0.16)), 144, 28, BIG)
small = steel(squeeze(word('HYPER', 20, 14, 6, 0.16)), 68, 16, SMALL)

# The credit: a 3x5 font, one pixel thick, light gray (entry 5): small and plain, with a dark shadow one pixel right and
# down (entry 1) so it reads on any ground.
F = {'B': '110101110101110', 'Y': '101101010010010', 'C': '011100100100011', 'A': '010101111101101', 'R': '110101110101101',
     'L': '100100100100111', 'O': '010101101101010', 'S': '011100010001110', 'M': '101111111101101', 'H': '101101111101101', ' ': '0' * 15}
credit = [[0] * 68 for _ in range(7)]
text = 'BY CARLOS CAMACHO'
x0 = (68 - len(text) * 4 + 1) // 2
for i, ch in enumerate(text):
    for r in range(5):
        for c in range(3):
            if F[ch][r * 3 + c] == '1': credit[r][x0 + i * 4 + c] = 5
for r in range(6, 0, -1):
    for c in range(67, 0, -1):
        if credit[r][c] == 0 and credit[r - 1][c - 1] == 5: credit[r][c] = 1

im = Image.new('P', (144, 44), 0)
im.putpalette([c for rgb in PALETTE for c in rgb])
for y, row in enumerate(big):
    for x, v in enumerate(row): im.putpixel((x, y), v)
for y, row in enumerate(small):
    for x, v in enumerate(row): im.putpixel((x, 28 + y), v)
for y, row in enumerate(credit):
    for x, v in enumerate(row): im.putpixel((72 + x, 28 + y), v)
im.save('logo.gif', transparency=0, optimize=False)
