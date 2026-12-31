// Native image assembly for HSP programs. Core owns code generation, the
// runtime helpers, the linker and the exporters; this file only chooses the
// target and the memory budget.
import { CompileError } from './hsp-lexer.js';
import {
  Assembler, DiagnosticEngine, Cpu, GlobalValue, HostOS, IRType, Machine, SectionKind, Target,
  buildRuntimeObject, compileIRToObject, link, toDECB, toDSK,
} from '../../shared/core/sdk.js';
// Not in sdk.js yet (worth asking Core to export it): the DECB writer that also loads banked pages.
import { toDECBBanked } from '../../shared/core/src/driver/formats.js';
import { splashProgram } from './hsp-splash.js';

// The image loads at $3000. Disk BASIC's program text starts at $2601 (PCLEAR 4, the default), so with no BASIC
// program in memory CLEAR 200,&H2FFF leaves BASIC about 2.5K below $3000 for its strings and stack. CoCo BASIC
// Studio stops at $4000; HSP strings are fixed buffers and need more room, so this stops at $7F00 (the drawing window
// starts at $8000). Run with CLEAR 200,&H2FFF so BASIC leaves the image alone. (It was $3600 until the shooter grew.)
// Not yet qualified on hardware; graphics pages will have to move this again.
export const imageOrigin = 0x3000;
export const imageLimit = 0x7f00;
// The test machine starts the stack at the top of this region and it grows down, so the program's data must leave room
// for it (gosub, graphics calls and the Core runtime all push). A real CoCo keeps BASIC's own stack below the image.
export const stackReserve = 256;
// A program that starts at hsp_boot keeps its stack in low RAM right above its variables: 128 bytes. The shooter, the
// biggest user (menu music FIRQs, object groups, sound), was measured at 36 bytes at most over 1,300 frames in Core's
// model; the image starts right above the stack (on a 16-byte boundary), not on the next page.
export const bootStack = 128;
export const imageBudget = imageLimit - stackReserve - imageOrigin;

export function createConsole(module, ir) {
  const helpers = new Map();
  const encoder = new TextEncoder();
  let textNumber = 0;
  const constants = new Map();
  const call = (helper, value) => {
    if (!helpers.has(helper)) helpers.set(helper, module.addGlobal(new GlobalValue(helper, { isFunction: true })));
    ir.call(IRType.VOID, helpers.get(helper), [value]);
  };
  return {
    helpers,
    integer: value => call('__rsdos_printi32', value),
    // The CoCo ends a line with CR alone; HSP's "\n" arrives here as CR LF.
    text(value) {
      value = value.replaceAll('\n', '');
      if (value) call('__rsdos_printz', this.constant(value));
    },
    // A NUL-terminated read-only copy of the text, shared between uses.
    constant(value) {
      value = value.replaceAll('\n', '');
      if (!constants.has(value)) {
        const bytes = encoder.encode(value + '\0');
        constants.set(value, module.addGlobal(new GlobalValue(`hsp_text_${textNumber++}`, {
          size: bytes.length, initBytes: bytes, isConst: true, linkage: 'internal',
        })));
      }
      return constants.get(value);
    },
    string: pointer => call('__rsdos_printz', pointer),
  };
}

// Sprite code is the biggest thing in the image, so it can live in a Core bank: physical page $37 mapped at $E000
// (the 8K block just above the screen's seven at 256 wide; it holds code up to $FDFF). A call reaches it through a
// 12-byte resident veneer that maps the page and puts the old one back. A screen that needs all eight blocks (320
// wide with a scroll buffer) leaves nothing free, so then the sprites stay resident. `bank: false` forces that.
export const spriteBankPage = 0x37;
// More sprite code than one page holds spills into the next pages: $3C-$3E are the blocks BASIC maps at $8000-$DFFF.
// A CoCo 3 runs BASIC from a RAM copy of its ROM in those blocks, so LOADM must NOT write them (owner's VCC run: it
// overwrote Extended BASIC and crashed). LOADM stages each spilled page in a screen block ($30..), which is unused while
// BASIC shows its 32-column text screen; hsp_boot, the program's EXEC address, copies them into place before the program
// starts (BASIC is not needed after that) and clears RSTFLG ($71), so leaving or resetting makes a cold start, which
// copies the ROM back. Model-checked only.
export const spriteBankPages = [0x37, 0x3c, 0x3d, 0x3e];
export const spillStagePages = { 0x3c: 0x30, 0x3d: 0x31, 0x3e: 0x32, 0x3f: 0x37 };
// $3F holds BASIC's RAM copy of the top of its ROM ($E000-$FDFF; $FE00 up is the vector page and I/O, left alone). A
// program that takes the machine never runs that code, and every banked routine already puts $3F back at $E000 when it
// is done, so code or data placed there is in effect resident. With the 160x200 map screen (all eight screen blocks)
// it is the fifth page, staged in block $37 (free while LOADM runs: the image stops at $36).
// The terrain pattern and tiles of a double-buffered screen live in this page (see hsp-gime.js addGraphics).
export const terrainBankPage = 0x3e;
export const spriteBankWindow = 0xe000;
// LOADM copies each bank through this window of the CPU's map. Core's default ($2000) holds BASIC's stack and string
// space under CLEAR 200,&H2FFF, so remapping it mid-load pulls the stack out from under LOADM and it crashes. $4000-$5FFF
// is above BASIC's memory top and is only filled by our own image, which loads last.
export const bankLoadWindow = 0x4000;
const bankRoom = 0xfe00 - spriteBankWindow;

