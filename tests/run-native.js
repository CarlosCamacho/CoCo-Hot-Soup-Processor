// Runs a linked HSP image in Core's JavaScript CoCo machine with the ROM shim,
// collecting what the program prints through CHROUT.
//
// Core does not export its emulator through sdk.js and the lock does not project
// it, so the tests import it from a Core checkout at the pinned commit:
//   COCO_STUDIO_CORE=<checkout> (default ../CoCo-Studio-Core)
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fromDECB } from '../shared/core/sdk.js';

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
export function runImage(emu, linked, { maxCycles = 400_000_000, setup, onChar } = {}) {
  const machine = new emu.Machine();
  emu.installRomShim(machine, { coco3: true });
  if (setup) setup(machine);
  const chars = [];
  machine.onChar = c => { chars.push(c); onChar?.(machine, c); };
  // Real RAM is not zero at power-on; fill the program area so a missing clear shows up.
  machine.memory.fill(0xa5, 0x2000, 0x7f00);
  loadImage(machine, linked);
  const result = machine.call(linked.exec ?? linked.entry, [], { dp: 0, maxCycles });
  const text = String.fromCharCode(...chars).replaceAll('\r', '\n');
  return { text, cycles: result.cycles, instructions: result.instructions };
}

// ---- GIME bitmap screens -------------------------------------------------------------

// A machine in the 128K CoCo 3 power-on state: MMU on, the stock map (slot n -> block $38+n).
// Load a linked program the way LOADM does: when it has banked pages, replay the .BIN's records through the CPU's
// view (the page-select records remap the load window), otherwise copy the plain image.
export function loadImage(machine, linked) {
  if (!linked.banks?.length && !linked.splash) return machine.load(linked.bytes, linked.origin);   // (a start-up screen is in the .BIN's own records)
  for (const segment of fromDECB(linked.bin).segments) segment.bytes.forEach((b, i) => machine.write8((segment.origin + i) & 0xffff, b));
  // The ROM shim only lets a program run code it wrote itself, and it sees the bank load go in through $2000: tell it the
  // banked code is the program's, where it will run.
  for (const bank of linked.banks) for (let i = 0; i < bank.bytes.length; i++) machine.touched[bank.base + i] = 1;
}

export function gimeMachine(emu) {
  const machine = new emu.Machine({ mmu: true, physKB: 128 });
  emu.installRomShim(machine, { coco3: true });
  // No BASIC TIMER: the shim makes $0112-$0113 tick as BASIC's IRQ would, but a graphics program runs with interrupts
  // masked (and once BASIC's ROM copy is overwritten, its variables live from $0100, where that is plain RAM).
  machine.basicTimer = false;
  for (let slot = 0; slot < 8; slot++) machine.write8(0xffa0 + slot, 0x38 + slot);
  machine.write8(0xff90, 0x40);
  installGimeTimer(machine);
  return machine;
}

