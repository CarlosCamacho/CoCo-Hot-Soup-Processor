# 35 A cheap HUD with objstamp

On a double-buffered screen every object is erased two frames after it was drawn, and each erase has a fixed setup cost.
The shooter's HUD used eight digit objects and cost about 17K cycles a frame, close to a third of the 30 fps budget.

- `objstamp g,x,y[,frame]` (CoCo extension) draws a frame of object group `g` with **no erase record**. Nothing erases a
  stamp by itself.
- So something else must put the ground back under it: one see-through object (a sprite with no visible pixels) over the
  whole HUD area. `objput` draws nothing for it but remembers where it was, and its erase restores the ground under the
  whole area in one go.
- Each frame: `objclear` the see-through group, `objput` it again, then stamp the digits.

In the shooter two see-through areas (the score, and the stage and lives) and stamped digits brought the HUD down from
about 17K to about 8K cycles a frame. (The score skipped leading zeros for a while to save time; the owner wanted them back, at about 1.5K cycles a frame.)

This program counts from 00000 to 00039 while the ground scrolls under the digits.

Try it: stamp a digit outside the see-through area and watch it smear as the ground scrolls.
