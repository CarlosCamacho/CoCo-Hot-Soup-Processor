# Writes terrain.gif: the shooter's ten background tiles in one row of 16x24 cells, in the art pack's 16-color palette
# (palette indexes mean the same thing on screen). Run from this folder: python3 make_terrain.py
#
# The sources are 32x32 seamless tiles in src/ (stone_metal, fire_lava, alien_world; supplied by the owner). Each chosen
# tile is squashed to 16x24 (the 160x200 screen's map tiles are 16 pixels wide; its pixels are about 1.6 times as wide
# as they are high, so 16x24 looks close to square, like the 32x32 source) and reduced to three
# palette entries by brightness share, mostly the darkest, so sprites stay easy to see:
#   tiles 0-3  stage 1, stone:  S11 S14 S15 S17  -> entries 7 (dark blue), 8 (blue), 9 (light blue); 62% / 32% / 6%
#              (blue stone: the ships are mostly navy and grays, entries 2-4, and vanished on gray stone)
#   tiles 4-6  stage 2, lava:   L1 L3 L4         -> entries 10 (dark red), 11 (red), 12 (orange);    65% / 30% / 5%
#   No ground uses entry 1 (near black): it is the sprites' outline, which vanished on grounds that were mostly black.
#   tiles 7-9  stage 3, alien:  A6 A8 A11        -> entries 2 (navy), 7 (blue), 14 (green);        62% / 28% / 10%
# (Sn = tile n of the stone sheet counted left to right, top to bottom; L and A likewise.)
from PIL import Image

PALETTE = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
           (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
SHEETS = {'S': 'src/stone_metal_20tiles_32px.png', 'L': 'src/fire_lava_8tiles_32px.png', 'A': 'src/alien_world_15tiles_32px.png'}
STAGES = [(['S11', 'S14', 'S15', 'S17'], [7, 8, 9], (0.62, 0.94)),
          (['L1', 'L3', 'L4'], [10, 11, 12], (0.65, 0.95)),
          (['A6', 'A8', 'A11'], [2, 7, 14], (0.62, 0.90))]
W, H = 16, 24

def tile(name):
    sheet = Image.open(SHEETS[name[0]]).convert('RGB')
    i = int(name[1:])
    x, y = (i % 4) * 32, (i // 4) * 32
    t = sheet.crop((x, y, x + 32, y + 32))
    # Seamless: resample a 3x3 repeat of the tile and keep the middle, so the filter wraps around the edges.
    big = Image.new('RGB', (96, 96))
    for i in range(3):
        for j in range(3):
            big.paste(t, (i * 32, j * 32))
    return big.resize((W * 3, H * 3), Image.BOX).crop((W, H, 2 * W, 2 * H))

lum = lambda p: 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2]
cells = []
for names, tones, shares in STAGES:
    for name in names:
        t = tile(name)
        px = [t.getpixel((x, y)) for y in range(H) for x in range(W)]
        ranked = sorted(lum(p) for p in px)
        cuts = [ranked[int(len(ranked) * s)] for s in shares]
        cells.append([tones[sum(lum(p) > c for c in cuts)] for p in px])

im = Image.new('P', (W * len(cells), H), 0)
im.putpalette([c for rgb in PALETTE for c in rgb])
for k, cell in enumerate(cells):
    for i, v in enumerate(cell):
        im.putpixel((k * W + i % W, i // W), v)
im.save('terrain.gif', optimize=False)
