#!/usr/bin/env node
/*
 * Packs extension/ into dist/better-hofmann-menuelounge-extension-v<version>.zip, with
 * manifest.json at the top level. This is the file to install by hand. The Chrome Web Store
 * gets it without the key in the manifest, see publish-chrome-web-store.mjs.
 *
 * No dependencies (the ZIP writer is scripts/lib/zip.mjs). Entries are sorted
 * and carry a fixed timestamp, so the same source always produces the same
 * bytes.
 *
 *   node scripts/build.mjs
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { zip } from './lib/zip.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXTENSION = join(ROOT, 'extension');
const DIST = join(ROOT, 'dist');

const IGNORED = /(^|\/)(\.DS_Store|Thumbs\.db|.*\.map)$/;

const walk = (dir) =>
  readdirSync(dir)
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    })
    .sort();

// Never package something the checks would reject.
execFileSync(process.execPath, [join(ROOT, 'scripts', 'check-extension.mjs')], {
  stdio: 'inherit',
});

const { version } = JSON.parse(readFileSync(join(EXTENSION, 'manifest.json'), 'utf8'));
const entries = walk(EXTENSION)
  .map((path) => ({
    name: relative(EXTENSION, path).split(sep).join('/'),
    data: readFileSync(path),
  }))
  .filter(({ name }) => !IGNORED.test(name));
// The MIT licence asks for its text to accompany every copy of the software.
entries.push({ name: 'LICENSE', data: readFileSync(join(ROOT, 'LICENSE')) });

const archive = zip(entries);
const target = join(DIST, `better-hofmann-menuelounge-extension-v${version}.zip`);
mkdirSync(DIST, { recursive: true });
writeFileSync(target, archive);

console.log(
  `✔ ${relative(ROOT, target)}: ${entries.length} files, ${(archive.length / 1024).toFixed(1)} kB`,
);
