#!/usr/bin/env node
/*
 * Static checks on the extension folder: the things Chrome or the Chrome Web
 * Store would reject, and the mistakes a linter cannot see (a missing file, a
 * message key without a translation, an over-long store description).
 *
 *   node scripts/check-extension.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { changelogSection } from './lib/changelog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXTENSION = join(ROOT, 'extension');

const NAME_MAX = 75; // Chrome's limit for "name"
const DESCRIPTION_MAX = 132; // Chrome Web Store limit for "description"

const problems = [];
const fail = (message) => problems.push(message);
const read = (path) => readFileSync(join(EXTENSION, path), 'utf8');
const readJson = (path) => JSON.parse(read(path));
const exists = (path) => existsSync(join(EXTENSION, path));

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [relative(EXTENSION, path)];
  });

// ---- manifest ---------------------------------------------------------------------------

const manifest = readJson('manifest.json');
const packageJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail(`invalid version "${manifest.version}"`);
if (manifest.version !== packageJson.version) {
  fail(`manifest version ${manifest.version} differs from package.json ${packageJson.version}`);
}

const referenced = [
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  manifest.action?.default_popup,
  manifest.background?.service_worker,
  ...(manifest.content_scripts ?? []).flatMap((entry) => [
    ...(entry.js ?? []),
    ...(entry.css ?? []),
  ]),
].filter(Boolean);
for (const file of referenced) if (!exists(file)) fail(`manifest refers to missing file ${file}`);

/** Width and height from a PNG header. */
const pngSize = (path) => {
  const header = readFileSync(join(EXTENSION, path));
  return [header.readUInt32BE(16), header.readUInt32BE(20)];
};
for (const [size, file] of Object.entries(manifest.icons ?? {})) {
  if (!exists(file)) continue;
  const [width, height] = pngSize(file);
  if (width !== Number(size) || height !== Number(size)) {
    fail(`${file} is ${width}x${height}, declared as ${size}`);
  }
}
if (!manifest.icons?.['128']) fail('a 128x128 icon is required for the Chrome Web Store');

// ---- files pulled in by other files ---------------------------------------------------------

const files = walk(EXTENSION);
const scripts = files.filter((file) => file.endsWith('.js'));
const pages = files.filter((file) => file.endsWith('.html'));

