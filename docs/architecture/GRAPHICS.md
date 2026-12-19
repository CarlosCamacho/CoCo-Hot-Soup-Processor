# Graphics: GIME bitmap screens

**Status: bring-up, UNQUALIFIED.** Verified only in Core's JavaScript CoCo 3 model (CPU, MMU PARs, flat register writes). Not run in XRoar or on hardware. Core #118 (graphics safety gate) and the draft `RTGABORT` ABI cover the BASIC-hosted graphics runtime (stack placement against `$2800..$35FF`, ROM calls). This code never calls BASIC or that runtime, so #118's failure mode does not apply, but it takes over the machine, which carries its own risks (below). Kit has no graphics library yet (governance only); `studio/compiler/hsp-gime.js` is an incubator and should move to Kit once Kit has a qualified graphics package.

## What `screen 0,W,H` does

`hsp_screen` (generated IR, `studio/compiler/hsp-gime.js`), in order:

1. `ORCC #$50`: IRQ and FIRQ off for the rest of the program. BASIC's handlers vanish when the ROM is mapped out.
2. `$FFD9`: 1.79 MHz. `$FFDF`: all-RAM map.
3. `$FFA0-$FFA7` = `$38-$3F` (the stock map, stated rather than assumed), `$FF91` = 0, `$FF90` = `$48` (CoCo 3 mode, MMU on, constant vector page).
4. Palette `$FFB0-$FFBF` from the asset collection's 16 colors (entry 0 black).
5. `$FF9A-$FF9C` = 0, video start `$FF9D/$FF9E` = `$C000/$00` (physical `$60000`, 8K blocks `$30..`), `$FF9F` = 0.
6. `$FF99` = `lines<<5 | hres<<2 | 2`: `$7E` 320x225, `$3E` 320x200, `$7A` 256x225, `$3A` 256x200; then `$FF98` = `$80` (graphics).
7. `$FFA4-$FFA6` = `$30-$32`: the drawing window (see Memory).

## Memory

The screen lives in physical blocks `$30..$34` (320x225 needs 36,000 bytes = 5 blocks). On a 128K CoCo 3 those blocks are the lower half of RAM, which the stock map never shows the CPU, so the program image at `$3000..$7E00` and the BASIC stack are not touched. The CPU draws through a 24K window at logical `$8000-$DFFF` (slots 4, 5, 6 show blocks b, b+1, b+2), moved only when the block changes. At 160 bytes per row a row can straddle two blocks, but any 24K stretch is addressable at once, so a row or a whole sprite (up to 96 rows) never needs a bank change in the middle. The window sits above the program image (`$3000-$7E00`), so the image must stay below `$8000`. The tests cross every boundary.

**One screen only.** A second page for flipping does not fit alongside the stock CPU map (72,000 bytes against 64K of free blocks). Page flipping needs the CPU's own windows remapped, which means relocating the image. That is the next graphics step.

## Exit

