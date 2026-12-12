# Shooter (working title)

A top-down, vertically scrolling arcade shooter for the TRS-80 Color Computer 3, written in HSP and compiled to a native program. Art: `assets/arcade-v11/`.

`shooter.hsp` is stage 1, "Rocky Surface": hardware-scrolled terrain, a ship you steer with the arrows or a joystick, player shots, enemy waves with aimed bullets, hits and lives. The screen is 256x200x16 with a 248-row scroll buffer, running at 30 fps.

- Controls: arrows move, space fires, BREAK quits. The joystick turns on after its fire button is pressed.
- Build: `node tools/hsp.js games/shooter/shooter.hsp --bin SHOOTER.BIN --dsk SHOOTER.DSK`, then `CLEAR 200,&H35FF` and `LOADM"SHOOTER":EXEC`.
- Status: tested only in Core's JavaScript emulator model, not in XRoar or on a real CoCo 3. Work per frame is about 39K model cycles in a light scene.
- Not yet: score and lives on screen, explosions, more stages, bosses, sound.

The lessons in `../../tutorials/` explain how each part works.