export function compileNativeImage(module, helpers, { optLevel = 2, objects: assembly = [], screenBytes = 0, bank = true, ignoreBudget = false, diskName = 'PROGRAM', splash = false } = {}) {
  // A screen of all eight blocks (the 160x200 map, or 320 wide with a scroll buffer) leaves $37 to the screen: banks use $3C-$3E.
  const pages = screenBytes <= 7 * 0x2000 ? spriteBankPages : [...spriteBankPages.filter(page => page !== 0x37), 0x3f];
  const banked = bank;
  const target = new Target({ machine: Machine.COCO3, cpu: Cpu.M6809, os: HostOS.RSDOS, ramKB: 128 });
  // The program's biggest variable or array, for the messages that say it does not fit in memory.
  const biggest = () => {
    const pick = module.globals.filter(g => /^hsp_(arr|sarr|var)_\d+_/.test(g.symbolName)).sort((a, b) => b.size - a.size)[0];
    const m = pick && /^hsp_(arr|sarr|var)_\d+_(.*)$/.exec(pick.symbolName);
    return m ? { size: pick.size, text: `${{ arr: 'Array', sarr: 'String array', var: 'Variable' }[m[1]]} '${m[2].replaceAll('_at_', '@')}' is the biggest, at ${pick.size} bytes.` } : null;
  };
  const program = compileIRToObject(module, target, { optLevel, verifyEachPass: true });
  if (!program.assembled?.ok || program.diags.hasErrors) {
    throw new CompileError('Core rejected the program: ' + program.diags.format());
  }
  const objects = [program.object];
  const used = pages.map(() => 0);
  const textSize = object => object.sections.get(SectionKind.TEXT)?.bytes.length ?? 0;
  // Hand-written assembly (the stack-blasting screen fill) assembles with Core's assembler and links like the rest.
  // Data for low RAM ($0600-$2FFF): staged in screen blocks $33.. by LOADM, copied into place by hsp_boot.
  const low = assembly.find(unit => unit.low)?.low ?? null;
  assembly = assembly.filter(unit => !unit.low);
  const units = assembly.map(unit => {
    const diags = new DiagnosticEngine({ errorLimit: 50 });
    const assembled = new Assembler(diags, target, { relocatable: true }).assemble(unit.text, unit.name);
    if (!assembled.ok || !assembled.object) throw new CompileError(`Assembly ${unit.name} failed: ` + diags.format());
    assembled.object.name = unit.name;
    return { unit, object: assembled.object };
  });
  // Resident code: with page $3F free for the program (an 8-block screen), code that never runs while another page is
  // mapped at $E000 (the sound, the screen fill, music and pictures) lives there. $3F is what $E000 shows whenever no
  // banked routine is running, so it is called directly: its labels are marked as data, which makes no call veneers.
  // The biggest go first; what does not fit stays in the image. (Sizes are measured from the assembled code.)
  if (pages.includes(0x3f) && banked) {
    let room = bankRoom;
    const resident = units.filter(({ unit }) => unit.resident && unit.bank == null).sort((a, b) => textSize(b.object) - textSize(a.object));
    for (const { unit } of resident) {
      const size = textSize(units.find(u => u.unit === unit).object);
      if (size > room) continue;
      room -= size;
      unit.bank = 0x3f;
      unit.dataLabels = [...unit.text.matchAll(/^\s+EXPORT\s+(\S+)/gm)].map(m => m[1]);
    }
  }
  // Data with a page of its own (the terrain) goes there first; its code reads it with that page mapped, so it never
  // moves back into the image. Labels on it are data, not functions, so no call veneers are made for them.
  for (const { unit, object } of units) {
    if (unit.bank === null || unit.bank === undefined) continue;
    if (!banked) throw new CompileError(`${unit.name} must be in page $${unit.bank.toString(16)}, but this build cannot bank.`);
    object.bank = unit.bank;
    object.dataLabels = new Set(unit.dataLabels ?? []);
    object.pinned = true;
    const slot = pages.indexOf(unit.bank);
    if (slot >= 0) used[slot] += textSize(object);
  }
  const spriteObjects = [];
  for (const { unit, object } of units) {
    if (/^hsp_spr_\d+\.asm$/.test(unit.name)) {
      // Its entry points are functions, so the linker also gives each one's own address as __direct_<name>: object
      // groups map the page themselves (one store) and call that, instead of a veneer (about 110 cycles a call).
      object.functions = new Set([...unit.text.matchAll(/^\s+EXPORT\s+(\S+)/gm)].map(m => m[1]));
      spriteObjects.push({ unit, object });
    }
    if (banked && /^hsp_spr_\d+\.asm$/.test(unit.name)) {
      // First fit: each sprite goes to the first page with room for it.
      const size = textSize(object);
      const slot = pages.findIndex((_, i) => used[i] + size <= bankRoom);
      if (slot >= 0) { used[slot] += size; object.bank = pages[slot]; }
    }
    objects.push(object);
  }
  const spilled = [...new Set(objects.map(o => o.bank).filter(p => p in spillStagePages))].sort();
  const boot = spilled.length || low ? bootObject(target, spilled, low) : null;
  if (boot) objects.push(boot);
  // hsp_spr_<id>_pg: the page each sprite's code is in ($3F, BASIC's own page there, when it is in the image).
  const pageTable = () => pageTableObject(target, spriteObjects.map(({ unit, object }) => [unit.name.replace(/\.asm$/, ''), object.bank ?? 0x3f]));
  let pageObject = pageTable();
  objects.push(pageObject);
  const wanted = [...helpers.keys()].filter(name => program.object.symbols.has(name));
  const runtime = buildRuntimeObject(target, [...wanted, ...program.object.helpers]);
  if (runtime) {
    if (!runtime.assembled.ok) throw new CompileError('Core runtime failed: ' + runtime.diags.format());
    objects.push(runtime.object);
  }
  // When the program starts at hsp_boot (it takes the machine there), its variables (.data and .bss) live in low RAM
  // (above any low-RAM data): the boot copies their first values there and clears the rest, so the image keeps only code
  // (and those first values, dead once copied). Low RAM starts at $0600, or at $0100 when a page of BASIC's ROM copy
  // ($3C-$3F) is overwritten: BASIC is gone then (BREAK and reset cold-start it), so its own page $01-$05 (vectors,
  // keyboard and cassette variables, the text screen) is free too. $00xx stays clear.
  const basicGone = () => objects.some(o => o.bank in spillStagePages);
  const lowFree = () => (low ? low.address + low.bytes.length : basicGone() ? lowBasicGone : 0x0600);
  const linkOpts = (withBoot, origin = imageOrigin) => ({ origin, bankWindow: spriteBankWindow, ...(withBoot ? { highData: (lowFree() + 0xFF) & ~0xFF } : {}) });
  let linked = link(objects, linkOpts(!!boot));
  // Each page holds 7,680 bytes. Sprites that still do not fit go back into the image.
  if (linked.errors.some(e => /^bank \$[0-9a-f]+ needs/.test(e))) {
    for (const object of objects) if (spriteBankPages.includes(object.bank) && !object.pinned) object.bank = null;
    if (boot) objects.splice(objects.indexOf(boot), 1);
    objects.splice(objects.indexOf(pageObject), 1, pageObject = pageTable());
    linked = link(objects, linkOpts(objects.includes(boot)));
  }
  // With the variables in low RAM the image need not wait for $3000: it starts on the first page boundary at least 256
  // bytes (the stack, which hsp_boot puts right above the variables) past their end, and above the starter, which is
  // still running while it copies the image into place.
  if (!linked.errors.length && objects.includes(boot)) {
    const origin = Math.min(imageOrigin, Math.max(starterAt + 0x100, (linked.layout.highEnd + bootStack + 0xF) & ~0xF));
    if (origin !== imageOrigin) linked = link(objects, linkOpts(true, origin));
  }
  const highData = linked.layout.highData ?? null;
  if (linked.errors.some(e => /direct page/.test(e))) {
    throw new CompileError(`The program's variables do not fit in memory. ${biggest()?.text ?? ''} Use smaller arrays, or dim16 or #int16 (half the bytes per element).`.replace('  ', ' '));
  }
  if (linked.errors.length) throw new CompileError('Link failed: ' + linked.errors.join('; '));
  // With the variables in low RAM, the image ends with the direct page; their first values load after it and may run into
  // the stack's room, since hsp_boot copies them before anything but its own return address is pushed (at the very top).
  // The stack then lives in low RAM too, in the 128 bytes under the image (bootStack), so the image (and those first values) may run
  // right up to the drawing window at $8000.
  const imageEnd = highData !== null ? linked.layout.dpBase + 256 : linked.layout.bssEnd;
  if (!ignoreBudget && highData !== null && linked.layout.dataLoad + linked.layout.dataEnd - linked.layout.dataStart > 0x8000) {
    throw new CompileError(`The variables' first values need $${(linked.layout.dataLoad + linked.layout.dataEnd - linked.layout.dataStart).toString(16)} but must end by $8000.`);
  }
  if (highData !== null && linked.layout.highEnd > linked.origin - bootStack) {
    throw new CompileError(`Low RAM holds $${(low?.address ?? 0x600).toString(16)}-$${(imageOrigin - stackReserve - 1).toString(16)} (the stack is above it); the map tiles and variables need up to $${(linked.layout.highEnd - 1).toString(16)}.`);
  }
  if (!ignoreBudget && imageEnd > (highData !== null ? 0x8000 : imageLimit - stackReserve)) {
    const big = biggest();
    const hint = big && big.size >= 512 ? ` ${big.text}` : '';
    throw new CompileError((highData !== null ? `Native image needs $${imageEnd.toString(16)} but must end by $8000 (the drawing window).`
      : `Native image needs $${imageEnd.toString(16)} but the budget ends at $${(imageLimit - stackReserve).toString(16)} (the last ${stackReserve} bytes below $${imageLimit.toString(16)} are the stack).`) + hint);
  }
  // The program starts at hsp_boot when pages were staged; it jumps on to the normal entry.
  linked.exec = linked.symbols.get('hsp_boot') ?? linked.entry;
  const staged = linked.banks.map(b => ({ ...b, page: spillStagePages[b.page] ?? b.page }));
  let next = lowStagePage;
  if (low) for (let k = 0; k * 0x2000 < low.bytes.length; k++) staged.push({ page: next++, bytes: Array.from(low.bytes.slice(k * 0x2000, (k + 1) * 0x2000)) });
  let bin;
  if (boot && objects.includes(boot)) {
    // A plain LOADM"NAME":EXEC, no CLEAR first: LOADM must not write where BASIC keeps its stack and strings (the top of
    // its 32K, which the image reaches), so the image is staged in screen blocks too and only a small starter loads
    // where BASIC is not looking ($0E00, its graphics pages). EXEC runs the starter: it copies the image into place and
    // jumps to hsp_boot, which does the rest.
    const image = Array.from(linked.bytes);
    const pages = [];
    for (let k = 0; k * 0x2000 < image.length; k++) { pages.push(next); staged.push({ page: next++, bytes: image.slice(k * 0x2000, (k + 1) * 0x2000) }); }
    if (next - 1 > 0x37) throw new CompileError(`The program needs screen blocks $30-$${(next - 1).toString(16)} to load; there are 8 ($30-$37).`);
    if (spilled.includes(0x3f) && next - 1 >= 0x37) throw new CompileError('The program image needs screen block $37 to load, but page $3F is staged there.');
    let stub = starter(pages, image, linked.origin, linked.exec);
    if (splash && screenBytes > 0) {
      // The start-up screen (hsp-splash.js): the starter calls it first, from the same record. Its picture is shown from block
      // $3A-$3B, BASIC's own RAM at $4000-$7FFF, which is free until the starter copies the image over it.
      const withCall = starter(pages, image, linked.origin, linked.exec, starterAt + stub.length + 3);
      stub = [...withCall, ...splashProgram(starterAt + withCall.length, 0x3a).bytes];
      linked.splash = true;
    }
    linked.exec = starterAt;
    linked.starter = stub;
    bin = toDECBBanked(stub, starterAt, starterAt, staged, { loadWindow: bankLoadWindow });
  } else {
    // A graphics program that does not stage its image: a small stub at $0E00 runs the start-up screen on a stack of its own
    // (BASIC's is put back first) and then starts the program. The screen is shown from two free blocks of $30-$36.
    const free = [0x30, 0x31, 0x32, 0x33, 0x34, 0x35].find(b => !staged.some(s => s.page === b || s.page === b + 1));
    const stubLength = 22;
    if (splash && screenBytes > 0 && free !== undefined) {
      const program = splashProgram(starterAt + stubLength, free);
      const end = starterAt + stubLength + program.bytes.length;
      if (end <= linked.origin) {
        const w = v => [(v >> 8) & 0xff, v & 0xff];
        const saveS = starterAt + stubLength - 2;
        const stub = [0x1a, 0x50, 0x10, 0xff, ...w(saveS), 0x10, 0xce, ...w(starterAt), 0xbd, ...w(starterAt + stubLength), 0x10, 0xfe, ...w(saveS), 0x7e, ...w(linked.exec ?? linked.entry), 0, 0];
        const bytes = [...stub, ...program.bytes, ...new Array(linked.origin - end).fill(0), ...linked.bytes];
        bin = toDECBBanked(bytes, starterAt, starterAt, staged, { loadWindow: bankLoadWindow, gap: [end, linked.origin] });
        linked.exec = starterAt;
        linked.splash = true;
      }
    }
    if (!bin) bin = staged.length ? toDECBBanked(linked.bytes, linked.origin, linked.exec, staged, { loadWindow: bankLoadWindow }) : toDECB(linked.bytes, linked.origin, linked.entry);
  }
  const dsk = toDSK(linked.bytes, linked.origin, linked.exec, { file: bin, name: diskName });
  linked.bin = bin;                      // the tests load this the way LOADM would, banked pages included
  return {
    ok: true, diagnostics: [], bin, dsk, linked,
    imageBytes: linked.bytes.length,
    runtimeBytes: runtime?.object.section(SectionKind.TEXT).bytes.length ?? 0,
  };
}

