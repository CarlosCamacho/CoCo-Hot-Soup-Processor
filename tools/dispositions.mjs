#!/usr/bin/env node
// Builds docs/dispositions.json and docs/DISPOSITIONS.md: every standard HSP command, function, system variable and
// preprocessor directive, with what this compiler does with it. The names and their groups come from the OpenHSP help
// index (only the names are read); the status of each is found by compiling a one-line probe, so the table cannot
// disagree with the compiler (tests/dispositions.test.js repeats the probes).
// Usage: node tools/dispositions.mjs [path-to-OpenHSP/hsphelp_en]   (needs COCO_STUDIO_CORE like the tests)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { predefinedConstants, ginfoNames, refusedSystemVariables } from '../studio/compiler/hsp-defs.js';
import { notApplicable } from '../studio/compiler/hsp-dispositions.js';

const predefined = new Set(predefinedConstants.map(entry => entry[0].toLowerCase()));
// ginfo_* names that ginfo(n) answers on a CoCo (see docs/COMMANDS.md); mesx and mesy need a screen.
const ginfoSupported = new Set(Object.keys(ginfoNames).map(name => `ginfo_${name}`));
// Functions and values the compiler builds from HSP source or a rewrite; a one-line probe cannot show them.
const libraryNames = new Set(['strtrim', 'getpath', 'setease', 'getease', 'geteasef', 'vartype', 'varsize', 'hspver', 'notefind', 'notemax', 'notesize', 'noteinfo', 'dirinfo', 'varuse', 'emes', 'textmode', 'text']);
export const sources = ['i_prog', 'i_prep', 'i_stdio', 'i_file', 'i_graph', 'i_object', 'i_mem', 'i_mmedia', 'i_string', 'i_stdfunc', 'i_hsp3util', 'sysval', 'hspdef', 'hspmath'];

// System variables and constants that are not probe-able (an unknown name is just a new variable that reads 0).
const systemVariables = {
  supported: ['cnt', 'stat', 'strsize', 'looplev', 'sublev', 'thismod', 'rad2deg', 'deg2rad', 'err', 'wparam', 'lparam', 'iparam'],
  mapped: ['refstr', 'refdval', 'hspstat', 'dir_cur', 'dir_exe', 'dir_win', 'dir_sys', 'dir_cmdline', 'dir_desktop', 'dir_mydoc', 'dir_tv'],
  notApplicable: ['hwnd', 'hdc', 'hinstance', 'mousex', 'mousey', 'mousew', 'ginfo_accelx', 'ginfo_accely', 'ginfo_accelz', 'ginfo_gyrox', 'ginfo_gyroy', 'ginfo_gyroz', 'objinfo_mode', 'objinfo_bmscr', 'objinfo_hwnd'],
};

// Keywords and operators that are not statements a one-line probe can show, and directives that are accepted and ignored.
const keywords = ['while', 'wend', 'until', 'do', 'for', 'next', 'switch', 'swend', 'default', 'case', 'swbreak', '_continue', '_break', 'and', 'or', 'xor', 'not', 'loop', 'repeat', 'break', 'continue', 'foreach'];
const ignoredDirectives = ['#packdir', '#epackdir', '#ahtmes', '#pack', '#epack', '#packopt', '#cmpopt', '#runtime', '#bootopt', '#regcmd', '#cmd', '#usecom', '#aht', '#version', '#pragma'];
const mapped = { gettime: 'always 0: a CoCo has no clock', getdatestr: 'always "0000/00/00": no clock', gettimestr: 'always "00:00:00": no clock', logmes: 'debug output; does nothing on a CoCo', logmesv: 'debug output; does nothing', logmesva: 'debug output; does nothing', assert: 'a debug-only check; does nothing', onexit: 'accepted; window events never happen on a CoCo, so it never fires', onkey: 'accepted; never fires', onclick: 'accepted; never fires', oncmd: 'accepted; never fires',
  mmvol: 'accepted, nothing happens: the music is MIDI, whose volume HSP cannot set either', mmpan: 'accepted, nothing happens: a CoCo is mono', mmstat: 'modes 0-3 only; "is it playing" (16) is refused',
  print: 'same as mes', rad2deg: '16.16 fixed point', deg2rad: '16.16 fixed point', sin: '16.16 fixed point', cos: '16.16 fixed point', tan: '16.16 fixed point', atan: '16.16 fixed point', sqrt: '16.16 fixed point' };
const mathModule = /^(pow|log10|log2|asin|acos|sinh|cosh|tanh|asinh|acosh|atanh|isfinite|isnan|round|sgn|intf|floor|ceil|fmod|distance2|M_[A-Z0-9_]+|DBL_[A-Z0-9_]+|INT_[A-Z0-9_]+)$/;

export const overridden = name => keywords.includes(name) || ignoredDirectives.includes(name) || name in mapped || mathModule.test(name) || libraryNames.has(name) || ginfoSupported.has(name) || predefined.has(name.toLowerCase()) || name === 'msgothic' || name === 'msmincho';

export function probe(name, group) {
  const isDirective = name.startsWith('#');
  const isFunction = /function/i.test(group ?? '') && !/command/i.test(group);
  if (isDirective) return classify(buildHsp(`${name}\n`), name);
  if (isFunction) return classify(buildHsp(`x = ${name}(1)\n`), name, true);
  return classify(buildHsp(`${name}\n`), name);
}

