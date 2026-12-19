# Writes hud-font.gif: ten digits, then the letters G A M E O V R, then C H S P T F I U N D Q B W K Y L %, bold, each with a one-pixel black outline, in one row of
# 8x10 cells. Palette entry 6 (white) is the letter, entry 1 (near black) the outline, entry 0 see-through; the same
# 16-color palette as the art pack, so palette indexes mean the same thing on screen.
#
# Bold: every pixel of the 5x7 glyph is also drawn one pixel to the right and one down (so strokes are two pixels thick),
# which makes a 6x8 shape. The outline is the ring of pixels touching it, so the cell is 8x10.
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
 "01110 10001 10000 10000 10111 10001 01110",   # G
 "01110 10001 10001 11111 10001 10001 10001",   # A
 "10001 11011 10101 10101 10001 10001 10001",   # M
 "11111 10000 10000 11110 10000 10000 11111",   # E
 "01110 10001 10001 10001 10001 10001 01110",   # O
 "10001 10001 10001 10001 10001 01010 00100",   # V
 "11110 10001 10001 11110 10100 10010 10001",   # R
 "01110 10001 10000 10000 10000 10001 01110",   # C
 "10001 10001 10001 11111 10001 10001 10001",   # H
 "01111 10000 10000 01110 00001 00001 11110",   # S
 "11110 10001 10001 11110 10000 10000 10000",   # P
 "11111 00100 00100 00100 00100 00100 00100",   # T
 "11111 10000 10000 11110 10000 10000 10000",   # F
 "01110 00100 00100 00100 00100 00100 01110",   # I
 "10001 10001 10001 10001 10001 10001 01110",   # U
 "10001 11001 10101 10011 10001 10001 10001",   # N
 "11110 10001 10001 10001 10001 10001 11110",   # D
 "01110 10001 10001 10001 10101 10010 01101",   # Q
 "11110 10001 10001 11110 10001 10001 11110",   # B
 "10001 10001 10001 10101 10101 11011 10001",   # W
 "10001 10010 10100 11000 10100 10010 10001",   # K
 "10001 10001 01010 00100 00100 00100 00100",   # Y
 "10000 10000 10000 10000 10000 10000 11111",   # L
 "110000 110001 000010 000100 001000 010000 100011 000011",   # % (drawn at full size: not made bold)
]
PALETTE = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
           (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
CW, CH = 8, 10
im = Image.new('P', (len(GLYPHS) * CW, CH), 0)
im.putpalette([c for rgb in PALETTE for c in rgb])
for d, g in enumerate(GLYPHS):
    on = set()
    full = len(g.split()) == 8                                           # a 6x8 glyph is drawn as it is
    for y, row in enumerate(g.split()):
        for x, ch in enumerate(row):
            if ch == '1':
                for dy in ((0,) if full else (0, 1)):
                    for dx in ((0,) if full else (0, 1)): on.add((x + dx + 1, y + dy + 1))     # +1: room for the outline
    for y in range(CH):
        for x in range(CW):
            if (x, y) in on: v = 6
            elif any((x + dx, y + dy) in on for dx in (-1, 0, 1) for dy in (-1, 0, 1)): v = 1
            else: continue
            im.putpixel((d * CW + x, y), v)
im.save('hud-font.gif', transparency=0, optimize=False)
