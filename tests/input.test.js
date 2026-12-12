// Keyboard and joystick input (stick, getkey, cocojoy), against Core's JS keyboard-matrix and joystick model.
// The model's key encoding is `column << 4 | row`. UNQUALIFIED against a real keyboard and joystick.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { keys } from '../studio/compiler/hsp-input.js';
import { loadMachine, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const KEY = (col, row) => (col << 4) | row;

const run = (source, setup, options = {}) => {
  const r = buildHsp(source, options);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked, { setup }).text;
};
const hold = (...codes) => machine => { machine.keyboard = new Set(codes); };

test('every supported key is read as its HSP stick bit, alone', { skip }, () => {
  for (const key of keys) {
    assert.equal(run('stick a,0\nmes a\n', hold(KEY(key.col, key.row))), `${key.bit}\n`, key.name);
  }
});

test('several keys add up, and no keys is 0', { skip }, () => {
  const left = KEY(5, 3), space = KEY(7, 3), up = KEY(3, 3);
  assert.equal(run('stick a,0\nmes a\n', hold(left, space, up)), '19\n');
  assert.equal(run('stick a,0\nmes a\n', hold()), '0\n');
});

test('stick reports a key once when it goes down unless it is in the non-trigger mask', { skip }, () => {
  const src = (mask) => `stick a,${mask}\nmes a\nstick a,${mask}\nmes a\nstick a,${mask}\nmes a\n`;
  const state = hold(KEY(5, 3), KEY(7, 3));            // left (1) and space (16) held throughout
  assert.equal(run(src(0), state), '17\n0\n0\n', 'trigger: only the first read');
  assert.equal(run(src(1), state), '17\n1\n1\n', 'left continues, space does not');
  assert.equal(run(src(17), state), '17\n17\n17\n', 'both continuous');
});

test('a key released and pressed again triggers again', { skip }, () => {
  const r = buildHsp('stick a,0\nmes a\nstick a,0\nmes a\nstick a,0\nmes a\n');
  assert.ok(r.ok);
  let lines = 0;
  // Keys down for the first read, released after the first line is printed, down again after the second.
  const text = runImage(emu, r.linked, {
    setup: hold(KEY(5, 3), KEY(7, 3)),
    onChar: (machine, c) => {
      if (c !== 13) return;
      lines++;
      if (lines === 1) machine.keyboard.clear();
      if (lines === 2) { machine.keyboard.add(KEY(5, 3)); machine.keyboard.add(KEY(7, 3)); }
    },
  }).text;
  assert.equal(text, '17\n0\n17\n');
});

test('getkey is 1 while the key is held and 0 otherwise', { skip }, () => {
  const src = 'getkey a,37\ngetkey b,39\ngetkey c,32\ngetkey d,1\nmes ""+a+b+c+d\n';
  assert.equal(run(src, hold(KEY(5, 3), KEY(7, 3))), '1010\n');
  assert.equal(run(src, hold()), '0000\n');
});

test('the 16-bit build reads the same keys (bit 15 is the W key)', { skip }, () => {
  assert.equal(run('#int16\nstick a,0\nmes a\n', hold(KEY(5, 3), KEY(4, 3))), '9\n');
  assert.equal(run('#int16\nstick a,0\nmes a\n', hold(KEY(7, 2))), '-32768\n', 'W is $8000, negative as a 16-bit number');
  assert.equal(run('stick a,0\nmes a\n', hold(KEY(7, 2))), '32768\n');
});

const joystick = (x, y, buttons = 0) => machine => { machine.joystick = [x, y, 63 - x, 63 - y]; machine.joyButtons = buttons; };
test('cocojoy reads direction and fire from the right joystick', { skip }, () => {
  const read = (x, y, buttons) => run('cocojoy a\nmes a\n', joystick(x, y, buttons));
  assert.equal(read(32, 32, 0), '0\n', 'centered');
  assert.equal(read(0, 32, 0), '1\n', 'left');
  assert.equal(read(15, 32, 0), '1\n');
  assert.equal(read(16, 32, 0), '0\n', 'just inside the dead zone');
  assert.equal(read(47, 32, 0), '0\n');
  assert.equal(read(48, 32, 0), '4\n', 'right');
  assert.equal(read(32, 0, 0), '2\n', 'up');
  assert.equal(read(32, 63, 0), '8\n', 'down');
  assert.equal(read(63, 63, 0), '12\n', 'right and down');
  assert.equal(read(0, 0, 0), '3\n', 'left and up');
  assert.equal(read(32, 32, 1), '16\n', 'right fire');
  assert.equal(read(63, 0, 1), '22\n', 'right, up and fire');
  assert.equal(read(32, 32, 4), '32\n', 'second fire');
});

test('cocojoy port 1 reads the left joystick', { skip }, () => {
  const state = machine => { machine.joystick = [32, 32, 0, 63]; machine.joyButtons = 2; };   // left stick: x=0 (left), y=63 (down), left fire
  assert.equal(run('cocojoy a,1\nmes a\n', state), '25\n');
  assert.equal(run('cocojoy a,0\nmes a\n', state), '0\n', 'the right stick is centered with no button');
});

test('input diagnostics', () => {
  const rejects = (source, pattern) => {
    const r = buildHsp(source);
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('stick 5\n', /needs a variable/);
  rejects('getkey a,200\n', /not available on the CoCo keyboard/);
  rejects('k=65\ngetkey a,k\n', /constant key code/);
  rejects('cocojoy a,2\n', /port, 0 \(right\) or 1/);
  rejects('stick a,1,2,3\n', /takes a variable/);
  rejects('s="x"\nstick a,s\n', /must be integers/);
});
