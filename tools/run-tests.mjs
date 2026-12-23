// npm test: runs every test file, but refuses to call a run a pass when Core's emulator is missing.
// Most tests run compiled programs in Core's JS machine (COCO_STUDIO_CORE=<checkout>, default ../CoCo-Studio-Core); without it
// they skip themselves, which is how a run with 79% of its tests skipped used to exit 0. Set HSP_ALLOW_SKIP=1 to run the rest anyway.
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url).pathname;
const core = resolve(root, process.env.COCO_STUDIO_CORE || '../CoCo-Studio-Core');
if (!existsSync(resolve(core, 'src/emu/machine.js'))) {
  const allowed = process.env.HSP_ALLOW_SKIP === '1';
  console.error(`${allowed ? 'WARNING' : 'ERROR'}: Core checkout not found at ${core}: the emulator tests will be SKIPPED.`);
  console.error('Set COCO_STUDIO_CORE to a CoCo-Studio-Core checkout at the commit in core.lock.json' + (allowed ? '.' : ', or set HSP_ALLOW_SKIP=1 to run without them.'));
  if (!allowed) process.exit(1);
}
const files = readdirSync(resolve(root, 'tests')).filter(name => name.endsWith('.test.js')).sort().map(name => `tests/${name}`);
const run = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { cwd: root, stdio: 'inherit' });
process.exit(run.status ?? 1);
