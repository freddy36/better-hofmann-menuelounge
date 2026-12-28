#!/usr/bin/env node
/*
 * Copies the version from package.json into the extension: into its manifest
 * and into background.js, which compares the two to notice that it is outdated.
 *
 * Runs as the "version" step of `npm version <patch|minor|major|x.y.z>`: npm
 * raises the version in package.json, and this script brings the extension
 * along and stages it for the commit npm makes (unless --no-git-tag-version).
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
/** Where the version goes: the text around it, in which only the version is replaced. */
const TARGETS = [
  { file: 'extension/manifest.json', pattern: /^(\s*"version":\s*")[^"]*(")/m },
  { file: 'extension/background.js', pattern: /^(const VERSION = ')[^']*(';)$/m },
];

const { version } = JSON.parse(readFileSync(path('package.json'), 'utf8'));
// Chrome accepts one to four dot-separated numbers and nothing else (no "-beta.1").
if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  console.error(`✖ "${version}" is not a version Chrome accepts; use numbers like 3.7.0.`);
  process.exit(1);
}

for (const { file, pattern } of TARGETS) {
  const before = readFileSync(path(file), 'utf8');
  if (!pattern.test(before)) {
    console.error(`✖ Could not find the version in ${file}.`);
    process.exit(1);
  }
  const after = before.replace(pattern, `$1${version}$2`);
  if (after !== before) writeFileSync(path(file), after);
  console.log(`✔ ${file} is at version ${version}`);
}

// During `npm version`, both have to be part of the commit npm is about to make.
if (process.env.npm_lifecycle_event === 'version') {
  try {
    execFileSync('git', ['add', ...TARGETS.map(({ file }) => path(file))], { stdio: 'ignore' });
  } catch {
    // Not a git checkout (e.g. an unpacked source archive): nothing to stage.
  }
}