// What Core's machine does not model yet, modeled here from the GIME's documentation (UNQUALIFIED against hardware):
// - the constant page: with $FF90 bit 3 (MC3) set, $FE00-$FEFF is always physical block $3F, whatever PAR7 holds;
// - the CoCo 3's interrupt vectors: $FFF2-$FFFF always come from the ROM, which points FIRQ at $FEF4;
// - the GIME timer: $FF94 (bits 3-0, high) and $FF95 (low) hold a 12-bit count, restarted when either is written; it
//   counts the 3.58 MHz clock ($FF91 bit 5 set) or the 15.7 kHz line clock, and at zero it reloads and, with $FF90 bit 4
//   (FEN) and $FF93 bit 5 set, holds FIRQ until $FF93 is read (which clears its flags). A reload of n lasts n + extra
//   ticks (machine.gimeTimer.extra, 1 by default; GIME versions are said to differ by one). The CPU is assumed to run at
//   1.79 MHz (two fast-clock ticks a cycle; 'speed fast'), 113.75 cycles a line.
// machine.dac records every write to $FF20 while the sound is on ($FF23 bit 3) as { cycle, value }.
export function installGimeTimer(machine) {
  const mmu = machine.mmu, cpu = machine.cpu;
  const read = mmu.read.bind(mmu), write = mmu.write.bind(mmu);
  const t = machine.gimeTimer = { count: 0, next: Infinity, flag: 0, enable: 0, ff90: 0x40, fired: 0, extra: 1 };
  machine.dac = [];
  const constant = addr => addr >= 0xfe00 && addr <= 0xfeff && (t.ff90 & 8);
  const period = () => (mmu.read(0xff91) & 0x20) ? (t.count + t.extra) / 2 : (t.count + t.extra) * 113.75;
  const restart = () => { t.next = t.count ? cpu.cycles + period() : Infinity; };
  mmu.read = addr => {
    addr &= 0xffff;
    if (constant(addr)) return mmu.readPhys(0x3f * 0x2000 + 0x1e00 + (addr & 0xff));
    if (addr === 0xfff6) return 0xfe;
    if (addr === 0xfff7) return 0xf4;
    if (addr === 0xff93) { const v = t.flag; t.flag = 0; return v; }
    return read(addr);
  };
  mmu.write = (addr, v) => {
    addr &= 0xffff;
    if (constant(addr)) return mmu.writePhys(0x3f * 0x2000 + 0x1e00 + (addr & 0xff), v);
    if (addr === 0xff90) t.ff90 = v;
    if (addr === 0xff93) t.enable = v;
    if (addr === 0xff94) { t.count = ((v & 15) << 8) | (t.count & 255); restart(); }
    if (addr === 0xff95) { t.count = (t.count & 0xf00) | (v & 255); restart(); }
    if (addr === 0xff20 && (read(0xff23) & 8)) machine.dac.push({ cycle: cpu.cycles, value: v & 0xff });
    return write(addr, v);
  };
  const step = cpu.step.bind(cpu);
  cpu.step = () => {
    step();
    while (cpu.cycles >= t.next) { t.flag |= 0x20; t.next += period(); }
    if ((t.flag & 0x20) && (t.ff90 & 0x10) && (t.enable & 0x20) && !(cpu.cc & 0x40)) { t.fired++; cpu.firq(); }
  };
}

// Decode the 16-color GIME bitmap the machine is showing, from physical RAM and the
// registers, independent of the compiler: { width, height, pixels (palette indexes), palette (RGB) }.
export function readScreen(machine) {
  const reg = a => machine.read8(a);
  const ff99 = reg(0xff99);
  if (!(reg(0xff98) & 0x80)) return null;
  const hres = (ff99 >> 2) & 7;
  const width = [64, 128, 160, 256, 320, 512, 640, 640][hres] ?? 0;      // 16-color: hres 6 = 256, 7 = 320 wide
  const widths = { 5: 160, 6: 256, 7: 320 };
  const w = widths[hres];
  const height = [192, 200, 200, 225][(ff99 >> 5) & 3];
  const pitch = w / 2;
  const base = ((reg(0xff9d) << 8) | reg(0xff9e)) * 8;
  const pixels = new Uint8Array(w * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < w; x += 2) {
      const byte = machine.mmu.readPhys(base + y * pitch + (x >> 1));
      pixels[y * w + x] = byte >> 4;
      pixels[y * w + x + 1] = byte & 15;
    }
  }
  const level = [0, 85, 170, 255];
  const palette = Array.from({ length: 16 }, (_, i) => {
    const v = reg(0xffb0 + i) & 0x3f;
    return [level[((v >> 4) & 2) | ((v >> 2) & 1)], level[((v >> 3) & 2) | ((v >> 1) & 1)], level[((v >> 2) & 2) | (v & 1)]];
  });
  void width;
  return { width: w, height, pixels, palette, colors: (ff99 & 3) === 2 ? 16 : null };
}

// The whole bitmap buffer (not just the visible part): `rows` rows of `width` pixels from physical $60000,
// where the compiler keeps it. For scrolling buffers, whose rows below the screen height are the mirror copy.
export function readBuffer(machine, width, rows) {
  const pitch = width / 2;
  const pixels = new Uint8Array(width * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x += 2) {
      const byte = machine.mmu.readPhys(0x30 * 0x2000 + y * pitch + (x >> 1));
      pixels[y * width + x] = byte >> 4;
      pixels[y * width + x + 1] = byte & 15;
    }
  }
  return pixels;
}

