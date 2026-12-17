# Writes stations.gif: 25 animation frames of five ground stations, as 16x24 map tiles in the shooter's palette order,
# and prints, for each station, the tile rows its frames differ in (the rows terrcell has to redraw for a new frame).
# Run: python3 make_stations.py
# Source: the owner's Shikoku-44 stationary sprite pack (src/stations/; 48x56 cells, columns N NE E SE S SW W NW,
# four animation rows). The art is about 21-27 pixels square, so it is kept at its own size: every other column (the
# 160-wide screen's pixels are about twice as wide as high) and every row, squashed only where it is taller than the
# tile's 24 rows. One crop box per station keeps its frames lined up. Each frame sits on a light concrete pad set into
# the ground (PAD below) so it reads on every stage's ground. The pack's palette has the same 16 colors in another
# order: remapped by RGB.
#   frames  0-3   supply bunker: closed, opening, open, closing (row 0-3, facing S)
#           4-7   fuel depot: the same four
#           8-13  pulse laser turret: aimed SW, S, SE (idle), then the same three firing
#          14-16  twin missile pod: idle, arming, launch (facing S)
#          17-24  tracking radar dish: idle, facing N, NE, E, SE, S, SW, W, NW (it turns)
from PIL import Image

GAME = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
        (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
N, NE, E, SE, S, SW, W, NW = range(8)
KINDS = [
    ('supply bunker', '10_supply_bunker', [(S, 0), (S, 1), (S, 2), (S, 3)]),
    ('fuel depot', '11_fuel_storage_depot', [(S, 0), (S, 1), (S, 2), (S, 3)]),
    ('laser turret', '04_pulse_laser_turret', [(SW, 0), (S, 0), (SE, 0), (SW, 2), (S, 2), (SE, 2)]),
    ('missile pod', '01_twin_missile_pod', [(S, 0), (S, 1), (S, 2)]),
    ('radar dish', '08_tracking_radar_dish', [(c, 0) for c in range(8)]),
]
W, H = 16, 24


def PAD(x, y):
    # A light concrete pad set into the ground: its top and left edges are the recess's shadow (entry 2), its lower and
    # right lip catches the light (entry 5). (A dark pad with a black rim all round read as a shadow: the station seemed
    # to float.) Light gray also keeps the mostly black and dark gray art clear.
    if (x, y) in ((0, H - 1), (W - 1, 0)):
        return 4
    if x == 0 or y == 0:
        return 2
    if x == W - 1 or y == H - 1:
        return 5
    return 4

tiles = []
for label, name, frames in KINDS:
    sheet = Image.open(f'src/stations/{name}.gif')
    pal = sheet.getpalette()
    remap = {i: GAME.index(tuple(pal[3 * i:3 * i + 3])) for i in range(16)}
    cells = [[[remap[sheet.getpixel((c * 48 + x, r * 56 + y))] for x in range(48)] for y in range(56)] for c, r in frames]
    xs = [x for cell in cells for y in range(56) for x in range(48) if cell[y][x]]
    ys = [y for cell in cells for y in range(56) for x in range(48) if cell[y][x]]
    x0, x1, y0, y1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
    cols = list(range(x0, x1, 2))[:W]
    h = min(y1 - y0, H)
    rows = [y0 + (i * (y1 - y0)) // h for i in range(h)]
    ox, oy = (W - len(cols)) // 2, (H - h) // 2
    first = len(tiles)
    for cell in cells:
        t = [[PAD(x, y) for x in range(W)] for y in range(H)]
        for i, sy in enumerate(rows):
            for j, sx in enumerate(cols):
                if cell[sy][sx]:
                    t[oy + i][ox + j] = cell[sy][sx]
        tiles.append(t)
    diff = [y for y in range(H) if any(tiles[a][y] != tiles[first][y] for a in range(first, len(tiles)))]
    print(f'{label}: frames {first}-{len(tiles) - 1}, rows that change {diff[0] if diff else 0}-{diff[-1] + 1 if diff else 0}')

out = Image.new('P', (W * len(tiles), H))
out.putpalette([c for rgb in GAME for c in rgb])
for k, t in enumerate(tiles):
    for y in range(H):
        for x in range(W):
            out.putpixel((k * W + x, y), t[y][x])
out.save('stations.gif', optimize=False)
