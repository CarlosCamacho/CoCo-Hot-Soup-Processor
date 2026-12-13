// Double-buffered screen (screen 0,256,200,24,2): two 224-row pages, one shown while the other is drawn, flipped by
// 'redraw'. The terrain is a pattern that repeats every 24 rows; objects are erased by copying the pattern back.
// The reference model is written from that description, not from the compiler's address arithmetic.
// UNQUALIFIED against hardware: the GIME is assumed to apply a new start address at the next vertical blank.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, readBuffer } from './run-native.js';
import { writeGif } from './gif-writer.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const random = seed => { let s = seed; return n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; }; };
const n = v => (v < 0 ? `0-${-v}` : String(v));
const W = 256, H = 200, P = 24, R = P + H;

class Model {
  constructor(sprites, pattern) {
    this.sprites = sprites;
    this.pages = [0, 1].map(() => {
      const b = new Uint8Array(W * R);
      for (let j = 0; j < R; j++) for (let x = 0; x < W; x++) b[j * W + x] = pattern(j % P, x);
      return b;
    });
    this.pattern = pattern;
    this.back = 1; this.sv = 0; this.shown = { page: 0, row: 0 };
    this.records = [new Map(), new Map()];
  }
  scroll(v) { this.sv = ((v % P) + P) % P; }
  erase(g, i) {
    const rec = this.records[this.back].get(`${g}.${i}`);
    if (!rec) return;
    this.records[this.back].delete(`${g}.${i}`);
    const buf = this.pages[this.back];
    for (let r = 0; r < rec.h; r++) for (let k = 0; k < rec.foot * 2; k++) buf[(rec.row + r) * W + rec.x0 + k] = this.pattern((rec.row + r) % P, rec.x0 + k);
  }
  put(g, i, x, y, id) {
    this.erase(g, i);
    const sp = this.sprites[id];
    if (x < 0 || y < 0 || x + sp.w > W || y + sp.h > H) return;
    const row = this.sv + y;
    const foot = (x & 1) ? (sp.w + 2) >> 1 : (sp.w + 1) >> 1;
    const buf = this.pages[this.back];
    for (let r = 0; r < sp.h; r++) for (let c = 0; c < sp.w; c++) if (sp.pixels[r * sp.w + c]) buf[(row + r) * W + x + c] = sp.pixels[r * sp.w + c];
    this.records[this.back].set(`${g}.${i}`, { row, x0: 2 * (x >> 1), foot, h: sp.h });
  }
  clear(g, count) { for (let i = count - 1; i >= 0; i--) this.erase(g, i); }
  redraw() { this.shown = { page: this.back, row: this.sv }; this.back ^= 1; }
}

