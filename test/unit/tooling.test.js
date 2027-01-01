/*
 * The release tooling around the extension: changelog → release notes, and
 * keeping the manifest version in step with `npm version`.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { changelogSection } from '../../scripts/lib/changelog.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

describe('changelog sections', () => {
  const CHANGELOG = [
    '# Changelog',
    '',
    '## 3.10.0 – 2027-02-01',
    '',
    '### Added',
    '',
    '- Something new.',
    '',
    '## [3.7.0] - 2026-12-23',
    '',
    'Weekdays.',
    '',
    '## v3.6.0',
    'Quality.',
  ].join('\n');

  test('returns the text between a version heading and the next one', () => {
    assert.equal(changelogSection(CHANGELOG, '3.10.0'), '### Added\n\n- Something new.');
    assert.equal(changelogSection(CHANGELOG, '3.7.0'), 'Weekdays.');
    assert.equal(changelogSection(CHANGELOG, '3.6.0'), 'Quality.', 'the last section');
  });

  test('matches whole version numbers only', () => {
    assert.equal(changelogSection(CHANGELOG, '3.1'), null);
    assert.equal(changelogSection(CHANGELOG, '3.10'), null);
    assert.equal(changelogSection(CHANGELOG, '3.7.00'), null);
    assert.equal(changelogSection(CHANGELOG, '3x7.0'), null, 'the dot is not a wildcard');
  });

  test('copes with Windows line endings', () => {
    assert.equal(changelogSection(CHANGELOG.replaceAll('\n', '\r\n'), '3.7.0'), 'Weekdays.');
  });

  test('the project changelog describes the current version', () => {
    const { version } = JSON.parse(read('package.json'));
    const section = changelogSection(read('CHANGELOG.md'), version);
    assert.ok(section && section.length > 50, `CHANGELOG.md needs a section for ${version}`);
  });

  test('release-notes.mjs prints that section and fails for an unknown version', () => {
    const script = join(ROOT, 'scripts', 'release-notes.mjs');
    const { version } = JSON.parse(read('package.json'));
    const known = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.equal(known.status, 0);
    assert.equal(known.stdout.trim(), changelogSection(read('CHANGELOG.md'), version));

    const unknown = spawnSync(process.execPath, [script, '0.0.1'], { encoding: 'utf8' });
    assert.equal(unknown.status, 1);
    assert.equal(unknown.stdout, '');
    assert.match(unknown.stderr, /no section for version 0\.0\.1/);
  });
});

describe('version sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bhml-version-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  /** A throw-away project with the real manifest and the real script. */
  const project = (name, version) => {
    const root = join(dir, name);
    mkdirSync(join(root, 'extension'), { recursive: true });
    mkdirSync(join(root, 'scripts'));
    writeFileSync(
      join(root, 'extension', 'background.js'),
      read('extension/background.js').replace(/^const VERSION = .*$/m, "const VERSION = '0.0.1';"),
    );
    // The real manifest, at a version of its own so that every sync has something to do.
    writeFileSync(
      join(root, 'extension', 'manifest.json'),
      read('extension/manifest.json').replace(/"version": "[^"]*"/, '"version": "0.0.1"'),
    );
    cpSync(join(ROOT, 'scripts', 'sync-version.mjs'), join(root, 'scripts', 'sync-version.mjs'));
    writeFileSync(
      join(root, 'package.json'),
      `${JSON.stringify(
        {
          name: 'sync-test',
          version,
          private: true,
          type: 'module',
          scripts: { version: 'node scripts/sync-version.mjs' },
        },
        null,
        2,
      )}\n`,
    );
    return {
      root,
      manifest: () => readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'),
      worker: () => readFileSync(join(root, 'extension', 'background.js'), 'utf8'),
      sync: () =>
        spawnSync(process.execPath, [join(root, 'scripts', 'sync-version.mjs')], {
          cwd: root,
          encoding: 'utf8',
        }),
    };
  };

  test('writes the package version into manifest and worker and changes nothing else', () => {
    const { manifest, worker, sync } = project('plain', '4.5.6');
    const before = manifest();
    const workerBefore = worker();
    const result = sync();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(manifest()).version, '4.5.6');
    assert.equal(JSON.parse(manifest()).manifest_version, 3);
    const versionLine = /^ {2}"version": ".*",$/m;
    assert.equal(manifest().replace(versionLine, ''), before.replace(versionLine, ''));
    assert.equal(worker(), workerBefore.replace("VERSION = '0.0.1'", "VERSION = '4.5.6'"));
  });

  test('refuses versions Chrome would not accept', () => {
    const { manifest, sync } = project('prerelease', '4.0.0-beta.1');
    const before = manifest();
    const result = sync();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not a version Chrome accepts/);
    assert.equal(manifest(), before);
  });

  test('`npm version` commits package.json and the extension together and tags the release', () => {
    const { root, manifest, worker } = project('npm-version', '3.6.0');
    // An isolated git: no user configuration, hooks or signing from the machine running the tests.
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(root, '.gitconfig-none'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
    git('init', '--quiet', '--initial-branch=main');
    git('add', '.');
    git('commit', '--quiet', '-m', 'start');

    const npm = spawnSync('npm', ['version', 'minor'], {
      cwd: root,
      env,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    assert.equal(npm.status, 0, npm.stderr);

    assert.equal(JSON.parse(manifest()).version, '3.7.0');
    assert.match(worker(), /^const VERSION = '3\.7\.0';$/m);
    assert.equal(git('tag', '--list'), 'v3.7.0');
    assert.equal(git('status', '--porcelain'), '', 'nothing is left uncommitted');
    assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), [
      'extension/background.js',
      'extension/manifest.json',
      'package.json',
    ]);
    assert.equal(git('rev-list', '-n', '1', 'v3.7.0'), git('rev-parse', 'HEAD'));
  });
});

describe('project metadata', () => {
  test('package.json and the manifest carry the same version', () => {
    assert.equal(
      JSON.parse(read('package.json')).version,
      JSON.parse(read('extension/manifest.json')).version,
    );
  });

  test('copies installed by hand get the ID of the version in the store', () => {
    // Chrome makes the ID out of the public key: its hash, with a to p for the hex digits.
    const { key } = JSON.parse(read('extension/manifest.json'));
    const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex');
    const id = [...hash.slice(0, 32)]
      .map((digit) => String.fromCharCode('a'.charCodeAt(0) + parseInt(digit, 16)))
      .join('');
    const [, inStore] = /chromewebstore\.google\.com\/detail\/[^/]+\/([a-p]{32})/.exec(
      read('README.md'),
    );
    assert.equal(id, inStore);
  });

  test('the licence names its holder', () => {
    assert.match(read('LICENSE'), /^Copyright \(c\) \d{4} Frederik Kriewitz$/m);
  });
});
