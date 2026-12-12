# Game assets

`arcade-v11/` is the "Japanese Arcade Shooter, Top-Down Collection V11" supplied by the project owner for the first CoCo HSP game. It is stored byte for byte as received (110 GIFs, manifests, READMEs, `inventory.json`; its own `README.md` describes each folder).

- All GIFs are indexed, share one 16-entry palette, and use index 0 as transparent (terrain is opaque). That matches the CoCo 3's 16-color GIME modes, so no palette reduction should be needed. Mapping those 16 colors onto the CoCo 3's 64-color palette is a build-time decision still to make.
- Sprite sheets are far larger than a CoCo screen can hold (for example a 480x576 sheet against 320x200). Expect a converter step that crops, scales or re-cells the art. Do not edit the originals; derive build outputs from them.
- No license or credit file came with the collection. Confirm usage rights before any public release of the game.
