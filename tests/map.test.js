// The 160x200 tile-map screen (screen 0,160,200,P,2): two pages of 400 rows (the 200-row picture twice), a map of
// 16-pixel tiles P rows high that scrolls without repeating, objects erased by copying the map's tiles back.
// The reference model works on world rows and the map as the commands describe them, not on the compiler's arithmetic.
// UNQUALIFIED against hardware: Core's JS emulator only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, readBuffer, runImage } from './run-native.js';
import { writeGif } from './gif-writer.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const random = seed => { let s = seed; return n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; }; };
const n = v => (v < 0 ? `0-${-v}` : String(v));
const W = 160, H = 200, ROWS = 400;
const mod = (a, b) => ((a % b) + b) % b;

class Model {
  constructor(P, tiles, sprites) {
    this.P = P; this.tiles = tiles; this.sprites = sprites;
    let R = 1; while (R < Math.ceil(H / P) + 3) R *= 2;
    this.R = R;
    this.map = new Uint8Array(R * 10);
    this.pages = [0, 1].map(() => new Uint8Array(W * ROWS));
    this.top = [0, 0];
    this.back = 1; this.shown = 0;
    this.records = [new Map(), new Map()];
    for (const p of [0, 1]) this.full(p);
  }
  pixel(w, x) {
    const tile = this.map[mod(Math.floor(w / this.P), this.R) * 10 + (x >> 4)];
    return this.tiles[tile][mod(w, this.P) * 16 + (x & 15)];
  }
  render(p, w) {
    const b = mod(w, H);
    for (const row of [b, b + H]) for (let x = 0; x < W; x++) this.pages[p][row * W + x] = this.pixel(w, x);
  }
  full(p) { for (let w = this.top[p]; w < this.top[p] + H; w++) this.render(p, w); }
  scroll(v) {
    const p = this.back, d = v - this.top[p];
    if (d === 0) return;
    if (d < 0 && d >= -199) { for (let w = this.top[p] - 1; w >= v; w--) this.render(p, w); this.top[p] = v; }
    else { this.top[p] = v; this.full(p); }
  }
  erase(g, i) {
    const p = this.back, rec = this.records[p].get(`${g}.${i}`);
    if (!rec) return;
    this.records[p].delete(`${g}.${i}`);
    const s = mod(this.top[p], H);
    for (let r = 0; r < rec.h; r++) {
      const row = rec.row + r, w = this.top[p] + mod(row - s, H);
      for (let k = 0; k < rec.foot * 2; k++) this.pages[p][row * W + rec.x0 + k] = this.pixel(w, rec.x0 + k);
    }
  }
  put(g, i, x, y, id) {
    this.erase(g, i);
    const sp = this.sprites[id], p = this.back;
    if (x < 0 || y < 0 || x + sp.w > W || y + sp.h > H) return;
    const row = mod(this.top[p], H) + y;
    const foot = (x & 1) ? (sp.w + 2) >> 1 : (sp.w + 1) >> 1;
    for (let r = 0; r < sp.h; r++) for (let c = 0; c < sp.w; c++) if (sp.pixels[r * sp.w + c]) this.pages[p][(row + r) * W + x + c] = sp.pixels[r * sp.w + c];
    this.records[p].set(`${g}.${i}`, { row, x0: 2 * (x >> 1), foot, h: sp.h });
  }
  stamp(x, y, id) {
    const sp = this.sprites[id], p = this.back;
    if (x < 0 || y < 0 || x + sp.w > W || y + sp.h > H) return;
    const row = mod(this.top[p], H) + y;
    for (let r = 0; r < sp.h; r++) for (let c = 0; c < sp.w; c++) if (sp.pixels[r * sp.w + c]) this.pages[p][(row + r) * W + x + c] = sp.pixels[r * sp.w + c];
  }
  clear(g, count) { for (let i = count - 1; i >= 0; i--) this.erase(g, i); }
  terrmap(row, col, tile) { this.map[mod(row, this.R) * 10 + col] = tile; }
  // terrback: see-through tiles (from this.see) are their own pixels over ground tile g; color 0 is see-through.
  setGround(g) {
    for (let k = this.see; k < this.tiles.length; k++) this.tiles[k] = this.own[k].map((v, i) => v || this.tiles[g][i]);
  }
  // terrcell: tile rows r0 to r1-1 of the cell, on the page being drawn now; on the shown page once it is the page being
  // drawn again (after the next redraw, from the map as it is then), or now when 8 are already waiting.
  drawCell(p, row, col, r0, r1) {
    for (let i = r0; i < Math.min(r1, this.P); i++) {
      const w = row * this.P + i;
      if (w < this.top[p] || w >= this.top[p] + H) continue;
      const b = mod(w, H);
      for (const r of [b, b + H]) for (let x = col * 16; x < col * 16 + 16; x++) this.pages[p][r * W + x] = this.pixel(w, x);
    }
  }
  cell(row, col, r0 = 0, r1 = 255) {
    if (col >= 10 || r0 >= Math.min(r1, this.P)) return;
    this.drawCell(this.back, row, col, r0, r1);
    this.waiting ??= [];
    if (this.waiting.length < 8) this.waiting.push([row, col, r0, r1]);
    else this.drawCell(this.shown, row, col, r0, r1);
  }
  fill() { this.full(0); this.full(1); }
  redraw() {
    this.shown = this.back; this.back ^= 1;
    for (const [row, col, r0, r1] of this.waiting ?? []) this.drawCell(this.back, row, col, r0, r1);
    this.waiting = [];
  }
}

