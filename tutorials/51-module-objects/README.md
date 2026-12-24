# 51 Module objects

`expected.txt` is the output of the real OpenHSP runtime.

- `#module Ship hp, name` gives the module **members**: `hp` and `name` belong to each ship you make, not to the program. A member is a plain name; its type comes from the first value it is given.
- `newmod fleet, Ship, "Alpha"` makes a ship in the first free element of `fleet` and runs `#modinit` with the extra values. Calling it again fills `fleet(1)`, `fleet(2)`...
- `#modfunc hit int dmg` is a command: write `hit fleet(0), 4`. `#modcfunc health` returns a value: write `health(fleet(0))`. Inside either, a member name means that member of the ship you called it on.
- `thismod` is that ship. `delmod thismod` removes it, and `delmod fleet(1)` removes another one. Removing a ship runs `#modterm` and frees its slot; the next `newmod fleet` reuses it.
- When the program ends, every ship still alive gets `#modterm`, in the order HSP uses (module variables as they first appear, each one's elements in order).

**The CoCo needs a pool.** A real HSP program grows its instances as it runs; here every member is an array allocated when the program is built, so each module has a fixed number of slots, 16 by default. `#pragma modpool 4` before the `#module` sets it (real HSP ignores the line). When the pool is full, `newmod` stops the program with `MODULE POOL FULL`. Each slot costs the size of its members, so a small pool saves memory. Members that are arrays are not supported yet.

Try it: add `#pragma modpool 2` above the module and make a third ship while two are alive.
