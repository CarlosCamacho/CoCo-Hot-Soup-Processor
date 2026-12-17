# Writes stations-compare.png: each station frame from the owner's Shikoku-44 sheets (src/stations/) next to the 16x24
# map tile make_stations.py made from it. Run: python3 make_compare.py (after make_stations.py)
from PIL import Image, ImageDraw
ART = ''
OUT = 'stations-compare.png'
GAME = [(255,0,255),(17,14,27),(48,43,69),(91,84,120),(153,146,179),(222,221,235),(255,255,244),(25,42,145),
        (48,102,224),(92,198,255),(144,24,45),(239,65,48),(255,154,43),(255,226,104),(76,147,92),(177,60,180)]
DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
N, NE, E, SE, S, SW, W_, NW = range(8)
KINDS = [
    ('Supply bunker (10_supply_bunker)', '10_supply_bunker', [(S, 0, 'closed'), (S, 1, 'opening'), (S, 2, 'open'), (S, 3, 'closing')], 0),
    ('Fuel depot (11_fuel_storage_depot)', '11_fuel_storage_depot', [(S, 0, 'closed'), (S, 1, 'opening'), (S, 2, 'open'), (S, 3, 'closing')], 4),
    ('Laser turret (04_pulse_laser_turret)', '04_pulse_laser_turret', [(SW, 0, 'aim SW'), (S, 0, 'aim S'), (SE, 0, 'aim SE'), (SW, 2, 'fire SW'), (S, 2, 'fire S'), (SE, 2, 'fire SE')], 8),
    ('Missile pod (01_twin_missile_pod)', '01_twin_missile_pod', [(S, 0, 'idle'), (S, 1, 'arming'), (S, 2, 'launch')], 14),
    ('Radar dish (08_tracking_radar_dish)', '08_tracking_radar_dish', [(c, 0, DIRS[c]) for c in range(8)], 17),
]
Z = 3                                   # original: 48x56 cell at 3x = 144x168
TW, TH = 16 * 2 * Z, 24 * Z             # converted: 16x24 tile, each pixel 2 wide (the 160-wide screen), at 3x
COL = 150
st = Image.open(ART + 'stations.gif')
terr = Image.open(ART + 'terrain.gif')
STAGE_GROUND = {0: 0, 1: 0, 2: 0, 3: 4, 4: 7}   # the main ground tile of a stage that uses the station
rows_h = [30 + 168 + 8 + TH + 30 for _ in KINDS]
img = Image.new('RGB', (40 + COL * 8, sum(rows_h) + 40), (40, 40, 48))
d = ImageDraw.Draw(img)
d.text((10, 8), 'Top of each row: your Shikoku-44 frame (48x56 cell). Below it: the 16x24 map tile the game draws, on a stage ground (double-wide pixels, as on the screen).', fill=(255, 255, 255))
y0 = 30
for n, (label, name, frames, first) in enumerate(KINDS):
    g = STAGE_GROUND[n]
    d.text((10, y0), label, fill=(255, 226, 104))
    sheet = Image.open(ART + f'src/stations/{name}.gif').convert('RGBA')
    for i, (c, r, tag) in enumerate(frames):
        x = 20 + i * COL
        cell = sheet.crop((c * 48, r * 56, c * 48 + 48, r * 56 + 56)).resize((48 * Z, 56 * Z), Image.NEAREST)
        bg = Image.new('RGBA', cell.size, (70, 70, 80, 255)); bg.alpha_composite(cell)
        img.paste(bg.convert('RGB'), (x, y0 + 14))
        k = first + i
        tile = Image.new('RGB', (16, 24))
        for ty in range(24):
            for tx in range(16):
                v = st.getpixel((k * 16 + tx, ty))
                tile.putpixel((tx, ty), GAME[v or terr.getpixel((g * 16 + tx, ty))])   # 0: the stage's ground shows through
        img.paste(tile.resize((TW, TH), Image.NEAREST), (x + (48 * Z - TW) // 2, y0 + 14 + 168 + 8))
        d.text((x, y0 + 14 + 168 + 8 + TH + 2), f'{tag}  (tile {10 + k})', fill=(200, 200, 210))
    y0 += 30 + 168 + 8 + TH + 30
img.save(OUT)
print(img.size)
