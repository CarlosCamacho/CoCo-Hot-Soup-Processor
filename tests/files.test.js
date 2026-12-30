// exist / bsave / bload on a Disk BASIC disk.
//
// Disk BASIC's DSKCON is not in Core's emulator, so tests/decb-disk.js stands in for it, serving sectors from a
// DECB floppy image; the directory and FAT code under test is the compiler's own. What the programs write is
// checked against HSP itself (conformance/files: the real runtime's output and files) and against an
// independent reader of the DECB format.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';
import { blankDisk, installDisk, putFile, readFiles } from './decb-disk.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';

const run = (source, { disk = blankDisk(), disks, ...options } = {}) => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const log = [];
  const result = runImage(emu, r.linked, { setup: m => installDisk(m, disks ?? disk, log, options) });
  return { ...result, disk, log, files: readFiles(disk) };
};
const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false, source);
  assert.match(r.diagnostics[0].message, pattern, source);
};
const hex = bytes => Buffer.from(bytes).toString('hex');
const freeGranules = disk => [...disk.subarray(17 * 18 * 256 + 256, 17 * 18 * 256 + 256 + 68)].filter(b => b === 0xff).length;

// ---- what real HSP does ---------------------------------------------------------------

const folder = new URL('../conformance/files/', import.meta.url);
// Where the CoCo's file differs from the real runtime's on purpose (the goldens keep what OpenHSP wrote): 'noteadd' ends its
// line with a CR, as "\n" is here, and the Linux build of OpenHSP writes a LF. Lines the program built itself keep their bytes.
const cocoFiles = { notefile: { 'U.TXT': hex(Buffer.from('zero\rone\ntwo\nthree\nfour\r')) } };
for (const file of readdirSync(folder).filter(f => f.endsWith('.hsp')).sort()) {
  const name = file.replace('.hsp', '');
  test(`files ${name} matches the real runtime`, { skip }, () => {
    const golden = JSON.parse(readFileSync(new URL(`${name}.golden.json`, folder), 'utf8'));
    const result = run(readFileSync(new URL(file, folder), 'utf8'));
    if (golden.output.startsWith('#Error 12')) {
      // HSP raises its error box; the CoCo program prints a line and stops
      assert.equal(result.text, 'FILE I/O ERROR\n');
    } else {
      assert.equal(result.text, golden.output);
    }
    const ours = Object.fromEntries(Object.entries(result.files).map(([n, f]) => [n.replace(/\.$/, ''), hex(f.bytes)]));
    assert.deepEqual(ours, { ...golden.files, ...cocoFiles[name] });
  });
}

// ---- the files are real DECB files ------------------------------------------------------

test('a saved file is a binary data file with a sound FAT chain and directory entry', { skip }, () => {
  const { files, disk } = run('dim a,1250\nrepeat 5000\npoke a,cnt,cnt&255\nloop\nbsave "big.dat",a\nstop\n');
  const file = files['BIG.DAT'];
  assert.equal(file.bytes.length, 5000);
  assert.equal(file.type, 1);
  assert.equal(file.ascii, 0);
  assert.equal(file.granules.length, 3);
  assert.deepEqual([...file.bytes.subarray(0, 4)], [0, 1, 2, 3]);
  assert.equal(file.bytes[4999], 4999 & 255);
  assert.equal(freeGranules(disk), 68 - 3);
});

test('a file written by an independent DECB writer, in scattered granules, loads correctly', { skip }, () => {
  const disk = blankDisk();
  const bytes = Uint8Array.from({ length: 6000 }, (_, i) => (i * 13 + 5) & 255);
  putFile(disk, 'other.bin', Uint8Array.from([9, 9, 9]), { start: 0 });
  putFile(disk, 'data.bin', bytes, { start: 31 });
  putFile(disk, 'tail.bin', Uint8Array.from([1, 2, 3, 4]), { start: 31 });
  const source = [
    'exist "data.bin"', 'mes strsize', 'dim b,1500', 'bload "data.bin",b',
    's=0', 'repeat 6000', 's+=peek(b,cnt)*(cnt+1)', 'loop', 'mes s',
    'dim c,4', 'bload "data.bin",c,16,2300', 'mes peek(c,0)', 'mes peek(c,15)',
    'bload "data.bin",c,16,5990', 'mes peek(c,9)', 'mes peek(c,10)',
    'exist "other.bin"', 'mes strsize', 'exist "tail.bin"', 'mes strsize', 'stop',
  ].join('\n');
  let sum = 0;
  bytes.forEach((b, i) => { sum += b * (i + 1); });
  const { text } = run(source, { disk });
  // bytes 10-15 of c still hold the first load: a 16-byte load at 5990 brings only the last 10 bytes of the file
  assert.equal(text, `6000\n${sum | 0}\n${bytes[2300]}\n${bytes[2315]}\n${bytes[5999]}\n${bytes[2310]}\n3\n4\n`);
});