// hsp_boot: copy each staged page (a screen block LOADM could write) into its run page in BASIC's ROM-copy blocks,
// through the $8000 and $A000 windows with interrupts off, restore BASIC's map, clear RSTFLG and go to __start.
// Interrupts STAY off: Extended BASIC's IRQ handler (TIMER, PLAY) lives in $3C, which now holds sprite code, so BASIC's
// 60 Hz IRQ would run sprite code with a stray X (owner's VCCA run: sprites sprayed over $0000-$1A80, then a crash).
function pageTableObject(target, entries) {
  const lines = ['        SECTION .data'];
  for (const [name] of entries) lines.push(`        EXPORT  ${name}_pg`);
  for (const [name, page] of entries) lines.push(`${name}_pg`, `        FCB     $${page.toString(16).toUpperCase()}`);
  const diags = new DiagnosticEngine({ errorLimit: 50 });
  const assembled = new Assembler(diags, target, { relocatable: true }).assemble(lines.join('\n') + '\n', 'hsp_sprpg.asm');
  if (!assembled.ok || !assembled.object) throw new CompileError('Assembly hsp_sprpg.asm failed: ' + diags.format());
  assembled.object.name = 'hsp_sprpg.asm';
  return assembled.object;
}

const lowStagePage = 0x33;
// The starter: the one piece LOADM writes straight into BASIC's memory, in its graphics pages ($0E00-$25FF with the
// default PCLEAR 4), which a fresh Disk BASIC does not use. Hand-assembled (it is linked after everything else):
//   ORCC #$50 / LDX ,S / LDS #$0E00 / PSHS X        interrupts off; the caller's return address on a stack of our own
//   per staged block: LDA #page / STA $FFA4 / LDX #$8000 / LDU #dest / loop: LDD ,X++ / STD ,U++ / CMPX #end / BLO loop
//                   LDD #first / STD dest             the block's first two bytes again (see below)
//   LDA #$3C / STA $FFA4 / JMP hsp_boot              BASIC's page back at $8000, then the usual start
// The first two bytes of each image block are also carried here, in the record that loads last: on the owner's VCC the
// first block's arrived as $FF $FF after LOADM (snapshots; cause unknown), and the program's first instruction was lost.
export const starterAt = 0x0e00;
// Where low RAM starts once BASIC's ROM copy is overwritten (see compileNativeImage); the terrain's tiles use it too.
export const lowBasicGone = 0x0100;
function starter(pages, image, origin, boot, splashAt = null) {
  const w = v => [(v >> 8) & 0xff, v & 0xff];
  const out = [0x1a, 0x50, 0xae, 0xe4, 0x10, 0xce, ...w(starterAt), 0x34, 0x10];
  if (splashAt !== null) out.push(0xbd, ...w(splashAt));                // JSR the start-up screen (a placeholder of the same size when measuring)
  pages.forEach((page, k) => {
    const n = Math.min(0x2000, image.length - k * 0x2000), even = n + (n & 1);
    out.push(0x86, page, 0xb7, 0xff, 0xa4, 0x8e, 0x80, 0x00, 0xce, ...w(origin + k * 0x2000), 0xec, 0x81, 0xed, 0xc1, 0x8c, ...w(0x8000 + even), 0x25, 0xf7);
    out.push(0xcc, image[k * 0x2000], image[k * 0x2000 + 1] ?? 0, 0xfd, ...w(origin + k * 0x2000));
  });
  out.push(0x86, 0x3c, 0xb7, 0xff, 0xa4, 0x7e, ...w(boot));
  return out;
}

