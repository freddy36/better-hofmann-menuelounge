#!/usr/bin/env node
/*
 * Copies the version from package.json into extension/manifest.json.
 *
 * Runs as the "version" step of `npm version <patch|minor|major|x.y.z>`: npm
 * raises the version in package.json, this script brings the manifest along
 * and stages it, and npm then commits both and creates the tag vX.Y.Z, which
 * starts the release workflow once it is pushed.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const MANIFEST = path('extension/manifest.json');

const { version } = JSON.parse(readFileSync(path('package.json'), 'utf8'));
// Chrome accepts one to four dot-separated numbers and nothing else (no "-beta.1").
if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  console.error(`✖ "${version}" is not a version Chrome accepts; use numbers like 3.7.0.`);
  process.exit(1);
}

// Replaced in the text, so that the file keeps its formatting.
const before = readFileSync(MANIFEST, 'utf8');
const after = before.replace(/^(\s*"version":\s*")[^"]*(")/m, `$1${version}$2`);
if (JSON.parse(after).version !== version) {
  console.error('✖ Could not find the "version" entry in extension/manifest.json.');
  process.exit(1);
}
if (after !== before) writeFileSync(MANIFEST, after);
console.log(`✔ extension/manifest.json is at version ${version}`);

// During `npm version`, the manifest has to be part of the commit npm is about to make.
if (process.env.npm_lifecycle_event === 'version') {
  try {
    execFileSync('git', ['add', MANIFEST], { stdio: 'ignore' });
  } catch {
    // Not a git checkout (e.g. an unpacked source archive): nothing to stage.
  }
}
