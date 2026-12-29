// docs/dispositions.json (and the DISPOSITIONS.md made from it) must agree with what the compiler does: each command,
// function and directive is probed again here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probe, overridden } from '../tools/dispositions.mjs';

const rows = JSON.parse(readFileSync(new URL('../docs/dispositions.json', import.meta.url), 'utf8'));
const statuses = ['supported', 'mapped', 'not yet', 'not applicable'];

test('the dispositions table is well formed', () => {
  assert.ok(rows.length > 300);
  assert.equal(new Set(rows.map(r => r.name)).size, rows.length, 'a name is listed once');
  for (const r of rows) assert.ok(statuses.includes(r.status), `${r.name}: ${r.status}`);
  const md = readFileSync(new URL('../docs/DISPOSITIONS.md', import.meta.url), 'utf8');
  for (const r of rows) assert.ok(md.includes(`\`${r.name}\``), `${r.name} is in DISPOSITIONS.md`);
});

test('every probed command, function and directive is what the table says', () => {
  const wrong = [];
  for (const r of rows) {
    if (r.kind === 'variable' || overridden(r.name)) continue;
    const found = probe(r.name, r.kind === 'function' ? 'function' : 'command').status;
    if (found !== r.status) wrong.push(`${r.name}: table says ${r.status}, compiler says ${found}`);
  }
  assert.deepEqual(wrong, []);
});

test('a PC-only command is refused with its reason, not the generic message', async () => {
  const { buildHsp } = await import('../studio/compiler/hsp-build.js');
  const r = buildHsp('dialog "hi"\n');
  assert.equal(r.ok, false);
  assert.match(r.diagnostics[0].message, /not applicable on a CoCo/);
  assert.match(buildHsp('foo 1\n').diagnostics[0].message, /not supported yet/);
});

test('and, or, xor and not are HSP\'s operator words', async () => {
  const { buildHsp } = await import('../studio/compiler/hsp-build.js');
  assert.equal(buildHsp('a = 5 : b = 3\nmes a and b\nmes a or b\nmes a xor b\nmes a not b\n').ok, true);
  assert.match(buildHsp('#define and 1\n').diagnostics[0].message, /already defines/);
});

test('the Unicode and string-map commands are refused as not applicable, as a command and as a function', async () => {
  const { buildHsp } = await import('../studio/compiler/hsp-build.js');
  for (const source of ['sdim w,64\ncnvstow w,"hi"\n', 'sdim w,64\ncnvstoa w,"hi"\n', 'strexchange "a.map",0\n'])
    assert.match(buildHsp(source).diagnostics[0].message, /^Command '\w+' is not applicable on a CoCo/, source);
  for (const name of ['cnvwtos', 'cnvatos'])
    assert.match(buildHsp(`sdim w,64\nt = ${name}(w)\n`).diagnostics[0].message, new RegExp(`^Function '${name}' is not applicable on a CoCo`));
});

test('window, DLL, COM and fixed-buffer commands are refused as not applicable with their own reasons', async () => {
  const { buildHsp } = await import('../studio/compiler/hsp-build.js');
  for (const [source, reason] of [['width 100,100\n', /no window/], ['gfade 128\n', /16 palette entries/], ['groll 1,1\n', /has no window/], ['callfunc a,0,0\n', /DLL or COM/], ['sdim a,64\nmemexpand a,128\n', /sized when the program is built/]])
    assert.match(buildHsp(source).diagnostics[0].message, reason, source);
});

test('sensors, window-object info, system info, #use and the 64-bit limits are refused with reasons; pack directives and varprop are accepted and do nothing', async () => {
  const { buildHsp } = await import('../studio/compiler/hsp-build.js');
  for (const [source, reason] of [['mes ginfo_accelx\n', /no accelerometer/], ['mes ginfo_gyroz\n', /no accelerometer or gyroscope/], ['a = objinfo(0, 0)\n', /GUI|window/], ['a = sysinfo(0)\n', /one fixed machine/],
    ['#use "x"\n', /HSP3Dish/], ['mes objinfo_mode\n', /no window objects/]])
    assert.match(JSON.stringify(buildHsp(source).diagnostics), reason, source);
  for (const source of ['#packdir "dir"\n#epackdir "dir"\n#ahtmes "hello"\nmes "ok"\n', 'a = 1\nvarprop a, 1\nmes a\n'])
    assert.ok(buildHsp(source).ok, source);
});
