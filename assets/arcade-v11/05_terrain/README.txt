ARCADE TERRAIN V10
64 opaque ground tiles, 64x64, shared V8 palette (index 0 reserved and unused).
Atlas 512x512, row-major, no padding. GIF and 4-bit indexed PNG. Individual GIFs in tiles/.
Mix any tiles within the same edge family: lunar rock (0–15), volcanic rock (16–23), alien biomass (24–31), industrial deck (32–63). All opposing edge pixels match exactly, including between variants of a family. Industrial seams are intentional metal plate joints. Different families require deliberate boundaries or transition tiles.
No anti-aliasing or added error-diffusion dithering. Artwork is nearest-neighbor sampled from original generated pixel artwork, then palette mapped and edge matched.
terrain_repeat_test.gif shows 4x4 examples of each family.
