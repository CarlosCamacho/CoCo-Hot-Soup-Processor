// Compiled sprites: the GIF reader, the sprite compiler, and sprites drawn on the GIME screen model.
// The reference for every pixel is computed here from the GIF data directly, not from the compiler's output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { readGif } from '../studio/gfx/gif.js';
import { compileSprite } from '../studio/gfx/sprite-compiler.js';
import { loadMachine, runGraphics } from './run-native.js';
import { writeGif } from './gif-writer.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const root = fileURLToPath(new URL('../', import.meta.url));

test('the GIF reader decodes all 110 collection files to the sizes and palette the inventory records', () => {
  const inventory = JSON.parse(readFileSync(`${root}assets/arcade-v11/inventory.json`, 'utf8'));
  for (const file of inventory.files) {
    const gif = readGif(readFileSync(`${root}assets/arcade-v11/${file.file}`));
    assert.equal(gif.width, file.width, file.file);
    assert.equal(gif.height, file.height, file.file);
    assert.equal(gif.palette.length, 16);
    assert.equal(gif.transparent, file.transparency_index);
    assert.ok(gif.pixels.every(v => v < 16));
  }
  const ship = readGif(readFileSync(`${root}assets/arcade-v11/01_ships_and_effects/ships.gif`));
  assert.deepEqual(ship.palette[0], [255, 0, 255]);
  assert.equal(ship.pixels[0], 0, 'the corner of the sheet is transparent');
});

test('the test GIF writer round-trips through the reader', () => {
  const pixels = Uint8Array.from({ length: 37 * 5 }, (_, i) => (i * 7 + (i >> 3)) % 16);
  const gif = readGif(writeGif(37, 5, pixels, [[255, 0, 255]]));
  assert.deepEqual([...gif.pixels], [...pixels]);
});

test('compileSprite output for a tiny sprite', () => {
  const even = compileSprite({ name: 's', width: 4, height: 2, pixels: [0, 1, 2, 3, 4, 5, 0, 0] }, { stride: 160 });
  assert.equal(even.text, 's_even\n        LDA     ,X\n        ANDA    #$F0\n        ORA     #$01\n        STA     ,X\n        LDA     #$23\n        STA     1,X\n        LEAX    160,X\n        LDA     #$45\n        STA     ,X\n        RTS\n');
  const odd = compileSprite({ name: 's', width: 2, height: 1, pixels: [1, 2] }, { stride: 160, odd: true });
  assert.match(odd.text, /LDA +,X\n +ANDA +#\$F0\n +ORA +#\$01/);   // an odd start: the first pixel is the right nibble of byte 0
  assert.ok(even.cycles > 0 && even.bytes > 0);
});

const sizes = [[256, 200], [256, 225], [320, 200], [320, 225]];
const random = seed => { let s = seed; return n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; }; };

