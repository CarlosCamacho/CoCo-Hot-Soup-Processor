# Writes logo.gif: the HYPER VALKYRIE title in square, futuristic letters (one stroke weight, cut corners, a slit across
# the middle), shaded steel above the slit and sunset below, with a one-pixel black outline; and the credit line in a
# small, thin font. Drawn here from strokes, no font file. Pixels are for the 160x200 screen, about 1.6 times as wide as high,
# so the letters are designed at real proportions and then squeezed to half width.
#
# Three pictures, one under the other in one sheet (the game cuts them apart with 'buffer'/'picload' areas):
#   rows  0-27  VALKYRIE, 144 x 28;   rows 28-43, x 0-67  HYPER, 68 x 16;   rows 28-34, x 72-139  BY CARLOS CAMACHO, 68 x 7
from PIL import Image, ImageDraw
PALETTE = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
           (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
S = 8                                     # supersampling

# Futuristic letters: square, wide, one stroke weight, built from bars on a 10 x 14 grid (x0, y0, x1, y1, bars are
# filled boxes; 'd' entries are slanted bars given as a polygon). Outer corners are cut at 45 degrees (top left and
# bottom right), and a thin slit runs across every letter just below the middle, the way 80s arcade logos look.
V, B = 2.6, 2.4                            # vertical bar width, horizontal bar height (grid units)
D = lambda x0, y0, x1, y1, w: ('p', [(x0, y0), (x0 + w, y0), (x1 + w, y1), (x1, y1)])   # a slanted bar, w wide
L = {
 'H': [(0,0,V,14),(10-V,0,10,14),(0,5.8,10,5.8+B)],
 'Y': [(0,0,V,6),(10-V,0,10,6),(0,4,10,4+B),(5-V/2,4,5+V/2,14)],
 'P': [(0,0,V,14),(0,0,10,B),(10-V,0,10,8),(0,5.8,10,5.8+B)],
 'E': [(0,0,V,14),(0,0,10,B),(0,5.8,7.5,5.8+B),(0,14-B,10,14)],
 'R': [(0,0,V,14),(0,0,10,B),(10-V,0,10,8),(0,5.8,10,5.8+B),D(4.4,7,7.4,14,V)],
 'V': [(0,0,V,7),(10-V,0,10,7),D(0,6,3.7,14,V),D(10-V,6,6.3-V,14,V)],
 'A': [(0,0,V,14),(10-V,0,10,14),(0,0,10,B),(0,6.6,10,6.6+B)],
 'L': [(0,0,V,14),(0,14-B,10,14)],
 'K': [(0,0,V,14),D(V-.5,6.2,10-V,0,V),D(V-.5,6.2,10-V,14,V),(0,5.8,4,5.8+B)],
 'I': [(5-V/2,0,5+V/2,14)],
}
CUT = 2.2                                  # corner cut, grid units

def word(text, lw, lh, gap):
    """text in letters lw x lh (real pixels), returns a mask at real pixel size (before the squeeze)."""
    W = len(text) * (lw + gap) + 4
    im = Image.new('L', (W * S, lh * S), 0)
    d = ImageDraw.Draw(im)
    sx, sy = lw / 10, lh / 14
    for i, ch in enumerate(text):
        ox = 2 + i * (lw + gap)
        P = lambda x, y: ((ox + x * sx) * S, y * sy * S)
        for bar in L[ch]:
            if bar[0] == 'p': d.polygon([P(x, y) for x, y in bar[1]], fill=255)
            else:
                x0, y0, x1, y1 = bar
                d.rectangle([P(x0, y0), (P(x1, y1)[0] - 1, P(x1, y1)[1] - 1)], fill=255)
        c = CUT
        d.polygon([P(0, 0), P(c, 0), P(0, c)], fill=0)                       # top left
        d.polygon([P(10, 14), P(10 - c, 14), P(10, 14 - c)], fill=0)         # bottom right
    m = im.resize((W, lh), Image.LANCZOS).point(lambda v: 255 if v > 120 else 0)
    slit = int(lh * 0.62)
    for x in range(W): m.putpixel((x, slit), 0)                              # the slit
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

def chrome(mask, w, h, bands):
    """Center the letters in w x h, shade them by row (bands: (until_fraction, entry)), outline in black (entry 1)."""
    pic = [[0] * w for _ in range(h)]
    mw, mh = mask.size
    ox, oy = (w - mw) // 2, (h - mh) // 2
    on = {(x + ox, y + oy) for y in range(mh) for x in range(mw) if mask.getpixel((x, y))}
    for (x, y) in on:
        f = (y - oy) / max(1, mh - 1)
        c = next(e for u, e in bands if f <= u)
        if (x, y - 1) not in on: c = 6                       # a bright top edge on every bar
        pic[y][x] = c
    for y in range(h):
        for x in range(w):
            if pic[y][x] == 0 and any((x + dx, y + dy) in on for dx in (-1, 0, 1) for dy in (-1, 0, 1)): pic[y][x] = 1
    return pic

# Steel above the slit, a sunset below it (yellow to red). No blues: the menu turns entries 7-9 black.
BIG = [(0.20, 5), (0.40, 4), (0.57, 3), (0.70, 13), (0.85, 12), (1.0, 11)]
SMALL = [(0.25, 5), (0.5, 4), (0.62, 3), (0.80, 13), (1.0, 12)]
big = chrome(squeeze(word('VALKYRIE', 30, 26, 6)), 144, 28, BIG)
small = chrome(squeeze(word('HYPER', 22, 14, 5)), 68, 16, SMALL)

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