function bootObject(target, pages, low = null) {
  const h = v => '$' + v.toString(16).toUpperCase();
  const lines = ['        SECTION .text', '        EXPORT  hsp_boot', '        IMPORT  __start', 'hsp_boot',
    '        ORCC    #$50'];
  pages.forEach((page, i) => {
    lines.push(`        LDA     #${h(spillStagePages[page])}`, '        STA     >$FFA4', `        LDA     #${h(page)}`, '        STA     >$FFA5',
      '        LDX     #$8000', '        LDU     #$A000', `hsp_boot_${i}`, '        LDD     ,X++', '        STD     ,U++',
      '        CMPX    #$9E00', `        BNE     hsp_boot_${i}`);   // 7,680 bytes: never $3F's vector page
  });
  // The program's own stack first, in the 128 bytes just above the variables (bootStack) (under the image): BASIC's is about to be written.
  // The caller's return address goes on the new stack, so a program that ends returns where it would have.
  lines.push('        LDX     ,S', '        LDS     #__high_bss_end+128', '        PSHS    X', '        IMPORT  __data_load', '        IMPORT  __data_start', '        IMPORT  __data_end', '        IMPORT  __high_bss_start', '        IMPORT  __high_bss_end');
  if (low) {
    // Low-RAM data: its staging blocks at $8000 (and $A000), copied to its address.
    lines.push(`        LDD     #$${(lowStagePage << 8 | (lowStagePage + 1)).toString(16).toUpperCase()}`, '        STA     >$FFA4', '        STB     >$FFA5',
      '        LDX     #$8000', `        LDU     #$${low.address.toString(16).toUpperCase()}`, 'hsp_boot_low', '        LDD     ,X++', '        STD     ,U++',
      `        CMPX    #$${(0x8000 + low.bytes.length + (low.bytes.length & 1)).toString(16).toUpperCase()}`, '        BLO     hsp_boot_low');
  }
  // The variables (linked in low RAM): first values from the image, the rest cleared. Nothing is pushed until __start.
  lines.push('        LDX     #__data_load', '        LDU     #__data_start', 'hsp_boot_dl', '        CMPU    #__data_end', '        BHS     hsp_boot_dz', '        LDA     ,X+', '        STA     ,U+', '        BRA     hsp_boot_dl',
    'hsp_boot_dz', '        LDU     #__high_bss_start', 'hsp_boot_bz', '        CMPU    #__high_bss_end', '        BHS     hsp_boot_bd', '        CLR     ,U+', '        BRA     hsp_boot_bz', 'hsp_boot_bd');
  lines.push('        LDD     #$3C3D', '        STA     >$FFA4', '        STB     >$FFA5', '        CLR     >$0071',
    '        JMP     __start');
  const diags = new DiagnosticEngine({ errorLimit: 50 });
  const assembled = new Assembler(diags, target, { relocatable: true }).assemble(lines.join('\n') + '\n', 'hsp_boot.asm');
  if (!assembled.ok || !assembled.object) throw new CompileError('Assembly hsp_boot.asm failed: ' + diags.format());
  assembled.object.name = 'hsp_boot.asm';
  return assembled.object;
}
