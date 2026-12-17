# 39 Animated map cells

A station in the map can move: give it one tile per frame of animation, `terrmap` the next one into its cell, and call
`terrcell row,col,first,end` (CoCo extension) to draw it. The last two numbers are the tile rows to draw, from `first`
up to but not including `end`; leave them out to draw the whole cell. Drawing only the rows that change keeps a frame of
animation cheap. `games/shooter/art/make_stations.py` prints those rows for each station.

`terrcell` draws the page being drawn at once and the other page right after the next `redraw`, so both pages match.

The map's bank holds 14 or 15 tiles of 24 rows. More go to low memory ($0600 up) by themselves, about 39 in all; the program's
variables move there too, which leaves more room for code. That needs nothing in the program, but such a program takes
the whole machine: it cannot go back to BASIC except by a restart, and it cannot use the disk once it starts.

This program turns a radar dish through its eight directions. The shooter animates its stations the same way: doors
open and close, the turret aims at the ship and flashes when it fires, the missile pod arms and launches, and the radar
turns. One station is updated per frame, to spread the work.

Try it: turn the radar the other way.
