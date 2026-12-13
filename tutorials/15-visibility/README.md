# 15 Making sprites easy to see

Half-size sprites on a busy background are hard to spot. This lesson uses three tools, all options on commands you already know. Add the numbers together to use more than one.

| Command | Flag | What it does |
|---|---|---|
| `sprload` | 1 | even x only (smaller, faster code) |
| `sprload` | 2 | half size |
| `sprload` | 4 | a one-pixel black outline round the shape; the sprite is 2 pixels wider and higher |
| `sprload` | 8 | thick half size: a 2x2 block is kept if any of its four pixels is, so thin wings survive |
| `tileload` | 1 | muted terrain: cracks and speckles pulled into the two middle grays |

The picture shows the same enemy twice. On the left it is plain half size (3) over the busy terrain. On the right it is thick half size with an outline (15) over muted terrain.

The CoCo 3 shows 64 colors (two bits per channel), so the art pack's 16 colors are matched by hand in `hsp-gime.js` (`paletteRGB`). Matching each color on its own made two dark slates the same gray, which is why the terrain once looked flat. Entry 0 (see-through) and entry 1 (the outline) are both black on screen.

Run it: `node tools/hsp.js tutorials/15-visibility/visibility.hsp --bin V.BIN --dsk V.DSK`
