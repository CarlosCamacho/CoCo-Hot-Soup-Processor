# 33 Colors for a TV

A CoCo 3 sends the same 64 color numbers to an RGB monitor and to a TV (composite), but a TV shows them as different colors.

- `palmode 1` reloads all 16 palette entries with the numbers whose TV colors come closest to the RGB colors.
- `palmode 0` goes back to the RGB set (the start).
- `palrgb` follows the mode in force.

Pixels keep their palette entry, so nothing is redrawn: only how the entries look changes. The shooter's menu has an
RGB / COMPOSITE line that does this.

The TV colors are matched with measured composite colors (from MAME's CoCo 3 table) by nearest perceived color. Different
RGB colors are kept different on the TV, too. TVs vary, so check on yours.

Try it: switch with a key press.
