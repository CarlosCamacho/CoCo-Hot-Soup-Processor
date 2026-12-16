# Writes shot.gif: the player's laser, cut from the art pack's projectile sheet (6x20 at 20,18) with its blues turned
# magenta (palette entry 15), a color none of the stage grounds use, so the shots never blend into the terrain.
# Entries 7, 8 and 9 (dark, mid and light blue) become 15; the white core (5, 6) and the outline (1) stay.
# Run from this folder: python3 make_shot.py
from PIL import Image

src = Image.open('../../../assets/arcade-v11/01_ships_and_effects/projectiles_explosions.gif')
assert src.mode == 'P'
cut = src.crop((20, 18, 26, 38))
shot = Image.new('P', cut.size)
shot.putpalette(src.getpalette()[:48])
shot.putdata([15 if cut.getpixel((x, y)) in (7, 8, 9) else cut.getpixel((x, y)) for y in range(cut.height) for x in range(cut.width)])
shot.save('shot.gif', transparency=0, optimize=False)
