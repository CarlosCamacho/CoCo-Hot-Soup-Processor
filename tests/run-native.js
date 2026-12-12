// Runs a linked HSP image in Core's JavaScript CoCo machine with the ROM shim,
// collecting what the program prints through CHROUT.
//
// Core does not export its emulator through sdk.js and the lock does not project
// it, so the tests import it from a Core checkout at the pinned commit:
//   COCO_STUDIO_CORE=<checkout> (default ../CoCo-Studio-Core)
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const lock = JSON.parse(readFileSync(resolve(root, 'core.lock.json'), 'utf8'));

export function coreCheckout() {
  const path = resolve(root, process.env.COCO_STUDIO_CORE || '../CoCo-Studio-Core');
  return existsSync(resolve(path, 'src/emu/machine.js')) ? path : null;
}

export async function loadMachine() {
  const checkout = coreCheckout();
  if (!checkout) return null;
  const machine = await import(pathToFileURL(resolve(checkout, 'src/emu/machine.js')));
  const shim = await import(pathToFileURL(resolve(checkout, 'src/emu/romshim.js')));
  return { Machine: machine.Machine, installRomShim: shim.installRomShim, pin: lock.commit };
}

// Returns the printed text with CR turned into LF, plus cycle count.
export function runImage(emu, linked, { maxCycles = 400_000_000 } = {}) {
  const machine = new emu.Machine();
  emu.installRomShim(machine, { coco3: true });
  const chars = [];
  machine.onChar = c => chars.push(c);
  // Real RAM is not zero at power-on; fill the program area so a missing clear shows up.
  machine.memory.fill(0xa5, 0x2000, 0x7f00);
  machine.load(linked.bytes, linked.origin);
  const result = machine.call(linked.entry, [], { dp: 0, maxCycles });
  const text = String.fromCharCode(...chars).replaceAll('\r', '\n');
  return { text, cycles: result.cycles, instructions: result.instructions };
}
