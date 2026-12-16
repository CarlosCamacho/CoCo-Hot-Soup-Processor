# 34 Power-ups

A power-up is one more object group, with one frame per kind: `objdef 7,44,1,2` uses sprites 44 (P) and 45 (1UP).

- The art comes from `games/shooter/art/make_powerups.py`: the square is filled solid black inside its border, so the letter reads on any ground.
- It drifts down one row a frame, the same as the ground, so it seems to sit on the map.
- When the ship's box and the power-up's box overlap (the same `abs(a-b)<n` test the shots use), it is collected.
- P sets `twin=300`: the ship fires two shots side by side until the counter runs out (10 seconds at 30 frames a second).
- 1UP adds a life.

In the shooter about one kill in five leaves a power-up, and one in four of those is a 1UP. Only one is out at a time
(`pu` says whether it is).

This program runs the P into a ship that stays still, then shows the 1UP to the side once the P is collected.

Try it: make the P drift sideways too, or add a third kind (a shield) as frame 2.
