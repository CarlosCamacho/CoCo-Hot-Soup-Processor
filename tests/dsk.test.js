// The .DSK a build makes holds one file, NAME.BIN: a player types LOADM"NAME":EXEC, with no CLEAR and no BASIC loader
// (graphics programs stage their image in screen blocks and start from a small starter; see tests/game.test.js).
// Read back with the tests' own Disk BASIC reader (tests/decb-disk.js), which shares no code with the build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { readFiles } from './decb-disk.js';

test('the shooter disk holds SHOOTER.BIN, the build\'s own bytes, and nothing else', () => {
  const dir = fileURLToPath(new URL('../games/shooter/', import.meta.url));
  const r = buildHsp(readFileSync(`${dir}shooter.hsp`, 'utf8'), { baseDir: dir, diskName: 'SHOOTER' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const files = readFiles(r.dsk);
  assert.deepEqual(Object.keys(files), ['SHOOTER.BIN']);
  assert.equal(files['SHOOTER.BIN'].type, 2, 'machine language');
  assert.deepEqual(Array.from(files['SHOOTER.BIN'].bytes), Array.from(r.bin));
});
