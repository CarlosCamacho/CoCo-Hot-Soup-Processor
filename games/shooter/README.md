# Shooter (working title)

A top-down, vertically scrolling arcade shooter for the TRS-80 Color Computer 3, written in HSP and compiled to a native program. Art: `assets/arcade-v11/`.

`shooter.hsp` is stage 1, "Rocky Surface": hardware-scrolled terrain, a ship you steer with the arrows or a joystick, player shots, enemy waves with aimed bullets, hits and lives, with the score (five digits) and lives shown at the top. The screen is 256x200x16 with a 248-row scroll buffer, running at 30 fps.

- Controls: arrows move, space fires, BREAK quits. The joystick turns on after its fire button is pressed.
- Build: `node tools/hsp.js games/shooter/shooter.hsp --bin SHOOTER.BIN --dsk SHOOTER.DSK`, then put `SHOOTER.DSK` in drive 0 and type `LOADM"SHOOTER":EXEC` (no `CLEAR` needed: the program loads into spare screen memory and a small starter at `$0E00` moves it into place). The game switches the CPU to its fast speed itself (`speed fast`) and back when it ends, so no `POKE 65497,0` is needed.
- Status: tested only in Core's JavaScript emulator model, not in XRoar or on a real CoCo 3. Work per frame is about 42K model cycles in a light scene and about 50K in a busy one, which is near the 60K limit for 30 fps.
- Two enemy types: the wraith drifts and fires aimed shots; the talon zigzags fast, fires a fan of three and is worth two points. Enemies explode when destroyed. When the last life goes, GAME OVER shows for 3 seconds and you return to the menu. The game opens straight on the menu: START GAME, SOUND ON/OFF, RGB/COMPOSITE, END (up/down and fire, arrows or joystick); G turns GOD mode on and off in the menu or the game. Every seventh wave is a formation of three weaving on a sine curve; divers swoop on an S curve, then turn at the ship; power-ups sway down the screen; a boss holds the ground still until it is beaten. Sound effects (shot, explosion, hurt, menu, start, game over) play during the frame wait: they are buzzy, and only checked in the emulator. The terrain is a map of four tiles whose colors change every 20 seconds (three looks). After eight kills a boss (the disc destroyer) sweeps across the top firing fans of five bullets; it takes 30 hits, and when it falls you get ten points and the terrain changes color. Not yet: more stages and bosses of different kinds.

The lessons in `../../tutorials/` explain how each part works.

## Visibility and flicker

- Ships, shots and bullets carry a one-pixel black outline (`sprload` flag 4) so they stand out from the terrain, which is muted (`terrain` flag 1). See tutorial 15.
- The HUD font is bold with a baked outline.
- The screen is double buffered (tutorial 16): each frame is drawn on a hidden page and `redraw` flips to it at a vertical blank, so a half-drawn picture is never shown. The terrain repeats every 18 rows, which is what lets two pages fit in 128K. Unverified on XRoar and real hardware.
