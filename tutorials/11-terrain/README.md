# 11 Terrain

`tileload` and `tilerow` draw terrain one pixel row at a time, which is exactly what scrolling needs:
as the picture moves, only the newly exposed row has to be drawn.

```
tileload 1,"tile.gif",0,0,64,64   ; a 64x64 picture, opaque (no see-through color)
tilerow 1,x,y,r                   ; copy row r of tile 1 to screen row y at column x
```

- `x` is rounded down to even. A strip that does not fit between column 0 and the right edge, or a `y`
  off the screen, is skipped.
- `r` wraps at the tile height (negative values too), so `tilerow 1,0,0,0-f` keeps feeding new rows as `f` grows.
- In a scrolling buffer each call writes both copies of the row; the lesson explains why in tutorial 09.

## Why 256 wide

`screen 0,256,200,248` is the plan for the game:

| | 256x200, V=248 | 320x200, V=208 |
|---|---|---|
| bytes per row | 128 | 160 |
| buffer | 448 rows = 57,344 bytes = **7 blocks** | 408 rows = 65,280 bytes = 8 blocks |
| rows cross a memory block | never (64 rows per block) | yes |
| pixels to move per frame | 20% fewer | |

A 256x225 picture also works (`V` up to 287) but uses all 8 blocks. Picture width is the one big
decision left, so 320 stays available in every command.

## Cost (Core model, cycles)

| | cycles |
|---|---|
| one 64-wide `tilerow`, both copies | about 1,240 |
| one copy only (row in the unmirrored gap) | about 690 |
| a full 256-wide strip (4 tiles) | about 5,000 |

Scrolling one pixel row per frame costs about 16% of a 60 fps frame in tile copying alone. A tile is
2K of the program, so the program can hold only a handful: plan the terrain as a few tiles repeated.
This version is correct first; folding the two copies into one assembly routine would save about 40%.

The test holds the up arrow for the whole run, so the ship ends 120 rows higher (`screen.png`).
