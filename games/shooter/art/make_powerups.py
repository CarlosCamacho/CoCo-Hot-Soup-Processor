# Writes powerups.gif: the two power-ups the shooter uses (P at 0,0 and 1UP at 160,32 of the pack's powerups.gif) side by
# side in 32x32 cells, with everything inside the square border filled solid black (palette entry 1), so the letter
# reads on any ground. Pixels outside the border stay see-through (entry 0). Run from this folder: python3 make_powerups.py
from PIL import Image

src = Image.open('../../../assets/arcade-v11/01_ships_and_effects/powerups.gif')
assert src.mode == 'P'
out = Image.new('P', (64, 32))
out.putpalette(src.getpalette()[:48])
for cell, (sx, sy) in enumerate([(0, 0), (160, 32)]):
    px = [[src.getpixel((sx + x, sy + y)) for x in range(32)] for y in range(32)]
    # See-through pixels reachable from the edge without crossing the border are outside; the rest are inside.
    outside, todo = set(), [(x, y) for x in range(32) for y in (0, 31)] + [(x, y) for y in range(32) for x in (0, 31)]
    while todo:
        x, y = todo.pop()
        if (x, y) in outside or not (0 <= x < 32 and 0 <= y < 32) or px[y][x] != 0:
            continue
        outside.add((x, y))
        todo += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    for y in range(32):
        for x in range(32):
            v = px[y][x]
            out.putpixel((cell * 32 + x, y), 1 if v == 0 and (x, y) not in outside else v)
out.save('powerups.gif', transparency=0, optimize=False)
