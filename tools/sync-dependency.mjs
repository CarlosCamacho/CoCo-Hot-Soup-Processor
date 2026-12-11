import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function lockedPath(path) {
  if (typeof path !== 'string' || path.includes('\\') || path.includes(':') ||
      path.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error('Unsafe dependency lock path: ' + path);
  }
  return resolve(root, path);
}

function blobHash(data) {
  return createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
}

function verifyFile(file, destination) {
  const info = lstatSync(destination, { throwIfNoEntry: false });
  if (!info) return false;

  const executable = (info.mode & 0o100) !== 0;
  if (!info.isFile() || blobHash(readFileSync(destination)) !== file.sha) {
    throw new Error('Modified shared file: ' + file.path + '. Move it aside before syncing.');
  }
  if (executable !== (file.mode === '100755')) {
    throw new Error('Incorrect projected executable mode: ' + file.path);
  }
  return true;
}

export function syncDependency({name, label, checkoutName}) {
  const environment = 'COCO_STUDIO_' + name.toUpperCase();
  const checkout = resolve(root, process.env[environment] || '../' + checkoutName);
  const checkOnly = process.argv.includes('--check');

  try {
    const lock = JSON.parse(readFileSync(resolve(root, name + '.lock.json'), 'utf8'));
    if (lock.coreCommit) {
      const core = JSON.parse(readFileSync(resolve(root, 'core.lock.json'), 'utf8'));
      if (lock.coreCommit !== core.commit) throw new Error(label + ' requires requalification for this Core pin.');
    }
    if (!/^[a-f0-9]{40}$/.test(lock.commit)) throw new Error('Invalid ' + label + ' pin');

    const pending = [];
    const destinations = new Set();
    for (const file of lock.files) {
      const destination = lockedPath(file.path);
      lockedPath(file.source);
      if (destinations.has(destination) || !/^[a-f0-9]{40}$/.test(file.sha) ||
          !['100644', '100755'].includes(file.mode)) {
        throw new Error('Invalid or duplicate ' + label + ' lock entry: ' + file.path);
      }
      destinations.add(destination);
      for (let parent = dirname(destination); parent !== resolve(root); parent = dirname(parent)) {
        if (lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
          throw new Error('Symlink parent for ' + label + ' file: ' + file.path);
        }
      }
      if (verifyFile(file, destination)) continue;
      if (checkOnly) throw new Error('Missing projected file: ' + file.path);

      let bytes;
      try {
        bytes = execFileSync('git', ['-C', checkout, 'show', lock.commit + ':' + file.source], {
          maxBuffer: 50 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        throw new Error('Pinned ' + label + ' objects unavailable. Clone ' + lock.repository +
          ' beside this Studio (or set ' + environment + '), and fetch ' + lock.commit + '.');
      }
      if (blobHash(bytes) !== file.sha) throw new Error(label + ' hash mismatch: ' + file.source);
      pending.push({ file, destination, bytes });
    }

    let materialized = 0;
    // Validate the whole projection first. Link complete files without replacing
    // a destination created by another simultaneous sync.
    for (const { file, destination, bytes } of pending) {
      mkdirSync(dirname(destination), { recursive: true });
      const temporaryDirectory = mkdtempSync(resolve(dirname(destination), '.' + name + '-sync-'));
      const staged = resolve(temporaryDirectory, 'source');
      try {
        writeFileSync(staged, bytes, { mode: file.mode === '100755' ? 0o755 : 0o644 });
        try {
          linkSync(staged, destination);
          materialized++;
        } catch (error) {
          if (error.code !== 'EEXIST' || !verifyFile(file, destination)) throw error;
        }
      } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      }
    }
    console.log(label + ' ' + lock.commit.slice(0, 12) + ': ' + lock.files.length +
      ' verified; ' + materialized + ' materialized.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