`end` or running off the end calls `hsp_exit`: IRQ off, `$FFDE` (ROM mode), `JMP [$FFFE]`: a warm restart of BASIC through the reset vector. Tests build with `exit: 'return'` instead so the emulator can inspect the screen. Hardware behavior of this reset path is unverified; nothing here restores the previous screen or BASIC state (that restore is exactly what #118 worries about, so it is deliberately not attempted).

## Speed (Core model cycle counts, 320x225)

| Operation | First version | Now |
|---|---|---|
| `cls` | 1,674,184 (56 frames) | 66,174 (2.2 frames): stack-blasting, `hsp_cls_blast` assembly |
| 16x16 `boxf` | 46,547 | 11,804: one span per row, byte fills |
| `pset` | 278 | 231 |
| `sprput` 16x16, 88% opaque | | about 1,200 including about 250 of IR wrapper overhead |
| `sprput` 48x56 ship, 24% opaque | | about 3,600 |

The fast paths reproduce the slow path's pixels exactly; the random reference tests in `tests/gime.test.js` and `tests/sprites.test.js` are the regression suite. A 60 fps frame is about 30,000 cycles.

## Sprites

`sprload id,"file.gif",x,y,w,h[,1]` crops a rectangle from an indexed GIF at build time and `studio/gfx/sprite-compiler.js` turns it into a draw routine: opaque pixels become stores at fixed offsets from X, whole bytes go through D, half-transparent bytes use read-modify-write, and the sprite is compiled for even and odd x (or even only, with the trailing `1`). `sprput id,x,y` clips the whole sprite to the screen (a partly off-screen sprite is skipped), picks the window block and calls the routine through a small assembly wrapper. Sprites are code, so they cost image bytes: about 600 bytes per copy for a 16x16 sprite, 1.5-2.5 KB for a 48x56 ship.

Core has a stronger generator (`src/gfx/spritec.js`, from DynoSprite) with a register search and erase routines, but it is hard-wired to a 256-byte row stride, and it is not part of the pinned SDK projection. This simple generator is the incubator; swapping Core's in later must keep the same pixels, and wants a stride parameter upstream.

**Not built yet:** erase/save-under or any way to move sprites without a full redraw; sprite clipping at the screen edge; sprite code in banked memory; double buffering (see Memory); hardware scrolling; vertical-blank timing. The first four decide whether a dense scrolling shooter fits in 128K, and need a design decision before more code.

## Scrolling buffer and save-under objects

`screen 0,W,H,V` allocates V+H rows (V >= H, (V+H) x pitch <= 65,536). Screen row y is buffer row s+y, where s is the scroll
row (0 <= s < V); `scroll n` stores n mod V and writes the video start address ($FF9D/$FF9E = $C000 + s x pitch/8). Rows V..V+H-1
mirror rows 0..H-1, so any H rows from s are a full picture. `pset`, `boxf` and `cls` write both copies of a row (rows H..V-1 have
no partner); `sprput` and objects write one copy. Objects (`objdef`, `objput`, `objerase`) keep a record per object (valid, odd,
buffer offset, saved bytes of the sprite's byte footprint) and restore by stored offset, so they survive scroll changes.
Terrain must be written to rows that no object covers (rows scrolling in). Not modeled: when the new start address takes
effect on hardware (assumed next frame), and tearing/flicker while the beam passes an object being erased and redrawn.
Costs are in tutorial 09. A 320-wide screen cannot scroll at 225 lines (V+H would exceed 64K); use 320x200 or 256 wide.

## Tiles

`tileload`/`tilerow` (see tutorial 11): a tile is packed opaque rows in the image (width/2 bytes per row). `tilerow id,x,y,r` copies row
`r mod height` to buffer row `y+s` at even column `x`, and to the mirror row. One IR wrapper and one generated assembly copy
routine per tile; about 1.24K cycles per 64-wide mirrored row. Planned target screen: 256x200 with V=248 (7 blocks).

## Tests

`tests/gime.test.js` (and `tests/sprites.test.js` for sprites and the GIF reader) decodes the screen from physical RAM and the GIME registers (`tests/run-native.js: readScreen`), independently of the compiler's address arithmetic, and compares it with a separate reference rasterizer for random `cls`/`palcolor`/`pset`/`boxf` programs at all four sizes, including off-screen clipping and boxes straddling bank boundaries.

## Not verified / open

- XRoar and real hardware: mode registers, palette, 225-line display, the `$FFDF` all-RAM switch, the exit through the reset vector.
- The emulator's MMU model stores writes to `$FF98..$FFBF` as RAM in window 7's page; real GIME registers are write-only and some are shadowed. The program never reads them back.
- Overscan: a composite TV can clip part of 225 lines.
- Interrupts stay off, so there is no vertical-blank IRQ; frame timing will poll the GIME/PIA field flag (Core `gime_wait_field`) and needs its own verification.

## Banked sprite code

Compiled sprite routines (`hsp_spr_N`, `_even`, `_odd`) are the biggest part of the image, so `compileNativeImage` marks them as belonging to physical page `$37` and links them with Core's bank window at `$E000` (code runs at `$E000-$FDFF`, 7,680 bytes). `$37` is the 8K block just above the seven the 256-wide screen uses (`$30-$36`). Every call from resident code goes through a 12-byte veneer (Core's `banking.js`) that maps the page into PAR7, calls, and puts the old page back; D and X pass through unchanged, which is all a sprite routine needs (X = screen address).

- More sprite code than one page holds spills first-fit into pages `$3C`, `$3D` and `$3E` (about 30K of sprite code in all). Those are the blocks BASIC maps at `$8000-$DFFF`; a graphics program has remapped those slots to its screen, so nothing of ours uses them. The emulator model runs it, but real hardware is unverified (a stock 128K BASIC leaving them free is an assumption). The `.BIN` has one page-select record per page.
- Falls back to resident code when the sprites do not fit in the pages, or when the screen needs all eight blocks (`screenBytes > 7 * 8192`, 320 wide with a scroll buffer), or with `bank: false`.
- The `.BIN` is written with `toDECBBanked`: each bank is a page-select record (a write to `$FFA1`) followed by its bytes at `$2000`, then the page is restored before the resident image loads.
- Cost: about 100 cycles per sprite call through a veneer (veneer plus bank stack). Object groups on a double-buffered screen skip it: each sprite object file is given a function list, so the linker also defines `__direct_<name>` (the code's own address), and `hsp_sprpg.asm` holds a byte per sprite with its page (`hsp_spr_N_pg`, `$3F` when resident). A group stores that byte in PAR7, calls `__direct_...` (a 4-byte table per frame for multi-frame groups) and puts `$3F` back: about 14 cycles. The shooter needs no veneers at all.
- Evidence: Core's JavaScript machine only. The tests replay the `.BIN` records through the MMU and compare the picture with a resident build. Not run on XRoar or hardware.

## Double buffering (added; model-verified only)

`screen 0,256,200,P,2` (P = 2 to 24) keeps two pages of P+200 rows in the seven screen blocks. Drawing, `scroll` and objects use the hidden page; `redraw` waits two video fields, writes the other page's start address (assumed to latch at the next vertical blank on real hardware) and swaps. The terrain is a P-row pattern copied into every row of both pages at `screen`; objects are erased by copying pattern rows back, with a 4-byte record per object per page. 256x200 only. See tutorial 16 and `tests/paged.test.js`.

## Sound, palette and tile maps

`sfx n` (0-7) plays a square-wave or noise effect on the 6-bit DAC at `$FF20` from the GIME timer's FIRQ (see the section on page `$3F` below). A stronger effect (higher priority) is not cut by a weaker one. (Until December 2026 it was written only while `redraw` waited, which chopped it 30 times a second: the owner heard it as badly distorted on VCCA.) `palrgb i,r,g,b` writes palette entry i (constants only). Several `terrain` commands lay tiles left to right across the 256 pixels, every other repeat shifted down by a quarter period.

## The 160x200 tile map (added; model-verified only)

`screen 0,160,200,H,2` (H = 8 to 48, the tile height) is 16 colors at 80 bytes a row (`$FF99` hres 5), double buffered. Each page is 400 rows: the 200-row picture twice, so the start address can move up a row at a time and jump down 200 when it reaches the top, with both copies kept equal. The two pages fill all eight screen blocks `$30-$37` (64,000 bytes), so sprite code banks into `$3C`/`$3D` and the map moves to `$3E`.

- The map is a ring of R rows of 10 tile numbers (R = the smallest power of two at least 200/H + 3; 16 for H = 24) in page `$3E` with the tiles (stored twice side by side, 16 bytes a row, so two equal tiles copy in one go) and the copy routines `hsp_mcN` (N bytes a row, two rows a pass).
- Per page: W, the world row at the top; s = W mod 200; t and m, the tile row and ring row of W. Scrolling up renders only the new rows; a jump of 200 or more, or scrolling down, renders the page again (`hsp_mset`).
- Objects are erased from the map: the world row of buffer row r is W + ((r - s) mod 200), so an erase is right even after this frame's scroll drew over part of the object. A footprint inside one or two cells takes one or two copies a run; wider ones walk stretches of equal tiles.
- `hsp_boot` stages `$3C` and `$3E` in screen blocks at LOADM and copies them into place (BASIC runs from `$3C-$3F`).
- Cost in the shooter (Core model, 1.79 MHz): about 55K busy cycles per 30 fps frame on average against a 59.7K budget; busy peaks still drop the odd frame.
- `palmode 1` loads the TV set: each RGB entry goes through Erik Gavriluk's RGB-to-composite chart (the table NitrOS-9's GrfDrv uses), which keeps the shooter's 15 colors distinct. `tests/palette.test.js` checks the palettes.
- `terrcell row,col[,first,end]` draws one map cell again where it is in view (only tile rows first to end-1 when given), so a `terrmap` change to a row already on the screen shows: the page being drawn at once, the shown page from a queue of 8 that `redraw` empties right after the flip (a full queue draws at once). Animated stations use the row range so a frame copies only the rows that change (`tests/map.test.js` checks all of it against the model).
- See-through tiles (terrain flag 8, after all the others): each tile is stored twice per row already (for the erase), so a see-through tile keeps its own pixels (color 0 = see-through) in the second copy and is drawn from the first, made from them over a ground tile: tile 0 at build time, then whatever `terrback tile` names (`hsp_tback`, in page `$3E`, about 0.1 s for 25 tiles). The erase never treats a see-through tile as equal to its neighbor, so the second copy is never drawn. `terrback` changes tiles, not the screen. The shooter calls it when a stage begins, after 12 map rows with no stations.
- Tiles past what page `$3E` holds (5,860 bytes: 15 tiles of 24 rows; the page's other 1,820 bytes are the copy loops, tile table and map ring) go to low RAM from `$0100` (BASIC's own page `$01`-`$05` is free once its ROM copy in `$3C`-`$3F` is overwritten; otherwise variables start at `$0600`), staged in screen block `$33` at LOADM and copied by `hsp_boot`. Whenever a program starts at `hsp_boot` (banked sprites or low tiles), its variables (.data and .bss) are linked in low RAM above them (Core's `highData`): the boot copies their first values there and clears the rest, so the image keeps only code. The program's stack is the 128 bytes right above the variables (`hsp_boot` sets S to `__high_bss_end+128`; the shooter was measured at 36 bytes at most), and the image starts on the next 16-byte boundary (never below `$0F00`, where the starter runs, nor above `$3000`), so the image, its direct page and the variables' first values may run up to `$8000`. The shooter's variables are at `$1F00-$268F` and its image starts at `$2710`. Such a program cannot return to BASIC except by a restart, which it already did.
- `objstamp g,x,y[,frame]` draws through the group's put routine into a scratch record, so it leaves no erase record. With one see-through object over an area (its erase restores the ground there) it makes a HUD cheap: the shooter's went from about 17K to about 8K cycles a frame.
- The image used to start at `$3000` (`CLEAR 200,&H2FFF`): the shooter outgrew `$3600-$7E00`. `hsp_screen` now shuts the sound gate, centers the DAC and loads all 16 palette entries black before it turns graphics on; the real colors go in only after the pages are filled, so the load staging in the screen blocks never shows. A program that starts at `hsp_boot` needs no `CLEAR` any more: its image is staged in screen blocks (`$34` up, after the sprite and tile staging) like the banks, and LOADM writes only a small hand-assembled starter straight into BASIC's memory, at `$0E00` (the graphics pages a fresh Disk BASIC leaves unused). EXEC runs the starter: interrupts off, its own stack, the image copied to `$3000` up, then `hsp_boot`. `tests/game.test.js` checks that no load record touches BASIC's memory but the starter. Text-mode programs still load straight at `$3000`. `#nocheck` also saved 1.7K there.

## Resident page `$3F`, pictures and music (added; model-verified only)
- On an 8-block screen, page `$3F` (BASIC's ROM copy, free once the game owns the machine) is a fifth bank: staged in block `$37` at LOADM, copied by `hsp_boot` (7,680 bytes). It stays mapped at `$E000` while the game runs, so units marked `resident` (sound, music, the object groups, `hsp_gcopy`) are placed there biggest first while they fit; the rest stay in the image. Their labels are plain data addresses, so no veneers.
- Object groups in `$3F` reach sprite code in `$3C`/`$3D` through `hsp_spcall` in the image (map the page into PAR7, `JSR ,Y`, put `$3F` back).
- `gcopy` (`studio/compiler/hsp-pictures.js`): pictures are raw 4-bit rows in the image; the copy maps three screen blocks at `$8000` and writes nibbles. `gmode 5/6` use a 256-byte table per mode built at compile time (nearest palette entry to the sum or difference of two colors). Checked against a JS reference in `tests/pictures.test.js`.
- Music (`studio/compiler/hsp-music.js`): MIDI is converted at build time to a byte stream at 30 events a second: the highest note is the lead voice, the lowest note below middle C the bass, the other notes (up to three, gathered every 12 frames) the chord voice (code `$A0`+n), channel 10 maps to 4 drums; repeated runs of events become back-references (code `$E0`, offset, count; Kabomb's scores repeat the same way). It plays while no effect is playing, from the timer FIRQ at 5,100 samples a second (about 40% of the CPU), and an effect plays over it.
- Sound engine (`hsp-sound.js`): The first `hsp_snd_kick` calibrates the timer (`hsp_snd_calib`, after Gataga's MTCAL): it times 8 periods of reloads 3 and 7 on the line clock and sets `hsp_snd_adj` (+1, 0, -1) for a GIME that counts n, n+1 or n+2; it gives up after 65,536 polls rather than hang. `hsp_snd_kick` points the GIME timer and the FIRQ vector (a `JMP` at `$FEF4` in the constant page) at what should sound: an effect sets the timer to its own pitch (each FIRQ flips a square wave or picks a noise level, about 55-75 cycles), music runs it at 5,100 samples a second (`hsp_fm` mixes, after the owner's Kabomb, a pulse lead with a sweeping width and vibrato, a sawtooth arpeggio of the chords (three harmonics only), a triangle bass and drums low-passed as in Gataga; the steps, phases, width, lead volume, center and drum level are kept in its own instructions, the drum is a branch the frame step patches (`BRA` skips it, `BRN` runs it), and B and C read 64-entry tables pre-scaled by their volume, in the constant page at `$FE00`/`$FE40` (C's as B's + 64), so it does no multiply: about 137 cycles a sample with drums, plus the 14 of the FIRQ's entry and vector (was about 160; a test keeps it under 150); every level written to `$FF20` keeps its low two bits clear, as Wulfenstein-3D does; square voices folded their harmonics back into a harsh buzz at this rate; the tune steps once per 170 samples played, so slow frames do not slow it), nothing stops the timer and switches the sound off. `$FF90` becomes `$58` (FEN on), `$FF93` = `$20` (timer only), PIA CA1/CB1 interrupts are disabled. `hsp_joy` (assembly, about 230 cycles) masks interrupts and switches the sound off while it uses the DAC as the comparator, then puts back the DAC level, the multiplexer and the sound switch. The first IR version took about 1,100 cycles with the DAC at `$40`/`$C0`: a 30 Hz buzz under the music on the owner's VCCA run. `hsp_cls_blast` masks interrupts while S is its fill pointer. Core's machine models neither the timer nor the constant page or the CoCo 3 vectors, so `tests/run-native.js` (`installGimeTimer`) adds them from the GIME's documentation. Not run on XRoar or hardware: the calibration is model-tested with timers counting n, n+1 and n+2 (`gimeTimer.extra`); the constant page is unverified.

## Music on sound cartridges (added; register models only)
- `mmplay id,device,slot` (extension) plays a tune on the DAC (0), a CoCo PSG (1), a Speech/Sound Cartridge (2), an Orchestra-90 (3) or a Game Master Cartridge (4) in Multi-Pak slot 1-4 (0: none); `stat` 0 playing, 1 not there, 2 unknown. The players are the Kit's `audio` package (`shared/kit/audio/devices.js`, pinned in `kit.lock.json`); constant devices link only their player, a variable links all five (about 1.1K in page `$3F`). A chip's periods are its clock over the DAC engine's phase steps, so the pitches match; a FIRQ on the line clock keeps the tune's time; effects stay on the DAC (the mux goes back to it while one sounds). `tests/devices.test.js` checks them against cartridge models in `tests/run-native.js` (`installCartridges`): PSG register readback, the SSC's busy line and 0.89 MHz writes, Orchestra-90 DAC writes, SN76489 bytes with SCS on the slot. No cartridge has been heard.
- The page flip (`hsp_redraw`) works out the start address before it waits for the two fields, then writes `$FF9D`/`$FF9E` in one 16-bit store right after the second, and only then ends the sound effect: the effect's end, done first, could delay the store into the picture (the menu flashed after a click; owner report from VCCA).
