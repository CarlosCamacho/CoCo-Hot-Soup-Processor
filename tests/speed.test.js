// speed fast / speed normal: writes to the SAM's CPU speed registers ($FFD9 fast, $FFD8 normal).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';
import { blankDisk, installDisk } from './decb-disk.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';

// The speed writes a program makes, in order, with the DSKCON calls between them marked 'D'.
const speedLog = (source, { disk = false } = {}) => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const log = [];
  const result = runImage(emu, r.linked, {
    setup: m => {
      if (disk) {
        installDisk(m, blankDisk(), []);
        const hook = m.cpu.onFetch;
        m.cpu.onFetch = pc => { if (pc === 0xd75f) log.push('D'); return hook(pc); };
      }
      const bus = m.cpu.bus, write = bus.write.bind(bus);
      bus.write = (a, v) => { if (a === 0xffd8) log.push('normal'); if (a === 0xffd9) log.push('fast'); return write(a, v); };
    },
  });
  return { log, text: result.text };
};
const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false, source);
  assert.match(r.diagnostics[0].message, pattern, source);
};

test('speed fast and speed normal write the SAM speed registers', { skip }, () => {
  assert.deepEqual(speedLog('speed fast\nmes "a"\nspeed normal\nspeed FAST\n').log, ['fast', 'normal', 'fast', 'normal']);   // the last one hands the machine back at exit
  assert.deepEqual(speedLog('mes "no speed command"\n').log, []);
});

test('disk commands slow the CPU for each sector and restore fast only when the program asked for it', { skip }, () => {
  const plain = speedLog('a=1\nbsave "a.dat",a\nstop\n', { disk: true }).log;
  assert.ok(plain.includes('D'));
  assert.ok(!plain.includes('fast'));
  assert.deepEqual(plain, Array(plain.length / 2).fill(['normal', 'D']).flat(), 'every DSKCON call comes straight after a slow-speed write');

  const fast = speedLog('speed fast\na=1\nbsave "a.dat",a\nexist "a.dat"\nbload "a.dat",a\nstop\n', { disk: true }).log;
  const calls = fast.filter(x => x === 'D').length;
  assert.ok(calls >= 8);
  assert.equal(fast.at(-1), 'normal', 'and the program ends at the normal speed');
  const body = fast.slice(1, -1);
  for (let i = 0; i < body.length; i += 3) assert.deepEqual(body.slice(i, i + 3), ['normal', 'D', 'fast'], `sector call ${i / 3}`);
  assert.equal(fast[0], 'fast');

  const back = speedLog('speed fast\nspeed normal\na=1\nbsave "a.dat",a\nstop\n', { disk: true }).log;
  assert.ok(!back.slice(2).includes('fast'), 'after speed normal the disk commands leave the CPU slow');
});

test('speed works under a screen and is diagnosed when misused', { skip }, () => {
  assert.ok(buildHsp('screen 0,256,200\nspeed fast\n').ok);
  // 'speed' stays a usable variable name, as in HSP
  assert.equal(speedLog('speed=3\nmes speed*2\ndim speed2,2\nspeed2(1)=5\nspeed2(1)+=1\nmes speed2(1)\n').text, '6\n6\n');
  assert.deepEqual(speedLog('speed=3\nspeed fast\nmes speed\n').log, ['fast', 'normal']);
  rejected('speed turbo\n', /takes 'fast' or 'normal'/);
  rejected('speed 1\n', /takes 'fast' or 'normal'/);
  rejected('speed fast,1\n', /takes only/);
});

test('a program that uses speed hands the machine back at the normal speed however it ends', { skip }, () => {
  assert.deepEqual(speedLog('speed fast\nmes "x"\nend\n').log, ['fast', 'normal']);
  assert.deepEqual(speedLog('speed fast\nmes "x"\n').log, ['fast', 'normal'], 'falling off the end');
  assert.deepEqual(speedLog('speed fast\nstop\n').log, ['fast', 'normal']);
  // an error stops the program: FILE I/O ERROR (no disk in this machine) is printed, then the speed goes back
  const err = speedLog('speed fast\nexist "a.dat"\nmes "not reached"\nend\n');
  assert.equal(err.text, 'FILE I/O ERROR\n');
  assert.equal(err.log[err.log.length - 1], 'normal');
  assert.deepEqual(speedLog('mes "no speed command"\nend\n').log, [], 'a program that never uses speed is not touched');
  assert.deepEqual(speedLog('#deffunc go\nspeed fast\nreturn\ngo\nend\n').log, ['fast', 'normal'], 'speed used only inside a #deffunc still counts');
});
