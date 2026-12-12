# Writes hud-font.gif: ten 6x8 digits in one row, palette entry 6 (white), entry 0 transparent.
# Same 16-color palette as the art pack, so palette indexes mean the same thing on screen.
from PIL import Image
GLYPHS = [
 "01110 10001 10011 10101 11001 10001 01110",
 "00100 01100 00100 00100 00100 00100 01110",
 "01110 10001 00001 00010 00100 01000 11111",
 "11110 00001 00001 01110 00001 00001 11110",
 "00010 00110 01010 10010 11111 00010 00010",
 "11111 10000 11110 00001 00001 10001 01110",
 "00110 01000 10000 11110 10001 10001 01110",
 "11111 00001 00010 00100 01000 01000 01000",
 "01110 10001 10001 01110 10001 10001 01110",
 "01110 10001 10001 01111 00001 00010 01100",
]
PALETTE = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
           (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
im = Image.new('P', (60, 8), 0)
im.putpalette([c for rgb in PALETTE for c in rgb])
for d, g in enumerate(GLYPHS):
    for y, row in enumerate(g.split()):
        for x, ch in enumerate(row):
            if ch == '1': im.putpixel((d * 6 + x, y), 6)
im.save('hud-font.gif', transparency=0, optimize=False)
