import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CompileError } from './hsp-lexer.js';
import { parse } from './hsp-parser.js';
import { lower } from './hsp-lower.js';
import { compileNativeImage, terrainBankPage } from './hsp-native.js';

// '#int16' on a line of its own selects 16-bit ints (a CoCo extension; see
// HANDOFF.md). The line is blanked so later line numbers stay right.
const int16Line = /^[ \t]*#int16[ \t]*(?:;.*)?$/m;

export function buildHsp(source, options = {}) {
  try {
    let intBits = options.intBits ?? 32;
    if (int16Line.test(source)) {
      intBits = 16;
      source = source.replace(int16Line, '');
    }
    const { module, helpers, objects, screenBytes } = lower(parse(source, { readFile: path => readFileSync(resolve(options.baseDir ?? '.', path), 'utf8') }), { intBits, exit: options.exit, terrainPage: options.bank === false ? null : terrainBankPage, readAsset: options.readAsset ?? (path => readFileSync(resolve(options.baseDir ?? '.', path))) });
    return compileNativeImage(module, helpers, { ...options, objects, screenBytes });
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return {
      ok: false,
      diagnostics: [{ message: error.message, line: error.line, column: error.column, offset: error.offset }],
    };
  }
}
