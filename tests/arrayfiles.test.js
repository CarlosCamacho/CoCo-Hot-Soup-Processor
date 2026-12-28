// arraysave / arrayload: a text array to a file, a line to an element, and back (CR line ends, as "\\n" is on the CoCo).
//
// The OpenHSP runtime this repo is compared with (hsp3cl on Linux) does not know these two commands, so there is no oracle
// for them: these tests check the round trip and the bytes written on an emulated Disk BASIC disk (tests/decb-disk.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';
import { blankDisk, installDisk, putFile, readFiles } from './decb-disk.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = (source, disk = blankDisk()) => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const result = runImage(emu, r.linked, { setup: m => installDisk(m, disk, []) });
  return { ...result, files: readFiles(disk) };
};
const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false, source);
  assert.match(r.diagnostics[0].message, pattern, source);
};
const text = r => r.text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');

test('arraysave writes one line per element and arrayload reads them back, clearing the rest', { skip }, () => {
  const r = run([
    'sdim names, 16, 4', 'names(0) = "ann", "bob", "carol"',
    'arraysave "names.txt", names',
    'sdim back, 16, 4', 'back(3) = "stale"',
    'arrayload "names.txt", back',
    'repeat 4 : mes "[" + back(cnt) + "]" : loop',
    'exist "names.txt" : mes strsize',
    'stop',
  ].join('\n'));
  assert.equal(text(r), '[ann]\n[bob]\n[carol]\n[]\n15\n');
  assert.equal(Buffer.from(Object.values(r.files)[0].bytes).toString('latin1'), 'ann\rbob\rcarol\r\r');      // lines end with "\n", which is a single CR (13) on the CoCo; arrayload also takes LF and CRLF
});

test('arrayload takes CR, LF and CRLF line ends, stops at the array size and cuts long lines to the element size', { skip }, () => {
  const disk = blankDisk();
  putFile(disk, 'IN.TXT', Buffer.from('one\r\ntwo\rthree\nfour\nfive\n'));
  const r = run('sdim t, 4, 3\narrayload "in.txt", t\nrepeat 3 : mes t(cnt) : loop\nstop\n', disk);
  assert.equal(text(r), 'one\ntwo\nthr\n');         // a 4-byte element keeps 3 characters
});

test('a high-score table survives a save and a load (sortval + arraysave + arrayload)', { skip }, () => {
  const r = run([
    'sdim name, 8, 3', 'name(0) = "AAA", "BBB", "CCC"',
    'arraysave "hi.txt", name',
    'name(0) = "x", "y", "z"',
    'arrayload "hi.txt", name',
    'mes name(0) + name(1) + name(2)', 'stop',
  ].join('\n'));
  assert.equal(text(r), 'AAABBBCCC\n');
});

test('a missing file stops with the file error, as bload does', { skip }, () => {
  assert.equal(text(run('sdim t, 8, 2\narrayload "nothing.txt", t\nmes "no"\nstop\n')), 'FILE I/O ERROR\n');
});

test('what the array must be, and the argument checks', { skip }, () => {
  rejected('sdim t, 8, 2\narraysave "a"\n', /arraysave needs/);
  rejected('sdim t, 8, 2\narrayload "a", t, 3\n', /arrayload takes/);
  rejected('arraysave "a", 5\n', /name of a text array/);
  rejected('arrayload "a", nope\n', /must be a one-dimensional text array/);
  rejected('sdim t, 8\narraysave "a", t\n', /must be a one-dimensional text array/);
  rejected('sdim t, 64, 40\narraysave "a", t\n', /file buffer takes 2000/);
});

test('tutorial 70: a high-score table is saved, read back and saved again', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/70-array-files/${name}`, import.meta.url), 'utf8');
  const r = run(read('scores.hsp'));
  assert.equal(text(r), read('expected-disk.txt'));
  assert.equal(Buffer.from(r.files['SCORES.TXT'].bytes).toString('latin1'), 'DEE 999\rANN 900\rBOB 750\r');
});
