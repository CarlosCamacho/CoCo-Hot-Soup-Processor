// mmplay id,device,slot: the music on the DAC, a CoCo PSG, a Speech/Sound Cartridge, an Orchestra-90 or a Game Master
// Cartridge (the Kit's players). UNQUALIFIED: checked against register models of the cartridges (run-native.js
// installCartridges); no cartridge has been heard. hsp3cl has no multimedia, so there is no OpenHSP oracle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, installCartridges } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const shooter = fileURLToPath(new URL('../games/shooter/', import.meta.url));

const run = (play, carts = {}, frames = 20) => {
  const src = `#int16\nspeed fast\nscreen 0,160,200,24,2\nmmload "music/intro.mid",0,1\ndv=0\n${play}\nresult=stat\nrepeat ${frames}\n  redraw\nloop\n`;
  const r = buildHsp(src, { exit: 'return', baseDir: shooter });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  let log;
  const g = runGraphics(emu, r.linked, { maxCycles: 2_000_000_000, setup: m => { log = installCartridges(m, carts); } });
  const key = [...r.linked.symbols.keys()].find(k => /^hsp_var_\d+_result$/.test(k));
  const a = r.linked.symbols.get(key);
  return { r, g, log, stat: (g.machine.read8(a) << 8) | g.machine.read8(a + 1) };
};

test('mmplay with no device plays on the DAC and links no cartridge player', { skip }, () => {
  const q = run('mmplay 0');
  assert.equal(q.stat, 0);
  assert.ok(q.g.machine.dac.length > 1000, 'the DAC plays');
  assert.ok(!q.r.linked.symbols.has('hsp_mus_out'), 'no chip code when only the DAC is named');
  assert.equal(q.log.log.length, 0, 'nothing written to a cartridge');
});

test('a device that does not answer: stat 1, nothing plays and the music stays on the DAC', { skip }, () => {
  for (const dev of [1, 2]) {
    const q = run(`mmplay 0,${dev},1`);
    assert.equal(q.stat, 1, `device ${dev}`);
    assert.ok(q.g.machine.dac.length < 50, 'nothing plays');
    const after = run(`mmplay 0,${dev},1\nmmplay 0`);
    assert.equal(after.stat, 0, 'the DAC still plays after');
  }
});

test('a device the program does not know: stat 2', { skip }, () => {
  assert.equal(run('dv=7\nmmplay 0,dv,1').stat, 2);
});

test('the CoCo PSG in slot 2: found, the tune on its registers, SCS on slot 2 only while a byte goes out', { skip }, () => {
  const q = run('mmplay 0,1,2', { psg: 2 }, 40);
  assert.equal(q.stat, 0);
  const regs = q.log.log.filter(w => w.addr === 0xff5e).map(w => w.value);
  for (const r of [0, 1, 2, 3, 7, 8, 9]) assert.ok(regs.includes(r), `register ${r} set`);
  const data = q.log.log.filter(w => w.addr === 0xff5e || w.addr === 0xff5f);
  assert.ok(data.every(w => w.scs === 1), 'every PSG byte with SCS on slot 2');
  const mp = q.log.log.filter(w => w.addr === 0xff7f).map(w => w.value);
  assert.ok(mp.includes(0x11) && mp.includes(0x13), 'SCS to slot 2, then back to the disk (slot 4), CTS on slot 2');
  assert.equal(q.log.psg[7] & 0x3f, 0x38, 'the mixer: three tones, no noise');
  const period = q.log.psg[0] | (q.log.psg[1] & 15) << 8;
  assert.ok(period > 20 && period < 4096, `channel A period ${period}`);
  // the same pitch as the DAC: period x phase step = 2 MHz x 65536 / (16 x the sample rate)
  const ia = q.r.linked.symbols.get('hsp_fm_ia') + 1, step = q.g.machine.read8(ia) << 8 | q.g.machine.read8(ia + 1);
  const k = 2000000 * 65536 / (16 * 5100);
  assert.ok(step > 0, "the lead plays"); assert.ok(Math.abs(period * step / k - 1) < 0.02 || period === 4095, `period ${period} for step ${step}`);
  assert.ok(q.g.machine.dac.length < 50, 'the DAC is silent');
});

test('the Speech/Sound Cartridge: detected by its busy line, every byte at 0.89 MHz, direct register mode', { skip }, () => {
  const q = run('mmplay 0,2,1', { ssc: 1 }, 40);
  assert.equal(q.stat, 0);
  const ssc = q.log.log.filter(w => w.addr === 0xff7e);
  assert.ok(ssc.every(w => w.slow), 'every SSC byte with the CPU slowed');
  assert.equal(ssc[0].value, 0xcf, 'the probe: stop all sound');
  assert.ok(ssc.some(w => w.value === 0xaf), 'direct register mode');
  assert.ok(ssc.length > 20, `${ssc.length} bytes`);
});

test('the Orchestra-90: the synthesizer writes its two DACs', { skip }, () => {
  const q = run('mmplay 0,3,0', { orch: true });
  assert.equal(q.stat, 0);
  const left = q.log.log.filter(w => w.addr === 0xff7a).length, right = q.log.log.filter(w => w.addr === 0xff7b).length;
  assert.ok(left > 1000 && right > 1000, `${left} and ${right} samples`);
});

test('the Game Master Cartridge in slot 3: SN76489 bytes at $FF41, slowed, all four channels', { skip }, () => {
  const q = run('mmplay 0,4,3', { gmc: 3 }, 40);
  assert.equal(q.stat, 0, 'write-only: taken as connected');
  const gm = q.log.log.filter(w => w.addr === 0xff41);
  assert.ok(gm.every(w => w.slow && w.scs === 2), 'slowed, SCS on slot 3');
  for (const c of [0, 1, 2]) assert.ok(gm.some(w => (w.value & 0xf0) === (0x80 | c << 5)), `channel ${c} tone`);
  assert.ok(gm.some(w => (w.value & 0xf0) === 0xf0), 'noise channel volume');
});
