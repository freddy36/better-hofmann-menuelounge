#!/usr/bin/env node
/*
 * Prints the CHANGELOG.md section of a version, for use as the notes of its
 * GitHub release. Exits with 1 when the changelog has no such section.
 *
 *   node scripts/release-notes.mjs [version]     (default: the version in package.json)
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { changelogSection } from './lib/changelog.mjs';

const read = (file) => readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');

const version = process.argv[2] ?? JSON.parse(read('package.json')).version;
const notes = changelogSection(read('CHANGELOG.md'), version);
if (!notes) {
  console.error(`CHANGELOG.md has no section for version ${version}.`);
  process.exit(1);
}
console.log(notes);