test('saving over an existing file frees its granules and keeps the others', { skip }, () => {
  const disk = blankDisk();
  putFile(disk, 'keep.dat', Uint8Array.from({ length: 3000 }, (_, i) => i & 255));
  const before = freeGranules(disk);
  run('dim a,1250\nbsave "grow.dat",a\nstop\n', { disk });
  assert.equal(freeGranules(disk), before - 3);
  run('a="shrunk"\nbsave "grow.dat",a,7\nstop\n', { disk });
  assert.equal(freeGranules(disk), before - 1);
  const files = readFiles(disk);
  assert.equal(hex(files['GROW.DAT'].bytes), hex(Buffer.from('shrunk\0')));
  assert.equal(files['KEEP.DAT'].bytes.length, 3000);
  assert.deepEqual(Object.keys(files), ['KEEP.DAT', 'GROW.DAT']);
});

test('a full disk or directory is an error and leaves the disk untouched', { skip }, () => {
  const disk = blankDisk();
  for (let i = 0; i < 33; i++) putFile(disk, `f${i}.dat`, Uint8Array.from([i]), { start: 0 });   // 33 of 68 granules
  putFile(disk, 'big.dat', new Uint8Array(30 * 2304), { start: 40 });                            // 30 more: 5 left
  assert.equal(freeGranules(disk), 5);
  const before = Uint8Array.from(disk);
  const { text } = run('dim a,500\nbsave "ok.dat",a,2000\nmes "saved"\nsdim b,64\nbsave "huge.dat",b,6\nmes "again"\nstop\n', { disk });
  assert.equal(text, 'saved\nagain\n');
  const full = run('dim a,3000\nbsave "huge.dat",a\nmes "no"\nstop\n', { disk: Uint8Array.from(disk) });
  assert.equal(full.text, 'FILE I/O ERROR\n');
  const snapshot = Uint8Array.from(before);
  const refused = run('dim a,3000\nbsave "huge.dat",a\nmes "no"\nstop\n', { disk: snapshot });
  assert.deepEqual(snapshot, before, 'the failed save wrote nothing to the FAT or the directory');
  assert.equal(refused.text, 'FILE I/O ERROR\n');

  const crowded = blankDisk();
  for (let sector = 3; sector <= 11; sector++) {
    for (let slot = 0; slot < 8; slot++) {
      const at = (17 * 18 + sector - 1) * 256 + slot * 32;
      crowded.set(Buffer.from(`F${sector}${slot}`.padEnd(8) + 'DAT'), at);
      crowded[at + 13] = 0;                          // they all claim granule 0, which is fine for a directory test
    }
  }
  const fatAt = (17 * 18 + 1) * 256;
  crowded.fill(0xff, fatAt, fatAt + 68); crowded[fatAt] = 0xc1;
  const noSlot = run('a=1\nbsave "new.dat",a\nmes "x"\nstop\n', { disk: crowded });
  assert.equal(noSlot.text, 'FILE I/O ERROR\n');
  // a killed entry (first byte 0) is a free slot
  crowded[(17 * 18 + 4) * 256 + 5 * 32] = 0;
  const reused = run('a=1\nbsave "new.dat",a\nmes "saved"\nstop\n', { disk: crowded });
  assert.equal(reused.text, 'saved\n');
  assert.equal(hex(reused.files['NEW.DAT'].bytes), '01000000');
});

test('a disk error ends the program with FILE I/O ERROR whichever sector read or write fails', { skip }, () => {
  const source = 'a="hi"\nsdim b,8\nexist "t.dat"\nbsave "t.dat",a,2\nbload "t.dat",b\nmes "end"\nstop\n';
  const good = run(source);
  assert.equal(good.text, 'end\n');
  const calls = good.log.length;
  assert.ok(calls > 6);
  for (let n = 1; n <= calls; n++) {
    const { text } = run(source, { failAt: n });
    assert.equal(text, 'FILE I/O ERROR\n', `DSKCON call ${n} failing`);
  }
  assert.equal(run(source, { noRom: true }).text, 'FILE I/O ERROR\n');
});

