#!/usr/bin/env node
/*
 * Packs extension/ into two files, with manifest.json at the top level:
 *
 *   dist/better-hofmann-menuelounge-extension-v<version>.zip
 *     for Chrome and its relatives, to install by hand. The Chrome Web Store gets it without
 *     the key in the manifest, see publish-chrome-web-store.mjs.
 *   dist/better-hofmann-menuelounge-firefox-v<version>.zip
 *     for Firefox, by hand and for addons.mozilla.org. Only the manifest is different.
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

import { firefoxManifest } from './lib/firefox-manifest.mjs';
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

const pack = (name, entries) => {
  const archive = zip(entries);
  const target = join(DIST, name);
  writeFileSync(target, archive);
  console.log(
    `✔ ${relative(ROOT, target)}: ${entries.length} files, ${(archive.length / 1024).toFixed(1)} kB`,
  );
};

// Never package something the checks would reject.
execFileSync(process.execPath, [join(ROOT, 'scripts', 'check-extension.mjs')], {
  stdio: 'inherit',
});

const entries = walk(EXTENSION)
  .map((path) => ({
    name: relative(EXTENSION, path).split(sep).join('/'),
    data: readFileSync(path),
  }))
  .filter(({ name }) => !IGNORED.test(name));
// The MIT licence asks for its text to accompany every copy of the software.
entries.push({ name: 'LICENSE', data: readFileSync(join(ROOT, 'LICENSE')) });

const textOf = (file) => entries.find(({ name }) => name === file).data.toString('utf8');
const manifest = JSON.parse(textOf('manifest.json'));
const forFirefox = firefoxManifest(manifest, textOf(manifest.background.service_worker));

mkdirSync(DIST, { recursive: true });
pack(`better-hofmann-menuelounge-extension-v${manifest.version}.zip`, entries);
pack(
  `better-hofmann-menuelounge-firefox-v${manifest.version}.zip`,
  entries.map((entry) =>
    entry.name === 'manifest.json'
      ? { ...entry, data: Buffer.from(`${JSON.stringify(forFirefox, null, 2)}\n`) }
      : entry,
  ),
);