test('a scrolling tile map, objects and page flips match the reference', { skip }, async () => {
  for (const [seed, P] of [[1, 24], [2, 16], [3, 8], [4, 48]]) {
    const rand = random(9090 + seed);
    const assets = new Map();
    const lines = ['#int16', `screen 0,${W},${H},${P},2`];
    const tiles = [], own = [];
    // Seeds 2 and 3: the last two tiles are see-through (flag 8; about a third of their pixels are color 0).
    const count = seed === 1 ? 22 : 2 + rand(5), see = seed === 2 || seed === 3 ? Math.max(1, count - 2) : count;
    for (let k = 0; k < count; k++) {
      const pix = Uint8Array.from({ length: 16 * P }, () => (k >= see && rand(3) === 0 ? 0 : rand(16)));
      assets.set(`t${k}.gif`, writeGif(16, P, pix, [[255, 0, 255]]));
      own.push(pix);
      tiles.push(k >= see ? pix.map((v, i) => v || tiles[0][i]) : pix);
      lines.push(`terrain "t${k}.gif",0,0,16,${P},${k >= see ? 10 : 2}`);
    }
    const sprites = {};
    for (let id = 1; id <= 3; id++) {
      const w = 2 + rand(30), h = 2 + rand(40);
      const pixels = Uint8Array.from({ length: w * h }, () => (rand(100) < 30 ? 0 : 1 + rand(15)));
      assets.set(`s${id}.gif`, writeGif(w, h, pixels, [[255, 0, 255]]));
      sprites[id] = { w, h, pixels };
      lines.push(`sprload ${id},"s${id}.gif",0,0,${w},${h}`);
    }
    lines.push('objdef 0,1,3', 'objdef 1,2,4', 'objdef 2,3,2');
    const counts = [3, 4, 2];
    const model = new Model(P, tiles, sprites);
    model.see = see; model.own = own;
    let top = 0, puts = 0, flips = 0, scrolls = 0, maps = 0;
    for (let step = 0; step < 160; step++) {
      const pick = rand(100);
      if (pick < 22) {
        const jump = rand(20);
        top = jump === 0 ? top + rand(300) - 100 : jump === 1 ? top - 200 - rand(50) : top - rand(30);
        lines.push(`scroll ${n(top)}`); model.scroll(top); scrolls++;
      } else if (pick < 34) {
        const row = Math.floor(top / P) - 1 + rand(4), col = rand(10), tile = rand(tiles.length);
        lines.push(`terrmap ${n(row)},${col},${tile}`); model.terrmap(row, col, tile); maps++;
      } else if (pick < 36) { lines.push('terrfill'); model.fill(); }
      else if (pick < 38 && see < count) { const g = rand(see); lines.push(`terrback ${g}`); model.setGround(g); }
      else if (pick < 44) {
        const row = Math.floor(top / P) - 2 + rand(Math.ceil(H / P) + 4), col = rand(10);
        if (rand(2)) { lines.push(`terrcell ${n(row)},${col}`); model.cell(row, col); }
        else { const r0 = rand(P + 2), r1 = rand(P + 4); lines.push(`terrcell ${n(row)},${col},${r0},${r1}`); model.cell(row, col, r0, r1); }
      }
      else if (pick < 74) {
        const g = rand(3), i = rand(counts[g]), id = g + 1;
        const x = rand(W - sprites[id].w + 6) - 3, y = rand(H - sprites[id].h + 6) - 3;
        lines.push(`objput ${g},${i},${n(x)},${n(y)}`); model.put(g, i, x, y, id); puts++;
      } else if (pick < 76) { const g = rand(3), i = rand(counts[g]); lines.push(`objerase ${g},${i}`); model.erase(g, i); }
      else if (pick < 80) {
        const g = rand(3), id = g + 1;
        const x = rand(W - sprites[id].w + 6) - 3, y = rand(H - sprites[id].h + 6) - 3;
        lines.push(`objstamp ${g},${n(x)},${n(y)}`); model.stamp(x, y, id);
      }
      else if (pick < 88) { const g = rand(3); lines.push(`objclear ${g}`); model.clear(g, counts[g]); }
      else { lines.push('redraw'); model.redraw(); flips++; }
    }
    const r = buildHsp(lines.join('\n') + '\n', { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const g = runGraphics(emu, r.linked);
    const buffer = readBuffer(g.machine, W, 2 * ROWS);
    for (let p = 0; p < 2; p++) {
      let wrong = 0, first = -1;
      for (let i = 0; i < W * ROWS; i++) if (buffer[p * W * ROWS + i] !== model.pages[p][i]) { wrong++; if (first < 0) first = i; }
      assert.equal(wrong, 0, `seed ${seed} P ${P}: page ${p} has ${wrong} wrong pixels (first at row ${Math.floor(first / W)} x ${first % W})`);
    }
    const s = mod(model.top[model.shown], H);
    const screen = g.screen.pixels;
    assert.equal(g.screen.width, W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (screen[y * W + x] !== model.pages[model.shown][(s + y) * W + x]) assert.fail(`seed ${seed}: shown screen differs at ${x},${y}`);
    }
    assert.ok(puts > 30 && flips > 8 && scrolls > 15 && maps > 8, `${puts} puts, ${flips} flips, ${scrolls} scrolls, ${maps} maps`);
  }
});

test('160x200 map diagnostics', () => {
  const assets = new Map([['a.gif', writeGif(16, 24, new Uint8Array(16 * 24).fill(1), [[255, 0, 255]])], ['b.gif', writeGif(32, 24, new Uint8Array(32 * 24).fill(1), [[255, 0, 255]])]]);
  const rejects = (source, pattern) => {
    const r = buildHsp(source, { exit: 'return', readAsset: name => assets.get(name) });
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('screen 0,160,200\n', /double buffered with a tile map/);
  rejects('screen 0,160,200,4,2\n', /8 to 48 rows/);
  rejects('screen 0,160,200,24,2\nterrain "b.gif",0,0,32,24,2\n', /16 pixels wide/);
  rejects('screen 0,160,200,24,2\nterrain "a.gif",0,0,16,24,2\nterrmap 1,2\n', /terrmap/);
  rejects('screen 0,256,200,24,2\nterrain "b.gif",0,0,32,12,1\nterrcell 1,2\n', /tile-map screen/);
  rejects('screen 0,160,200,24,2\nterrain "a.gif",0,0,16,24,2\nterrcell 1,2,3\n', /first row,end row/);
  rejects('screen 0,160,200,24,2\nterrain "a.gif",0,0,16,24,2\nterrback 0\n', /see-through terrain tiles/);
  rejects('screen 0,160,200,24,2\nterrain "a.gif",0,0,16,24,10\nterrain "a.gif",0,0,16,24,2\n', /must come after all the others/);
  rejects('screen 0,256,200\nsprload 1,"a.gif",0,0,4,4\nobjdef 0,1,2\nobjstamp 0,1,1\n', /double-buffered screen/);
  rejects('screen 0,160,200,24,2\nterrain "a.gif",0,0,16,24,2\nobjstamp 0,1,1\n', /has not been defined/);
});

// #nocheck (CoCo extension): a variable subscript is not checked, so the code is smaller; with indexes in range the
// program behaves the same. Out of range it does not stop (the check is gone), where the checked build stops.
test('#nocheck drops the subscript check on variable indexes', { skip }, () => {
  const src = 'dim a,4\ni=2\na(i)=7\nj=i+1\na(j)=a(i)+1\nmes a(2)+a(3)\n';
  const checked = buildHsp(src), unchecked = buildHsp('#nocheck\n' + src);
  assert.ok(checked.ok && unchecked.ok);
  assert.ok(unchecked.imageBytes < checked.imageBytes, `smaller (${unchecked.imageBytes} < ${checked.imageBytes})`);
  assert.equal(runImage(emu, unchecked.linked).text.trim(), '15');
  const over = 'dim a,4\ni=9\na(i)=1\nmes "after"\n';
  assert.match(runImage(emu, buildHsp(over).linked).text, /ARRAY OVERFLOW/);
  assert.match(runImage(emu, buildHsp('#nocheck\n' + over).linked).text, /after/);
});
