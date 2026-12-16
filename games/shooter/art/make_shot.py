# Writes shot.gif: the player's laser, cut from the art pack's projectile sheet (6x20 at 20,18) with its blues turned
# magenta (palette entry 15), a color none of the stage grounds use, so the shots never blend into the terrain.
# Entries 5-9 (the white core and the blues) become 15, so the shot stays magenta once squashed to half width; the outline (1) stays.
# Run from this folder: python3 make_shot.py
from PIL import Image

src = Image.open('../../../assets/arcade-v11/01_ships_and_effects/projectiles_explosions.gif')
assert src.mode == 'P'
cut = src.crop((20, 18, 26, 38))
shot = Image.new('P', cut.size)
shot.putpalette(src.getpalette()[:48])
shot.putdata([15 if cut.getpixel((x, y)) in (5, 6, 7, 8, 9) else cut.getpixel((x, y)) for y in range(cut.height) for x in range(cut.width)])
shot.save('shot.gif', transparency=0, optimize=False)