test('names: upper-cased, 8.3, optional :drive; bad names are errors (exist says -1)', { skip }, () => {
  const names = run('a="x"\nbsave "Mixed.Dat",a,1\nbsave "noext",a,1\nbsave "a.b",a,1\nbsave "abcdefgh.xyz",a,1\nstop\n');
  assert.deepEqual(Object.keys(names.files), ['MIXED.DAT', 'NOEXT.', 'A.B', 'ABCDEFGH.XYZ']);
  const second = [blankDisk(), blankDisk()];
  run('a="x"\nbsave "d.dat:1",a,1\nbsave "e.dat:0",a,1\nstop\n', { disks: second });
  assert.deepEqual(Object.keys(readFiles(second[0])), ['E.DAT']);
  assert.deepEqual(Object.keys(readFiles(second[1])), ['D.DAT']);
  for (const bad of ['abcdefghi.dat', 'a.abcd', '', '.dat', 'a/b.dat', 'a\\\\b', 'a*.dat', 'a.dat:4', 'a.dat:1x', 'a b.dat']) {
    assert.equal(run(`exist "${bad}"\nmes strsize\nstop\n`).text, '-1\n', `exist "${bad}"`);
    assert.equal(run(`a="x"\nbsave "${bad}",a,1\nmes "no"\nstop\n`).text, 'FILE I/O ERROR\n', `bsave "${bad}"`);
  }
  assert.equal(run('a="x"\nbload "nope.dat",a\nmes "no"\nstop\n').text, 'FILE I/O ERROR\n');
});

test('the FAT is mirrored into Disk BASIC\'s RAM copy, and DSKCON always gets DP=0 and a 256-byte buffer', { skip }, () => {
  const r = buildHsp('a="x"\nbsave "m.dat",a,1\nstop\n');
  assert.ok(r.ok);
  const disk = blankDisk();
  const log = [];
  let machine;
  runImage(emu, r.linked, { setup: m => { machine = m; installDisk(m, disk, log); } });
  const fat = disk.subarray((17 * 18 + 1) * 256, (17 * 18 + 1) * 256 + 68);
  assert.equal(fat[0], 0xc1);
  assert.deepEqual([...Array(68)].map((_, i) => machine.read8(0x0806 + i)), [...fat]);
  assert.ok(log.every(c => c.op === 2 || c.op === 3));
  assert.ok(log.every(c => c.drive === 0));
  assert.ok(log.some(c => c.op === 3 && c.track === 17 && c.sector === 2), 'the FAT is written');
  assert.ok(log.some(c => c.op === 3 && c.track === 17 && c.sector === 3), 'the directory is written');
});

test('bsave and bload move ints and arrays as HSP\'s little-endian image, also under #int16', { skip }, () => {
  const out = run('#int16\nx=$1234\ndim v,2\nv(0)=$0102\nv(1)=$0304\nbsave "i.dat",x\nbsave "v.dat",v\nbsave "p.dat",v,3\nstop\n');
  assert.equal(hex(out.files['I.DAT'].bytes), '3412');
  assert.equal(hex(out.files['V.DAT'].bytes), '02010403');
  assert.equal(hex(out.files['P.DAT'].bytes), '020104');
  const back = run('#int16\ndim w,2\nbload "v.dat",w\nmes w(0)\nmes w(1)\nexist "v.dat"\nmes strsize\nstop\n', { disk: out.disk });
  assert.equal(back.text, '258\n772\n4\n');
});

test('stat is 0 afterwards, strsize can be read before any exist, a zero-length file loads nothing', { skip }, () => {
  const { text } = run('stat=5\nmes strsize\nsdim a,8\na="abc"\nbsave "z.dat",a,0\nmes stat\nbload "z.dat",a\nmes a\nexist "z.dat"\nmes strsize\nmes stat\nstop\n');
  assert.equal(text, '0\n0\nabc\n0\n0\n');
});

test('the file commands are diagnosed where they cannot work', { skip }, () => {
  rejected('screen 0,256,200\nexist "a"\n', /text mode only/);
  rejected('a=1\nbsave "a.dat"\n', /takes a file name/);
  rejected('a=1\nbsave "a.dat",a,1,2\n', /file offset is not supported/);
  rejected('a=1\nbload "a.dat",a,1,2,3\n', /takes a file name/);
  rejected('exist 5\n', /file name as text/);
  rejected('a=1\nbsave 5,a\n', /file name as text/);
  rejected('a=1\nbsave "a",a+1\n', /needs a variable/);
  rejected('a=1.5\nbsave "a",a\n', /reals is not supported/);
  rejected('bload "a",nothing\n', /not been given a value/);
  rejected('exist\n', /./);
});

test('tutorial 25 matches the real runtime and leaves valid files on the disk', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/25-files/${name}`, import.meta.url), 'utf8');
  const { text, files } = run(read('files.hsp'));
  assert.equal(text, read('expected-disk.txt'));
  assert.equal(files['HI.DAT'].bytes.length, 16);
  assert.equal(Buffer.from(files['NOTE.DAT'].bytes).toString(), 'CoCo 3 shooter');
});

test('tutorial 59 matches the real runtime and leaves the note on the disk', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/59-note-files/${name}`, import.meta.url), 'utf8');
  const { text, files } = run(read('notefiles.hsp'));
  assert.equal(text, read('expected-disk.txt'));
  assert.equal(Buffer.from(files['LIST.TXT'].bytes).toString(), 'bread\rmilk\reggs\r');   // noteadd ends lines with a CR (Linux OpenHSP writes LF)
});

