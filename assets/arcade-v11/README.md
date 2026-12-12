# Japanese Arcade Shooter — Top-Down Collection V11

Consolidated final retained assets from this project. GIF-only graphics, original manifests and source readmes. No earlier design drafts, original generated concept images, or superseded V7 ground units.

## Contents
- 01_ships_and_effects: V4, 2 north-facing player ships, 15 south-facing enemy ships, original boss, 16 power-ups, projectiles and explosions.
- 02_bosses: V6, 15 additional south-facing bosses, 3 bank frames each; atlas and individual boss strips.
- 03_ground_enemies: V8, 7 tank designs, hulls and independent rotating turrets, assembled tanks, 4 stationary turret families, rockets and silo launch.
- 04_alien_structures: V9, 105 structure and effect frames, 13 category strips plus full atlas.
- 05_terrain: V10, 64 opaque 64x64 tiles, atlas and individual tiles, repetition test.

## Technical notes
- All GIFs verified to have exactly the same 16-entry global color table, indexed mode, and a 4-bit palette. Sprite transparency index 0; terrain is opaque. All are static sprite sheets or individual tiles, not animated GIFs.
- Artwork preserved byte-for-byte; no resampling, new anti-aliasing, dithering or palette changes performed for V11.
- Retained perspective is overhead arcade style; elevated structures show some side surfaces. This is not a newly rendered strictly orthographic set. Ground rotations and ship banking are existing 2D pixel approximations. Radar pose increments are not verified.
- Terrain opposing edges verified exactly equal within each of four families. Cross-family transitions are not included.
- Existing source manifests are preserved. V8 source documentation references the older V7 bundle, which is intentionally not included here.
- Combined sheets, per-asset strips and assembled/layered assets can contain duplicate representations of the same art; use either format as appropriate.
- inventory.json records GIF dimensions, palette/transparency checks and hashes.