const worker = manifest.background?.service_worker;
if (worker && exists(worker)) {
  const imports = [...read(worker).matchAll(/importScripts\(([^)]*)\)/g)].flatMap(([, args]) =>
    [...args.matchAll(/'([^']+)'/g)].map(([, path]) => path),
  );
  for (const file of imports) if (!exists(file)) fail(`${worker} imports missing file ${file}`);

  // The worker takes any other version in the manifest as a sign that it is outdated itself.
  const [, version] = /^const VERSION = '([^']*)';$/m.exec(read(worker)) ?? [];
  if (version !== manifest.version) {
    fail(`${worker} says version ${version}, the manifest ${manifest.version}`);
  }
}
for (const page of pages) {
  const dir = join(page, '..');
  for (const [, , path] of read(page).matchAll(/\b(src|href)="([^"#]+)"/g)) {
    if (/^[a-z]+:/i.test(path)) fail(`${page} loads a remote resource: ${path}`);
    else if (!exists(join(dir, path))) fail(`${page} refers to missing file ${path}`);
  }
}

// ---- no remotely hosted or generated code (Manifest V3 / store policy) ---------------------------------

const FORBIDDEN = [
  [/\beval\s*\(/, 'eval()'],
  [/\bnew\s+Function\s*\(/, 'new Function()'],
  [/\bdocument\.write\s*\(/, 'document.write()'],
  [/\.innerHTML\s*=/, 'innerHTML assignment'],
  [/\bimport\s*\(\s*['"`]https?:/, 'remote import()'],
  [/javascript:/, 'javascript: URL'],
];
for (const file of scripts) {
  const source = read(file);
  for (const [pattern, what] of FORBIDDEN) if (pattern.test(source)) fail(`${file} uses ${what}`);
}

// ---- locales ----------------------------------------------------------------------------------------

const defaultLocale = manifest.default_locale;
if (!defaultLocale || !exists(`_locales/${defaultLocale}/messages.json`)) {
  fail('default_locale is missing or has no messages.json');
}
const messages = readJson(`_locales/${defaultLocale}/messages.json`);

for (const locale of readdirSync(join(EXTENSION, '_locales'))) {
  const file = `_locales/${locale}/messages.json`;
  const localized = readJson(file);
  const length = (key) => [...(localized[key]?.message ?? '')].length;
  if (length('extName') === 0) fail(`${file}: extName is missing`);
  if (length('extName') > NAME_MAX)
    fail(`${file}: extName has ${length('extName')} characters (max ${NAME_MAX})`);
  if (length('extDesc') === 0) fail(`${file}: extDesc is missing`);
  if (length('extDesc') > DESCRIPTION_MAX) {
    fail(`${file}: extDesc has ${length('extDesc')} characters (max ${DESCRIPTION_MAX})`);
  }
  if (/<[a-z/]/i.test(localized.extDesc?.message ?? ''))
    fail(`${file}: extDesc must be plain text`);

  for (const key of Object.keys(messages)) {
    if (!Object.hasOwn(localized, key)) fail(`${file}: "${key}" is not translated`);
  }
  if (localized.uiLanguage?.message !== locale) {
    fail(`${file}: "uiLanguage" must be "${locale}"`);
  }

  for (const [key, entry] of Object.entries(localized)) {
    if (!Object.hasOwn(messages, key))
      fail(`${file}: "${key}" does not exist in the default locale`);
    if (typeof entry.message !== 'string') fail(`${file}: "${key}" has no message`);
    const used = new Set(
      [...(entry.message ?? '').matchAll(/\$([A-Za-z0-9_@]+)\$/g)].map(([, name]) =>
        name.toLowerCase(),
      ),
    );
    const declared = new Set(
      Object.keys(entry.placeholders ?? {}).map((name) => name.toLowerCase()),
    );
    for (const name of used)
      if (!declared.has(name)) fail(`${file}: "${key}" uses undeclared $${name}$`);
    for (const name of declared)
      if (!used.has(name)) fail(`${file}: "${key}" declares unused $${name}$`);
  }
}

// ---- every message key used in the code exists, and every message is used -------------------------------------

/** The result codes of a reminder check, taken from shared.js itself. */
const checkResults = () => {
  const context = vm.createContext({ chrome: { i18n: { getMessage: () => '' } } });
  vm.runInContext(read('shared.js'), context);
  return Object.values(context.BHML.CHECK);
};

const sources = [...scripts, ...pages].map((file) => [file, read(file)]);
const needed = new Map(); // key → where it is asked for
for (const [file, source] of sources) {
  const patterns = [/\bt\(\s*'([A-Za-z0-9_]+)'/g, /data-i18n="([A-Za-z0-9_]+)"/g];
  for (const pattern of patterns) {
    for (const [, key] of source.matchAll(pattern)) needed.set(key, file);
  }
}
for (const result of checkResults()) needed.set(`checkResult_${result}`, 'shared.js (BHML.CHECK)');
for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
  needed.set(key, 'manifest.json');
}
for (const [key, where] of needed) {
  if (!Object.hasOwn(messages, key)) fail(`message "${key}" (used in ${where}) is not defined`);
}

const allSource = sources.map(([, source]) => source).join('\n');
for (const key of Object.keys(messages)) {
  const mentioned = needed.has(key) || allSource.includes(`'${key}'`);
  if (!mentioned) fail(`message "${key}" is defined but never used`);
}

// ---- reminders that do not fail the check ------------------------------------------------------------------------

const PLACEHOLDER = /<(YOUR|DEIN)[ -][A-Z-]+>/;
for (const file of ['LICENSE', 'PRIVACY.md', 'docs/store/listing.md']) {
  if (PLACEHOLDER.test(readFileSync(join(ROOT, file), 'utf8'))) {
    console.warn(
      `! ${file} still contains a placeholder such as <YOUR NAME>; fill it in before publishing`,
    );
  }
}
if (!changelogSection(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), manifest.version)) {
  console.warn(
    `! CHANGELOG.md has no section "## ${manifest.version}"; the release notes will be generated from commits`,
  );
}

// ---- result ----------------------------------------------------------------------------------------------------

if (problems.length > 0) {
  console.error(`✖ ${problems.length} problem(s) in extension/:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `✔ extension/ is consistent: v${manifest.version}, ${files.length} files, ` +
    `${Object.keys(messages).length} messages, description ${[...messages.extDesc.message].length}/${DESCRIPTION_MAX} characters`,
);