test('note files: refusals, a missing file, a file bigger than the buffer, and stat is left alone', { skip }, () => {
  rejected('noteload\n', /noteload needs/);
  rejected('notesave\n', /notesave needs/);
  rejected('sdim a,16\nnotesel a\nnoteload "a","b","c"\n', /noteload takes/);
  rejected('sdim a,16\nnotesel a\nnotesave "a","b"\n', /notesave takes/);
  const disk = blankDisk();
  putFile(disk, 'big.txt', Buffer.from('line one\nline two\nline three\n'.repeat(5)), { start: 0 });
  const r = run('sdim a,64\nnotesel a\nnoteload "big.txt"\nmes notesize\nmes notemax\nexist "big.txt"\nn = strsize\nnoteload "big.txt",20\nmes notesize\nmes strsize\nmes n\n', { disk });
  assert.equal(r.text, '63\n7\n20\n145\n145\n');         // cut to the buffer (63), then to the limit (20); the file itself is 145 bytes
  assert.equal(run('sdim a,16\nnotesel a\nnoteload "gone.txt"\nmes "after"\n').text, 'FILE I/O ERROR\n');
});

test('tutorial 61: bcopy and delete leave the right files on the disk', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/61-delete-copy/${name}`, import.meta.url), 'utf8');
  const { text, files, disk } = run(read('delcopy.hsp'));
  assert.equal(text, read('expected-disk.txt'));
  assert.equal(Object.keys(files).join(), 'COPY.DAT');
  assert.equal(Buffer.from(files['COPY.DAT'].bytes).toString(), 'Hello');
  assert.equal(freeGranules(disk), 68 - 1, 'the copy uses one granule; the deleted file freed its own');
});

test('delete: frees the granules, keeps the other files, leaves the slot reusable, and refuses what is missing', { skip }, () => {
  const disk = blankDisk();
  putFile(disk, 'keep.dat', Buffer.from('keepme'), { start: 0 });
  putFile(disk, 'big.dat', new Uint8Array(5000).fill(7), { start: 10 });         // three granules
  putFile(disk, 'tail.dat', Buffer.from('tail'), { start: 20 });
  const before = freeGranules(disk);
  const r = run('exist "big.dat"\nmes strsize\ndelete "big.dat"\nmes stat\nexist "big.dat"\nmes strsize\nexist "keep.dat"\nmes strsize\nexist "tail.dat"\nmes strsize\nbsave "new.dat",a,1\nstop\n'.replace('bsave "new.dat",a,1', 'a="new"\nbsave "new.dat",a,3'), { disk });
  assert.equal(r.text, '5000\n0\n-1\n6\n4\n');
  assert.deepEqual(Object.keys(r.files).sort(), ['KEEP.DAT', 'NEW.DAT', 'TAIL.DAT']);
  assert.equal(Buffer.from(r.files['KEEP.DAT'].bytes).toString(), 'keepme');
  assert.equal(freeGranules(disk), before + 3 - 1, 'three granules freed (5000 bytes), one taken by the new file');
  assert.equal(run('delete "nofile.dat"\nmes "after"\nstop\n').text, 'FILE I/O ERROR\n');
  assert.equal(run('delete "bad?name"\nmes "after"\nstop\n').text, 'FILE I/O ERROR\n');
  rejected('delete\n', /./);
  rejected('delete "a","b"\n', /takes one file name/);
  rejected('bcopy "a"\n', /bcopy needs/);
  rejected('bcopy "a","b","c"\n', /bcopy takes/);
  // bcopy: overwrite, an empty file, a missing source, and a file bigger than its buffer
  const d2 = blankDisk();
  putFile(d2, 'src.dat', Buffer.from('twelve bytes'), { start: 0 });
  putFile(d2, 'dst.dat', Buffer.from('this will be replaced by the copy'), { start: 10 });
  putFile(d2, 'zero.dat', Buffer.alloc(0), { start: 20 });
  const c = run('bcopy "src.dat","dst.dat"\nbcopy "zero.dat","z2.dat"\nexist "dst.dat"\nmes strsize\nexist "z2.dat"\nmes strsize\nstop\n', { disk: d2 });
  assert.equal(c.text, '12\n0\n');
  assert.equal(Buffer.from(c.files['DST.DAT'].bytes).toString(), 'twelve bytes');
  assert.equal(run('bcopy "gone.dat","x.dat"\nmes "after"\nstop\n').text, 'FILE I/O ERROR\n');
  const d3 = blankDisk();
  putFile(d3, 'big.dat', new Uint8Array(3000).fill(1), { start: 0 });
  assert.equal(run('bcopy "big.dat","b2.dat"\nmes "after"\nstop\n', { disk: d3 }).text, 'FILE I/O ERROR\n');
});
