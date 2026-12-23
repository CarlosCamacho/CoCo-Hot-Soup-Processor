// tools/hsp.js: a bad command line gets one line and exit code 2; a file that cannot be read or written gets one line and 1.
// These need no emulator, only the compiler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = new URL('../tools/hsp.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'hsp-cli-'));
const program = join(dir, 'h.hsp');
writeFileSync(program, 'mes 1\n');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const lines = text => text.trim().split('\n');

test('a program that does not exist is one line and exit 1, not a stack trace', () => {
  const r = run(join(dir, 'nope.hsp'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nope\.hsp: cannot read file \(ENOENT\)/);
  assert.equal(lines(r.stderr).length, 1);
});
test('--bin and --dsk need a file name', () => {
  for (const option of ['--bin', '--dsk']) {
    const r = run(program, option);
    assert.equal(r.status, 2, option);
    assert.match(r.stderr, new RegExp(`${option} needs a file name`));
    assert.equal(run(program, option, '--int16').status, 2, 'a following option is not a file name');
  }
});
test('an unknown option, no program and two programs are usage errors', () => {
  assert.match(run(program, '--bogus', 'x').stderr, /unknown option --bogus/);
  assert.equal(run(program, '--bogus', 'x').status, 2);
  assert.equal(run().status, 2);
  assert.equal(run(program, program).status, 2);
});
test('an output file that cannot be written is one line and exit 1', () => {
  const r = run(program, '--bin', join(dir, 'no', 'such', 'dir', 'o.bin'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot write file \(ENOENT\)/);
  assert.equal(lines(r.stderr).length, 1);
});
test('a good build writes the files and exits 0', () => {
  const r = run(program, '--bin', join(dir, 'o.BIN'), '--dsk', join(dir, 'o.DSK'), '--int16');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'o.BIN')) && existsSync(join(dir, 'o.DSK')));
  rmSync(dir, { recursive: true, force: true });
});