// A PNG of the screen, for looking at (no dependencies).
export async function screenPng(screen, scale = 1) {
  const { deflateSync } = await import('node:zlib');
  const W = screen.width * scale, H = screen.height * scale;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const c = screen.palette[screen.pixels[Math.floor(y / scale) * screen.width + Math.floor(x / scale)]];
      raw.set(c, y * (W * 3 + 1) + 1 + x * 3);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W, 0); header.writeUInt32BE(H, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Runs an image that opens a screen and returns the screen it left, plus run stats.
export function runGraphics(emu, linked, { maxCycles = 400_000_000, setup } = {}) {
  const machine = gimeMachine(emu);
  if (setup) setup(machine);
  machine.memory.fill(0xa5, 0x2000, 0x7f00);
  for (let a = 0x2000; a < 0x7f00; a++) machine.mmu.writePhys(0x38 * 0x2000 % (128 * 1024) + a, 0xa5);
  loadImage(machine, linked);
  const result = machine.call(linked.exec ?? linked.entry, [], { dp: 0, maxCycles });
  return { machine, screen: readScreen(machine), cycles: result.cycles, instructions: result.instructions };
}

// Keys named in a tutorial's held.txt (for example "right up"), held for the whole run.
export function heldKeys(text, keys) {
  const names = text.trim().split(/\s+/).filter(Boolean).map(n => n.toLowerCase());
  const codes = names.map(name => {
    const key = keys.find(k => k.name.split(' ')[0].toLowerCase() === name);
    if (!key) throw new Error(`held.txt: no key called '${name}'`);
    return (key.col << 4) | key.row;
  });
  return machine => { machine.keyboard = new Set(codes); };
}

// Sound cartridges, modeled from the owner's Wulfenstein-3D and two emulators' notes (UNQUALIFIED: no cartridge has been
// heard). carts: { psg: slot, ssc: slot, gmc: slot, orch: true } (slot 1-4 in a Multi-Pak, or 0 with none). Returns a log
// of { addr, value, slow, scs } for every write to the cartridge area, slow being whether $FFD8 had slowed the CPU and
// scs the Multi-Pak's $FF7F bits 1-0 (or null before any $FF7F write). The PSG reads back its 16 registers through
// $FF5F when its slot is selected; the SSC's $FF7E bit 7 (BUSY*) goes low for 300 cycles after each write. A slot with
// nothing in it reads $FF.
export function installCartridges(machine, carts = {}) {
  const mmu = machine.mmu, cpu = machine.cpu;
  const read = mmu.read.bind(mmu), write = mmu.write.bind(mmu);
  const s = { log: [], mpak: null, slow: false, sel: 0, psg: new Uint8Array(16), busyUntil: 0 };
  const selected = slot => slot === 0 ? s.mpak === null : s.mpak !== null && (s.mpak & 3) === slot - 1;
  machine.carts = s;
  mmu.read = addr => {
    addr &= 0xffff;
    if (addr === 0xff5f) return carts.psg !== undefined && selected(carts.psg) ? s.psg[s.sel & 15] : 0xff;
    if (addr === 0xff7e) return carts.ssc !== undefined ? (cpu.cycles < s.busyUntil ? 0x00 : 0x80) : 0xff;
    if (addr === 0xff7f) return s.mpak ?? 0xff;
    return read(addr);
  };
  mmu.write = (addr, v) => {
    addr &= 0xffff;
    if (addr === 0xffd8) s.slow = true;
    if (addr === 0xffd9) s.slow = false;
    if (addr === 0xff41 || (addr >= 0xff5d && addr <= 0xff5f) || (addr >= 0xff7a && addr <= 0xff7f))
      s.log.push({ addr, value: v & 255, slow: s.slow, scs: s.mpak === null ? null : s.mpak & 3 });
    if (addr === 0xff7f) s.mpak = v & 255;
    if (addr === 0xff5e && carts.psg !== undefined && selected(carts.psg)) s.sel = v & 15;
    if (addr === 0xff5f && carts.psg !== undefined && selected(carts.psg)) s.psg[s.sel & 15] = v & 255;
    if (addr === 0xff7e && carts.ssc !== undefined) s.busyUntil = cpu.cycles + 300;
    return write(addr, v);
  };
  return s;
}