test('random drawing into two pages, scrolling and flipping matches the reference', { skip }, () => {
  for (const seed of [1, 2, 3]) {
    const rand = random(4242 + seed);
    const assets = new Map();
    const sprites = {};
    const lines = ['#int16', `screen 0,${W},${H},${P},2`];
    const th = P / 2;
    const tiles = [];
    for (let k = 0, count = 1 + rand(3); k < count; k++) {
      const tw = 7 + rand(40);
      const tpix = Uint8Array.from({ length: tw * th }, () => rand(16));
      assets.set(`t${k}.gif`, writeGif(tw, th, tpix, [[255, 0, 255]]));
      tiles.push({ tw, tpix });
      lines.push(`terrain "t${k}.gif",0,0,${tw},${th}`);
    }
    const total = tiles.reduce((sum, t) => sum + t.tw, 0);
    const fold = r => { const m = ((r % P) + P) % P; return m < th ? m : P - 1 - m; };
    const pattern = (r, x) => {
      let c = x % total, k = 0;
      while (c >= tiles[k].tw) { c -= tiles[k].tw; k++; }
      const copy = Math.floor(x / total) * tiles.length + k;
      return tiles[k].tpix[fold(copy & 1 ? r + (th >> 1) : r) * tiles[k].tw + c];
    };
    for (let id = 1; id <= 3; id++) {
      const w = 3 + rand(24), h = 3 + rand(22);
      const pixels = Uint8Array.from({ length: w * h }, () => (rand(100) < 30 ? 0 : 1 + rand(15)));
      assets.set(`s${id}.gif`, writeGif(w, h, pixels, [[255, 0, 255]]));
      sprites[id] = { w, h, pixels };
      lines.push(`sprload ${id},"s${id}.gif",0,0,${w},${h}`);
    }
    lines.push('objdef 0,1,3', 'objdef 1,2,4', 'objdef 2,3,2,1');
    const counts = [3, 4, 2];
    const model = new Model(sprites, pattern);
    let puts = 0, flips = 0, scrolls = 0;
    for (let step = 0; step < 110; step++) {
      const pick = rand(100);
      if (pick < 14) { const v = rand(3 * P) - P; lines.push(`scroll ${n(v)}`); model.scroll(v); scrolls++; }
      else if (pick < 66) {
        const g = rand(3), i = rand(counts[g]), id = g + 1;
        const x = rand(W - sprites[id].w + 8) - 4, y = rand(H - sprites[id].h + 8) - 4;
        lines.push(`objput ${g},${i},${n(x)},${n(y)}`); model.put(g, i, x, y, id); puts++;
      } else if (pick < 76) { const g = rand(3), i = rand(counts[g]); lines.push(`objerase ${g},${i}`); model.erase(g, i); }
      else if (pick < 86) { const g = rand(3); lines.push(`objclear ${g}`); model.clear(g, counts[g]); }
      else { lines.push('redraw'); model.redraw(); flips++; }
    }
    const r = buildHsp(lines.join('\n') + '\n', { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const g = runGraphics(emu, r.linked);
    const buffer = readBuffer(g.machine, W, 2 * R);
    for (let p = 0; p < 2; p++) {
      let wrong = 0, first = -1;
      for (let i = 0; i < W * R; i++) if (buffer[p * W * R + i] !== model.pages[p][i]) { wrong++; if (first < 0) first = i; }
      assert.equal(wrong, 0, `seed ${seed}: page ${p} has ${wrong} wrong pixels (first at row ${Math.floor(first / W)} x ${first % W})`);
    }
    const screen = g.screen.pixels;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (screen[y * W + x] !== model.pages[model.shown.page][(model.shown.row + y) * W + x]) assert.fail(`seed ${seed}: shown screen differs at ${x},${y}`);
    }
    assert.ok(puts > 25 && flips > 4 && scrolls > 3, `${puts} puts, ${flips} flips, ${scrolls} scrolls`);
  }
});

test('a double-buffered screen shows the page drawn before the last redraw, not the one being drawn', { skip }, () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(9), [[255, 0, 255]])]]);
  const head = '#int16\nscreen 0,256,200,24,2\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,1\n';
  const shot = body => {
    const r = buildHsp(head + body, { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    return [...runGraphics(emu, r.linked).screen.pixels].filter(v => v === 9).length;
  };
  assert.equal(shot('objput 0,0,20,20\n'), 0, 'drawn on the hidden page only');
  assert.equal(shot('objput 0,0,20,20\nredraw\n'), 64, 'shown after redraw');
  assert.equal(shot('objput 0,0,20,20\nredraw\nobjclear 0\nobjput 0,0,60,60\n'), 64, 'drawing the next frame does not touch the shown page');
  assert.equal(shot('objput 0,0,20,20\nredraw\nobjclear 0\nobjput 0,0,60,60\nredraw\n'), 64, 'the old object was erased from its own page');
});

test('double-buffer diagnostics', () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(1), [[255, 0, 255]])]]);
  const rejects = (source, pattern) => {
    const r = buildHsp(source, { exit: 'return', readAsset: name => assets.get(name) });
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('screen 0,320,200,24,2\n', /256x200/);
  rejects('screen 0,256,200,30,2\n', /2 to 24 rows/);
  rejects('screen 0,256,200,0,2\n', /256x200/);
  rejects('screen 0,256,200,24,2\nterrain "a.gif",0,0,8,8\n', /half the buffer height/);
  rejects('screen 0,256,200,248\nterrain "a.gif",0,0,8,12\n', /double-buffered screen/);
  rejects('screen 0,256,200,24,2\nsprload 1,"a.gif",0,0,8,8\ntileload 1,"a.gif",0,0,8,8\ntilerow 1,0,0,0\n', /not used on a double-buffered screen/);
});
