# Writes powerups.gif: the two power-ups the shooter uses, P (twin shot) and 1UP (a life), side by side in 32x32 cells,
# from the owner's Shikoku-44 chrome power-up pack (src/powerups/: rounded chrome squares, solid black inside). The
# pack's palette has the same 16 colors as the game's in another order, so pixels are remapped by RGB.
# Run from this folder: python3 make_powerups.py
from PIL import Image

GAME = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
        (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
out = Image.new('P', (64, 32))
out.putpalette([c for rgb in GAME for c in rgb])
for cell, name in enumerate(['01_P', '14_1UP']):
    src = Image.open(f'src/powerups/{name}.gif')
    pal = src.getpalette()
    remap = {i: GAME.index(tuple(pal[3 * i:3 * i + 3])) for i in range(16)}
    for y in range(32):
        for x in range(32):
            out.putpixel((cell * 32 + x, y), remap[src.getpixel((x, y))])
out.save('powerups.gif', transparency=0, optimize=False)
