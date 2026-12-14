// `input` reads a typed line through the ROM keyboard vector (the model's keys are fed from machine.romKeys).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const keys = text => [...text].map(c => (c === '\r' ? 13 : c === '\b' ? 8 : c.charCodeAt(0)));
const typed = (source, text) => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked, { setup: m => m.romKeys.push(...keys(text)) }).text;
};
const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false, source);
  assert.match(r.diagnostics[0].message, pattern, source);
};

test('input reads a typed line into a text variable and echoes it', { skip }, () => {
  assert.equal(typed('input a\nmes "got:"+a\n', 'hello\r'), 'hello\ngot:hello\n');
  assert.equal(typed('input a\nmes strlen(a)\n', '\r'), '\n0\n');
  assert.equal(typed('input a\ninput b\nmes b+a\n', 'one\rtwo\r'), 'one\ntwo\ntwoone\n');
});

test('input into an int variable reads its number', { skip }, () => {
  assert.equal(typed('n=0\ninput n\nmes n+1\n', '41\r'), '41\n42\n');
  assert.equal(typed('n=7\ninput n\nmes n\n', 'abc\r'), 'abc\n0\n');
  assert.equal(typed('n=7\ninput n\nmes n\n', '-12\r'), '-12\n-12\n');
});

test('input handles backspace, a full buffer, and unprintable keys', { skip }, () => {
  assert.equal(typed('input a\nmes a\n', 'abc\b\bd\r'), 'abc\b\bd\nad\n');
  assert.equal(typed('input a\nmes a\n', '\b\bx\r'), 'x\nx\n');
  assert.equal(typed('sdim s,4\ninput s\nmes s\n', 'abcdef\r'), 'abc\nabc\n');
  assert.equal(typed('input a\nmes a\n', 'a\x01b\r'), 'ab\nab\n');
});

test('input is diagnosed where it cannot work', { skip }, () => {
  rejected('input a,100,20\n', /takes only a variable/);
  rejected('input 5\n', /needs a variable name/);
  rejected('dim a,3\ninput a\n', /not one/);
  rejected('a=1.5\ninput a\n', /not one/);
  rejected('screen 0,256,200\ninput a\n', /text mode only/);
});

test('tutorial 24 runs with typed keys and matches its recorded screen', { skip }, async () => {
  const { readFileSync } = await import('node:fs');
  const read = p => readFileSync(new URL(`../tutorials/24-typing/${p}`, import.meta.url), 'utf8');
  assert.equal(typed(read('typing.hsp'), 'Ann\r5\r').replaceAll('\r\n', '\n'), read('expected-typed.txt'));
  assert.match(typed(read('typing.hsp'), 'Bo\r7\r'), /Lucky seven!/);
});