for (const [W, H] of sizes) {
  test(`random compiled sprites on ${W}x${H} match the reference (even/odd x, bank boundaries, noisy background)`, { skip }, () => {
    const rand = random(4242 + W + H);
    const assets = new Map();
    const sprites = [];
    const lines = ['#int16', `screen 0,${W},${H}`, 'cls 4'];
    for (let id = 1; id <= 3; id++) {
      const w = 3 + rand(30), h = 3 + rand(30);
      const pixels = Uint8Array.from({ length: w * h }, () => (rand(100) < 35 ? 0 : 1 + rand(15)));
      assets.set(`s${id}.gif`, writeGif(w, h, pixels, [[255, 0, 255]]));
      sprites.push({ id, w, h, pixels });
      lines.push(`sprload ${id},"s${id}.gif",0,0,${w},${h}`);
    }
    const ref = new Uint8Array(W * H);
    const program = [...lines];
    // Background noise (boxes), so a stray write, or a transparent pixel that overwrote it, shows.
    for (let i = 0; i < 12; i++) {
      const color = 1 + rand(15);
      const x1 = rand(W), y1 = rand(H), x2 = x1 + rand(80), y2 = y1 + rand(60);
      program.push(`palcolor ${color}`, `boxf ${x1},${y1},${x2},${y2}`);
      for (let y = y1; y <= Math.min(H - 1, y2); y++) for (let x = x1; x <= Math.min(W - 1, x2); x++) ref[y * W + x] = color;
    }
    let drawn = 0;
    for (let i = 0; i < 40; i++) {
      const s = sprites[rand(3)];
      const x = rand(W - s.w + 6) - 3, y = rand(H - s.h + 6) - 3;
      program.push(`sprput ${s.id},${x < 0 ? `0-${-x}` : x},${y < 0 ? `0-${-y}` : y}`);
      if (x >= 0 && y >= 0 && x + s.w <= W && y + s.h <= H) {
        drawn++;
        for (let r = 0; r < s.h; r++) for (let c = 0; c < s.w; c++) if (s.pixels[r * s.w + c] !== 0) ref[(y + r) * W + x + c] = s.pixels[r * s.w + c];
      }
    }
    const r = buildHsp(program.join('\n') + '\n', { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const g = runGraphics(emu, r.linked);
    let wrong = 0;
    for (let i = 0; i < ref.length; i++) if (g.screen.pixels[i] !== ref[i]) wrong++;
    assert.ok(drawn > 10, `only ${drawn} sprites fit`);
    assert.equal(wrong, 0, `${wrong} pixels differ`);
  });
}

test('real art: a ship cell from the collection is drawn pixel for pixel', { skip }, () => {
  const sheet = readGif(readFileSync(`${root}assets/arcade-v11/01_ships_and_effects/ships.gif`));
  const rect = { x: 48, y: 0, w: 48, h: 56 };
  const src = '#int16\nscreen 0,320,225\ncls 4\nsprload 1,"assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56\nsprput 1,100,50\nsprput 1,201,160\n';
  const r = buildHsp(src, { exit: 'return', baseDir: root });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  for (const [px, py] of [[100, 50], [201, 160]]) {
    for (let y = 0; y < rect.h; y++) {
      for (let x = 0; x < rect.w; x++) {
        const v = sheet.pixels[(rect.y + y) * sheet.width + rect.x + x];
        assert.equal(g.screen.pixels[(py + y) * 320 + px + x], v === 0 ? 0 : v, `at ${x},${y}`);
      }
    }
  }
});

test('even-only sprites round x down to an even column and are smaller', { skip }, () => {
  const pixels = Uint8Array.from({ length: 8 * 8 }, (_, i) => 1 + (i % 15));
  const assets = new Map([['a.gif', writeGif(8, 8, pixels, [[255, 0, 255]])]]);
  const both = buildHsp('#int16\nscreen 0,320,200\nsprload 1,"a.gif",0,0,8,8\nsprput 1,11,5\n', { exit: 'return', readAsset: n => assets.get(n) });
  const even = buildHsp('#int16\nscreen 0,320,200\nsprload 1,"a.gif",0,0,8,8,1\nsprput 1,11,5\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.ok(both.ok && even.ok);
  assert.ok(even.imageBytes < both.imageBytes);
  const a = runGraphics(emu, both.linked), b = runGraphics(emu, even.linked);
  assert.equal(a.screen.pixels[5 * 320 + 11], pixels[0]);
  assert.equal(b.screen.pixels[5 * 320 + 10], pixels[0], 'x = 11 drew at column 10');
  assert.equal(b.screen.pixels[5 * 320 + 11], pixels[1]);
});

test('sprite diagnostics', () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(1), [[255, 0, 255]])]]);
  const rejects = (source, pattern) => {
    const r = buildHsp(source, { exit: 'return', readAsset: n => { if (!assets.has(n)) throw new Error('no such file'); return assets.get(n); } });
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  const head = 'screen 0,320,200\n';
  rejects(head + 'sprput 1,0,0\n', /has not been defined/);
  rejects(head + 'sprload 1,"a.gif",0,0,8,8\nsprload 1,"a.gif",0,0,8,8\n', /already defined/);
  rejects(head + 'sprload 1,"missing.gif",0,0,8,8\n', /Cannot read 'missing.gif'/);
  rejects(head + 'sprload 1,"a.gif",4,0,8,8\n', /outside the 8x8 image/);
  rejects(head + 'sprload 1,"a.gif",0,0,8\n', /takes id/);
  rejects(head + 'n=1\nsprload n,"a.gif",0,0,8,8\n', /constant numbers/);
  rejects(head + 'sprload 1,a,0,0,8,8\n', /string in quotes/);
  rejects('sprload 1,"a.gif",0,0,8,8\n', /needs a 'screen' command first|screen/);
  rejects(head + 'sprload 1,"a.gif",0,0,8,8\nn=2\nsprput n,0,0\n', /constant sprite number/);
});

