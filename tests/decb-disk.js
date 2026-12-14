// A Disk BASIC (RS-DOS / DECB) floppy for the tests: an independent reader and writer of the on-disk format,
// and a stand-in for Disk BASIC's DSKCON that serves sectors from it.
//
// The format (35 tracks x 18 sectors x 256 bytes): track 17 holds the FAT (sector 2: one byte per granule,
// 68 of them; $FF free, $C0-$C9 last granule with the count of sectors used, else the next granule) and the
// directory (sectors 3-11, 32-byte entries: name 8, ext 3, type, ASCII flag, first granule, bytes in the
// last sector (2, big-endian)). A granule is 9 sectors; granules 0-33 are tracks 0-16, granules 34-67 are
// tracks 18-34. This file shares no code with the compiler's disk routines.

export const SECTOR = 256;
const offset = (track, sector) => (track * 18 + sector - 1) * SECTOR;

export function blankDisk() {
  const disk = new Uint8Array(35 * 18 * SECTOR).fill(0xff);
  return disk;
}

const granuleSector = (granule, k) => {
  const track = (granule >> 1) + (granule >= 34 ? 1 : 0);
  return [track, (granule & 1) * 9 + 1 + k];
};

const fatOf = disk => disk.subarray(offset(17, 2), offset(17, 2) + 68);

function entries(disk) {
  const list = [];
  for (let sector = 3; sector <= 11; sector++) {
    for (let slot = 0; slot < 8; slot++) {
      const at = offset(17, sector) + slot * 32;
      list.push({ at, first: disk[at], sector, slot });
    }
  }
  return list;
}

/** Every file on the disk: { 'NAME.EXT': { bytes, type, ascii, granules } }. Stops at the first $FF entry. */
export function readFiles(disk) {
  const fat = fatOf(disk);
  const files = {};
  for (const e of entries(disk)) {
    if (e.first === 0xff) break;
    if (e.first === 0) continue;
    const text = i => String.fromCharCode(...disk.subarray(e.at + i[0], e.at + i[1])).trimEnd();
    const name = `${text([0, 8])}.${text([8, 11])}`;
    const type = disk[e.at + 11], ascii = disk[e.at + 12];
    const last = (disk[e.at + 14] << 8) | disk[e.at + 15];
    const granules = [];
    let g = disk[e.at + 13];
    let sectors = 0;
    for (let guard = 0; guard < 70; guard++) {
      if (g >= 68) throw new Error(`${name}: granule ${g} is out of range`);
      granules.push(g);
      const next = fat[g];
      if (next >= 0xc0 && next <= 0xc9) { sectors += next & 15; break; }
      if (next >= 68) throw new Error(`${name}: FAT byte ${next.toString(16)} at granule ${g}`);
      sectors += 9;
      g = next;
    }
    const size = sectors === 0 ? 0 : (sectors - 1) * SECTOR + last;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      const [t, s] = granuleSector(granules[Math.floor(i / SECTOR / 9)], Math.floor(i / SECTOR) % 9);
      bytes[i] = disk[offset(t, s) + (i % SECTOR)];
    }
    files[name] = { bytes, type, ascii, granules, entry: e };
  }
  return files;
}

/** Writes a file the way Disk BASIC would: granules scattered on purpose (from 30 up, wrapping), FAT and entry updated. */
export function putFile(disk, fullName, bytes, { type = 1, ascii = 0, start = 30 } = {}) {
  const [base, ext = ''] = fullName.toUpperCase().split('.');
  const fat = fatOf(disk);
  const need = Math.max(1, Math.ceil(bytes.length / 2304));
  const chosen = [];
  for (let n = 0; n < 68 && chosen.length < need; n++) {
    const g = (start + n) % 68;
    if (fat[g] === 0xff) chosen.push(g);
  }
  if (chosen.length < need) throw new Error('disk full');
  const sectors = Math.max(1, Math.ceil(bytes.length / SECTOR));
  chosen.forEach((g, i) => { fat[g] = i + 1 < chosen.length ? chosen[i + 1] : 0xc0 | (sectors - 9 * (need - 1)); });
  for (let s = 0; s < sectors; s++) {
    const [t, sec] = granuleSector(chosen[Math.floor(s / 9)], s % 9);
    const at = offset(t, sec);
    disk.fill(0, at, at + SECTOR);
    disk.set(bytes.subarray(s * SECTOR, (s + 1) * SECTOR), at);
  }
  const slot = entries(disk).find(e => e.first === 0 || e.first === 0xff);
  if (!slot) throw new Error('directory full');
  disk.fill(0, slot.at, slot.at + 32);
  [...base.padEnd(8)].forEach((c, i) => { disk[slot.at + i] = c.charCodeAt(0); });
  [...ext.padEnd(3)].forEach((c, i) => { disk[slot.at + 8 + i] = c.charCodeAt(0); });
  disk[slot.at + 11] = type;
  disk[slot.at + 12] = ascii;
  disk[slot.at + 13] = chosen[0];
  const last = bytes.length === 0 ? 0 : bytes.length - (sectors - 1) * SECTOR;
  disk[slot.at + 14] = last >> 8;
  disk[slot.at + 15] = last & 255;
}

/**
 * Gives `machine` Disk BASIC's face: the DK signature at $C000, the DSKCON vector at $C004, and a DSKCON that
 * serves `disks[drive]` and logs every call. It checks what the real routine needs of its caller: DP = 0 (the ROM
 * addresses its variables through the direct page).
 * options: failAt (the n-th call, from 1, returns status $80), noRom (no signature).
 */
export function installDisk(machine, disks, log = [], { failAt = 0, noRom = false } = {}) {
  const cpu = machine.cpu;
  const list = Array.isArray(disks) ? disks : [disks];
  if (!noRom) {
    machine.write8(0xc000, 0x44); machine.write8(0xc001, 0x4b);
    machine.write8(0xc004, 0xd7); machine.write8(0xc005, 0x5f);
  }
  const previous = cpu.onFetch;
  cpu.onFetch = pc => {
    if (pc !== 0xd75f) return previous(pc);
    if (cpu.dp !== 0) throw new Error('DSKCON was called with DP != 0');
    const call = {
      op: machine.read8(0xea), drive: machine.read8(0xeb), track: machine.read8(0xec), sector: machine.read8(0xed),
      buffer: (machine.read8(0xee) << 8) | machine.read8(0xef),
    };
    log.push(call);
    let status = 0;
    const disk = list[call.drive];
    if (failAt && log.length === failAt) status = 0x80;
    else if (!disk) status = 0x80;
    else if (call.op !== 2 && call.op !== 3) status = 0x10;
    else if (call.track > 34 || call.sector < 1 || call.sector > 18) status = 0x10;
    else {
      const at = offset(call.track, call.sector);
      for (let i = 0; i < SECTOR; i++) {
        if (call.op === 2) machine.write8((call.buffer + i) & 0xffff, disk[at + i]);
        else disk[at + i] = machine.read8((call.buffer + i) & 0xffff);
      }
    }
    machine.write8(0xf0, status);
    cpu.pc = cpu.pullS16();
    cpu.cycles += 4000;
    return true;
  };
  return log;
}
