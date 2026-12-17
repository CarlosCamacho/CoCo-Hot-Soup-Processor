# Writes stations.gif: five ground stations as 16x24 map tiles, in the shooter's palette order. Run: python3 make_stations.py
# Source: the owner's Shikoku-44 stationary sprite pack (src/stations/; 48x56 cells, columns N NE E SE S SW W NW, row 0
# idle). The south-facing idle frame is cut to its bounds, every other column kept (the 160-wide screen's pixels are
# about twice as wide as high), squashed to at most 22 rows, and centered on a concrete pad (entry 2 with a black rim,
# entry 1) so it reads on every stage's ground. The pack's palette has the same 16 colors in another order: remapped by RGB.
#   0 supply bunker   1 fuel storage depot   2 pulse laser turret (fires)   3 twin missile pod (fires)   4 tracking radar dish
from PIL import Image

GAME = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
        (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
FILES = ['10_supply_bunker', '11_fuel_storage_depot', '04_pulse_laser_turret', '01_twin_missile_pod', '08_tracking_radar_dish']
W, H = 16, 24

out = Image.new('P', (W * len(FILES), H))
out.putpalette([c for rgb in GAME for c in rgb])
for k, name in enumerate(FILES):
    sheet = Image.open(f'src/stations/{name}.gif')
    pal = sheet.getpalette()
    remap = {i: GAME.index(tuple(pal[3 * i:3 * i + 3])) for i in range(16)}
    cell = [[remap[sheet.getpixel((4 * 48 + x, y))] for x in range(48)] for y in range(56)]
    xs = [x for y in range(56) for x in range(48) if cell[y][x]]
    ys = [y for y in range(56) for x in range(48) if cell[y][x]]
    x0, x1, y0, y1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
    cols = list(range(x0, x1, 2))
    h = min(y1 - y0, H - 2)
    rows = [y0 + (i * (y1 - y0)) // h for i in range(h)]
    ox, oy = (W - len(cols)) // 2, (H - h) // 2
    for y in range(H):
        for x in range(W):
            rim = x in (0, W - 1) or y in (0, H - 1)
            out.putpixel((k * W + x, y), 1 if rim else 2)
    for i, sy in enumerate(rows):
        for j, sx in enumerate(cols):
            v = cell[sy][sx]
            if v:
                out.putpixel((k * W + ox + j, oy + i), v)
out.save('stations.gif', optimize=False)
