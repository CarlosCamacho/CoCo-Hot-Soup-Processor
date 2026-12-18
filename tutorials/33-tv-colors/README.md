# 33 Colors for a TV

A CoCo 3 sends the same 64 color numbers to an RGB monitor and to a TV (composite), but a TV shows them as different colors.

- `palmode 1` reloads all 16 palette entries with the numbers whose TV colors come closest to the RGB colors.
- `palmode 0` goes back to the RGB set (the start).
- `palrgb` follows the mode in force.

Pixels keep their palette entry, so nothing is redrawn: only how the entries look changes. The shooter's menu has an
RGB / COMPOSITE line that does this.

The TV colors come from Erik Gavriluk's RGB-to-composite chart, the same table NitrOS-9 uses: for each of the 64 RGB
colors, the composite color that looks most like it. TVs vary, so check on yours.

Try it: switch with a key press.