test('sprite code that overflows one bank page spills into the next, and the picture is unchanged', { skip }, () => {
  const lesson = fileURLToPath(new URL('../tutorials/08-sprites/', import.meta.url));
  let source = 'screen 0,256,200\ncls 4\n';
  for (let i = 1; i <= 8; i++) source += `sprload ${i},"../../assets/arcade-v11/01_ships_and_effects/ships.gif",${(i - 1) * 24},0,32,32\n`;
  for (let i = 1; i <= 8; i++) source += `sprput ${i},${10 + i * 30},${20 + (i % 3) * 40}\n`;
  source += 'stop\n';
  const banked = buildHsp(source, { exit: 'return', baseDir: lesson });
  const resident = buildHsp(source, { exit: 'return', baseDir: lesson, bank: false });
  assert.ok(banked.ok && resident.ok);
  assert.deepEqual(banked.linked.banks.map(b => b.page), [0x37, 0x3c], 'two pages: the first is filled, the rest spills');
  assert.ok(banked.linked.banks.every(b => b.bytes.length <= 0x1e00), 'each page stays below $FE00');
  assert.equal(resident.linked.banks.length, 0);
  const run = r => runGraphics(emu, r.linked, { maxCycles: 3_000_000_000 });
  const a = run(banked).screen.pixels, b = run(resident).screen.pixels;
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.ok(a.some(v => v !== 0), 'something was drawn');
});

test('a sprite or object placed far off screen draws nothing (x + width used to wrap and write elsewhere)', { skip }, () => {
  const assets = new Map([['s.gif', writeGif(8, 8, new Uint8Array(64).fill(5), [[255, 0, 255]])]]);
  const head = 'screen 0,256,200,248\ncls 4\nsprload 1,"s.gif",0,0,8,8\nobjdef 0,1,4\n';
  const inked = body => {
    const r = buildHsp(head + body, { exit: 'return', readAsset: n => assets.get(n) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    return runGraphics(emu, r.linked).screen.pixels.reduce((n, p) => n + (p !== 0), 0);
  };
  for (const body of ['sprput 1,32767,32767\n', 'sprput 1,32760,0\n', 'sprput 1,0,32760\n', 'sprput 1,249,0\n', 'x=65544\nsprput 1,x,8\n', 'x=65544\ny=8\nobjput 0,0,x,y\n']) assert.equal(inked(body), 0, body);
  assert.equal(inked('sprput 1,248,192\n'), 64, 'the last place it fits still draws');
});
test('mmplay and mmstop with no tune loaded build: stat 2, and nothing to stop', { skip }, () => {
  const r = buildHsp('screen 0,256,200,24,2\nmmstop\nmmplay 5\nif stat=2 : boxf 0,0,3,3\nredraw\n', { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  assert.notEqual(runGraphics(emu, r.linked).screen.pixels[0], 6);
});
