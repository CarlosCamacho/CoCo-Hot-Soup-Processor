# Hyper Valkyrie

A top-down, vertically scrolling arcade shooter for the TRS-80 Color Computer 3, written in HSP and compiled to a native program. Art: `assets/arcade-v11/`, the Shikoku-44 station and power-up packs, and the owner's ground tiles; music: `music/intro.mid` (menu; Shikoku-44 "Cinematic") and `music/death.mid` (game over).

- Screen: 160x200, 16 colors, double buffered, over a scrolling tile map that never repeats (tutorial 32). 30 fps.
- Menu: START GAME, SOUND ON/MUTED, RGB/COMPOSITE (colors matched for a TV), CONTROLS (right stick, left stick, keyboard), MUSIC (DAC, CoCo PSG, Speech/Sound Cartridge, Orchestra-90 or Game Master; left and right pick its Multi-Pak slot). The logo is a picture (`art/logo.gif`, made by `art/make_logo.py`) with a light band sweeping across it (`gmode 5`, tutorial 42); the intro tune plays only on the menu.
- Controls: arrows or the chosen joystick move, space or the joystick button fires, G turns GOD mode on and off, BREAK quits.
- Play: three stages (stone, lava, alien ground), then stage 1 again. Enemies come alone or in rows of three that loop down the screen. Ground stations animate and take three hits; P gives a twin shot for a while and 1UP a life. Losing the last life sets off a big explosion and the death tune.
- Shield: each enemy bullet takes 50% of it. At 0% a ship is lost and the next starts at 100%.
- Bosses: kills bring each one, and every stage asks for more.

| Stage | Kills to bring the boss | Hits to destroy it | Boss | Score |
|---|---|---|---|---|
| 1 | 8 | 30 | fires a fan of five | 10 |
| 2 | 12 | 50 | armored titan, fan of seven | 20 |
| 3 | 16 | 70 | the titan enraged: faster, fan of nine | 30 |
- Build: `node tools/hsp.js games/shooter/shooter.hsp --bin SHOOTER.BIN --dsk SHOOTER.DSK`, then put `SHOOTER.DSK` in drive 0 and type `LOADM"SHOOTER":EXEC` (no `CLEAR` needed: a small starter at `$0E00` moves the program into place).
- Status: tested in Core's JavaScript emulator; earlier builds were run by the owner on VCCA (512K). Not run on XRoar or a real CoCo 3, and the music and sound have never been heard on hardware.

The lessons in `../../tutorials/` explain how each part works.

## Visibility and flicker

- Ships, shots and bullets carry a one-pixel black outline (`sprload` flag 4) so they stand out from the terrain, which is muted (`terrain` flag 1). See tutorial 15.
- The HUD font is bold with a baked outline.
- The screen is double buffered (tutorial 16): each frame is drawn on a hidden page and `redraw` flips to it at a vertical blank, so a half-drawn picture is never shown. Unverified on XRoar and real hardware.