function classify(result, name, fn = false) {
  const message = result.ok ? '' : result.diagnostics[0].message;
  if (/is not applicable on a CoCo/.test(message)) return { status: 'not applicable', note: message.replace(/^.*CoCo: /, '').replace(/\.$/, '') };
  if (/not supported|Unknown preprocessor/.test(message) && !message.includes('takes')) {
    if (/DLL|COM is not/.test(message)) return { status: 'not applicable', note: message.replace(/^\s*/, '').replace(/\.$/, '') };
    return { status: 'not yet', note: '' };
  }
  return { status: 'supported', note: '' };
}

export function build(helpDir) {
  const rows = [];
  for (const file of sources) {
    const lines = readFileSync(`${helpDir}/${file}.hs`, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() !== '%index') continue;
      const name = lines[i + 1].trim();
      let group = null;
      for (let j = i + 2; j < lines.length && !lines[j].startsWith('%index'); j++) if (lines[j].trim() === '%group') { group = lines[j + 1].trim(); break; }
      if (!/^[#A-Za-z_][A-Za-z0-9_]*$/.test(name) || /^p\d/.test(name)) continue;
      rows.push({ name, group, file });
    }
  }
  const seen = new Set();
  const out = [];
  for (const { name, group, file } of rows) {
    if (seen.has(name)) continue;
    seen.add(name);
    let kind = name.startsWith('#') ? 'directive' : /function/i.test(group ?? '') && !/command/i.test(group) ? 'function' : /System Variable|Constant|Limits|macro/i.test(group ?? '') || ['hspdef', 'sysval'].includes(file) ? 'variable' : 'command';
    let r;
    if (keywords.includes(name)) r = { status: 'supported', note: '' };
    else if (ignoredDirectives.includes(name)) r = { status: 'mapped', note: 'accepted and ignored' };
    else if (mathModule.test(name) && /^DBL_/.test(name)) r = { status: 'not applicable', note: 'limits of a 64-bit double; a CoCo real is 16.16' };
    else if (mathModule.test(name)) r = { status: 'supported', note: 'after #include "hspmath.as"' };
    else if (libraryNames.has(name)) r = { status: 'supported', note: '' };
    else if (ginfoSupported.has(name)) r = { status: 'supported', note: 'ginfo(n) on a CoCo' };
    else if (name === 'msgothic' || name === 'msmincho') r = { status: 'not applicable', note: 'Windows font names; the CoCo has one font' };
    else if (kind === 'variable') {
      if (predefined.has(name.toLowerCase())) r = { status: 'supported', note: 'a constant HSP defines' };
      else if (systemVariables.supported.includes(name)) r = { status: 'supported', note: '' };
      else if (systemVariables.mapped.includes(name)) r = { status: 'mapped', note: name.startsWith('dir_') ? 'an empty string: RS-DOS has no folders' : name === 'hspstat' ? '0: no debug, console or OS flags apply' : 'empty (a string) or 0.0 (refdval); nothing sets it here' };
      else if (systemVariables.notApplicable.includes(name)) r = { status: 'not applicable', note: refusedSystemVariables.get(name) };
      else r = { status: 'not yet', note: '' };
    } else {
      r = probe(name, group);
      if (kind === 'command' && notApplicable.has(name)) r = { status: 'not applicable', note: notApplicable.get(name) };
    }
    if (mapped[name] && r.status === 'supported') r = { status: 'mapped', note: mapped[name] };
    out.push({ name, kind, group: group ?? '', ...r });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? '/home/user/oh/OpenHSP/hsphelp_en';
  if (!existsSync(dir)) { console.error(`No OpenHSP help folder at ${dir}`); process.exit(1); }
  const rows = build(dir);
  const counts = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  console.log(counts);
  writeFileSync(new URL('../docs/dispositions.json', import.meta.url), JSON.stringify(rows.map(({ name, kind, status, note }) => ({ name, kind, status, note })), null, 1) + '\n');
  const order = ['supported', 'mapped', 'not yet', 'not applicable'];
  const meaning = {
    supported: 'Built, with the behavior HSP has (limits are in COMMANDS.md).',
    mapped: 'Accepted, with a CoCo-specific meaning or no effect (the note says which).',
    'not yet': 'Could work on a CoCo but is not built. The build stops with "not supported yet".',
    'not applicable': 'Belongs to the PC (windows, DLLs, COM, the OS). The build stops and says why.',
  };
  const lines = ['# Command dispositions', '',
    'Every standard HSP 3.7 command, function, system variable, constant and preprocessor directive, and what this compiler does with it. **Generated by `node tools/dispositions.mjs`; do not edit.** `tests/dispositions.test.js` compiles a one-line probe for each row, so this table cannot disagree with the compiler. The names come from the OpenHSP help index; module and plugin names (hgimg, obaq and similar) are not listed.', '',
    `${rows.length} names: ${order.map(s => `${counts[s] ?? 0} ${s}`).join(', ')}.`, ''];
  for (const status of order) {
    lines.push(`## ${status[0].toUpperCase()}${status.slice(1)} (${counts[status] ?? 0})`, '', meaning[status], '');
    const group = {};
    for (const r of rows.filter(r => r.status === status)) (group[r.kind] ??= []).push(r);
    for (const kind of ['command', 'function', 'variable', 'directive']) {
      if (!group[kind]) continue;
      lines.push(`**${{ command: 'Commands', function: 'Functions', variable: 'System variables and constants', directive: 'Preprocessor directives' }[kind]}:** ` + group[kind].map(r => `\`${r.name}\`${r.note ? ` (${r.note})` : ''}`).join(', '), '');
    }
  }
  writeFileSync(new URL('../docs/DISPOSITIONS.md', import.meta.url), lines.join('\n'));
}
