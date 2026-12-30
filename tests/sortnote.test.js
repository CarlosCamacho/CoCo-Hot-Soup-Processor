// sortnote, note2array and array2note. conformance/hsp/sortnote.hsp and lesson 81 check sortnote against real OpenHSP;
// note2array and array2note have no oracle (hsp3cl lacks them), so their behavior is pinned here and in lesson 82.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = source => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
};

test('sortnote leaves an empty text empty and does not disturb the selected note', { skip }, () => {
  assert.equal(run('sdim a,64\nsortnote a\nmes "["+a+"]"\n'), '[]\n');
  assert.equal(run('sdim a,64\nsdim b,64\nsdim t,16\nnotesel a\nnoteadd "kept"\nb = "z\\ny"\nsortnote b\nnoteadd "too"\nmes notemax\nnoteget t, 0\nmes t\n'), '2\nkept\n');
});

test('note2array stops when there are more lines than elements', { skip }, () => {
  assert.equal(run('sdim a,8,2\nmes "go"\nb = "1\\n2\\n3"\nnote2array a, b\nmes "no"\n'), 'go\nARRAY OVERFLOW\n');
});

test('the three commands refuse what they cannot do', () => {
  for (const [source, message] of [['sortnote "x"\n', /text variable/], ['note2array a, b\n', /sdim/], ['sdim a,100,30\nb="x"\nnote2array a, b\n', /2000/], ['sdim a,8,2\narray2note "x", a\n', /in a variable/]])
    assert.match(JSON.stringify(buildHsp(source).diagnostics), message, source);
});

test('the note commands end lines with a CR, as "\\n" does', { skip }, () => {
  const source = 'sdim a,64\nsdim o,64\nsdim n,8,2\nnotesel a\nnoteadd "b"\nnoteadd "a"\nmes ""+peek(a,1)+" "+strlen(a)\nsortnote a\nmes ""+peek(a,1)+" "+strlen(a)\nnote2array n,a\narray2note o,n\nmes ""+peek(o,1)+" "+strlen(o)\n';
  assert.equal(run(source), '13 4\n13 4\n13 4\n');
});

test('the note commands work in a graphics program, and a note draws as separate lines', { skip }, () => {
  const screen = body => {
    const r = buildHsp(`screen 0,256,200\ncls 4\ncolor 255,255,255\n${body}\n`, { exit: 'return' });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    return Buffer.from(runGraphics(emu, r.linked, {}).screen.pixels);
  };
  const made = 'sdim a,64\nsdim b,64\nsdim n,8,2\nnotesel a\nnoteadd "TWO"\nnoteadd "ONE"\nsortnote a\nnote2array n,a\narray2note b,n\nmes b';
  assert.deepEqual(screen(made), screen('mes "ONE"\nmes "TWO"\nmes ""'));
});

test('noteload and notesave are refused by name in a graphics program', () => {
  for (const command of ['noteload "f"', 'notesave "f"'])
    assert.match(JSON.stringify(buildHsp(`screen 0,256,200\nsdim a,64\nnotesel a\n${command}\n`).diagnostics), /works in text mode only/, command);
});
