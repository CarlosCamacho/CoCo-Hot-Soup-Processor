# Shooter (working title)

A top-down, vertically scrolling arcade shooter for the TRS-80 Color Computer 3, written in HSP and compiled to a native program. Art: `assets/arcade-v11/`.

`shooter.hsp` is stage 1, "Rocky Surface": hardware-scrolled terrain, a ship you steer with the arrows or a joystick, player shots, enemy waves with aimed bullets, hits and lives, with the score (five digits) and lives shown at the top. The screen is 256x200x16 with a 248-row scroll buffer, running at 30 fps.

- Controls: arrows move, space fires, BREAK quits. The joystick turns on after its fire button is pressed.
- Build: `node tools/hsp.js games/shooter/shooter.hsp --bin SHOOTER.BIN --dsk SHOOTER.DSK`, then `CLEAR 200,&H35FF` and `LOADM"SHOOTER":EXEC`.
- Status: tested only in Core's JavaScript emulator model, not in XRoar or on a real CoCo 3. Work per frame is about 42K model cycles in a light scene and about 50K in a busy one, which is near the 60K limit for 30 fps.
- Two enemy types: the mantis drifts and fires aimed shots; the talon zigzags fast, fires a fan of three and is worth two points. Enemies explode when destroyed. When the last life goes, GAME OVER shows for 3 seconds and a new game starts. Not yet: more stages, bosses, sound.

The lessons in `../../tutorials/` explain how each part works.
