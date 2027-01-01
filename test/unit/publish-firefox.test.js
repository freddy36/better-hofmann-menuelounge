/*
 * The upload to addons.mozilla.org (scripts/publish-firefox-add-ons.mjs), against a stand-in
 * for its API. The real one is never called from tests; requests and answers follow its
 * reference and, for the refusals, the source of the server:
 * https://mozilla.github.io/addons-server/topics/api/addons.html
 * https://github.com/mozilla/addons-server
 */

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { FIREFOX_ID } from '../../scripts/lib/firefox-manifest.mjs';
import { zip } from '../../scripts/lib/zip.mjs';
import { API_ROOT, main, reviewerNotes } from '../../scripts/publish-firefox-add-ons.mjs';

const ENV = { AMO_API_KEY: 'user:12345:67', AMO_API_SECRET: 'secret-for-tests' };
const UUID = '500867eb0fe947cc8b4b4645377136b3';
const NOW = Date.UTC(2027, 0, 4, 10, 0, 0);

const dir = mkdtempSync(join(tmpdir(), 'bhml-amo-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const PACKAGE = join(dir, 'better-hofmann-menuelounge-firefox-v3.11.0.zip');
writeFileSync(
  PACKAGE,
  zip([{ name: 'manifest.json', data: Buffer.from(JSON.stringify({ version: '3.11.0' })) }]),
);

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const inStore = (version, status) => ({ version, file: { status } });

/** Checks the "Authorization" header like the server does; resolves with the reason of a refusal. */
const refusalOf = (header, nowMs) => {
  const [, head, claims, signature] = /^JWT ([^.]+)\.([^.]+)\.([^.]+)$/.exec(header);
  const read = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  const { iss, iat, exp } = read(claims);
  const expected = createHmac('sha256', ENV.AMO_API_SECRET).update(`${head}.${claims}`);
  if (read(head).alg !== 'HS256' || iss !== ENV.AMO_API_KEY) return 'Unknown JWT iss (issuer).';
  if (signature !== expected.digest('base64url')) return 'Error decoding signature.';
  if (iat * 1000 > nowMs + 5000 || exp * 1000 < nowMs) return 'Signature has expired.';
  return exp - iat > 300 ? 'JWT exp (expiration) is too long.' : null;
};

/**
 * Runs the command against a stand-in for the store.
 * @param {object} [options]
 * @param {object[]} [options.versions] what the store has already, the newest first
 * @param {object[]} [options.checks] the states of the upload, one per request
 * @param {Record<string, () => Response>} [options.answers] instead of the usual ones
 */
const run = async ({
  versions = [inStore('3.10.0', 'public')],
  checks = [{ processed: true, valid: true }],
  answers = {},
  argv = [PACKAGE],
  env = {},
} = {}) => {
  const lines = [];
  const requests = [];
  let clock = NOW;
  const addon = `addon/${FIREFOX_ID}/versions/`;
  const states = [...checks];
  const upload = () =>
    answer({ uuid: UUID, validation: null, ...(states.length > 1 ? states.shift() : states[0]) });
  const endpoints = {
    [`GET ${addon}?filter=all_without_unlisted`]: () => answer({ results: versions }),
    'POST upload/': upload,
    [`GET upload/${UUID}/`]: upload,
    [`POST ${addon}`]: () => answer(inStore('3.11.0', 'unreviewed'), 201),
    ...answers,
  };
  const exitCode = await main({
    env: { ...ENV, ...env },
    argv,
    log: (line) => lines.push(line),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetch: async (url, { method, headers, body }) => {
      const name = `${method} ${String(url).slice(API_ROOT.length)}`;
      requests.push({ name, headers, body });
      const detail = refusalOf(headers.Authorization, clock);
      if (detail) return answer({ detail }, 401);
      return endpoints[name]?.() ?? answer({ detail: 'Not found.' }, 404);
    },
  });
  return { exitCode, output: lines.join('\n'), requests, names: requests.map(({ name }) => name) };
};

const VERSIONS = `addon/${FIREFOX_ID}/versions/`;
const READ = `GET ${VERSIONS}?filter=all_without_unlisted`;

describe('upload to addons.mozilla.org', () => {
  test('uploads the package and submits it with the notes for the reviewers', async () => {
    const { exitCode, output, requests, names } = await run();
    assert.equal(exitCode, 0, output);
    assert.deepEqual(names, [READ, 'POST upload/', `POST ${VERSIONS}`]);

    const form = requests[1].body;
    assert.deepEqual([...form.keys()].sort(), ['channel', 'upload']);
    assert.equal(form.get('channel'), 'listed');
    assert.equal(form.get('upload').name, 'better-hofmann-menuelounge-firefox-v3.11.0.zip');
    const sent = Buffer.from(await form.get('upload').arrayBuffer());
    assert.deepEqual(sent, readFileSync(PACKAGE));
    assert.equal(requests[1].headers['Content-Type'], undefined, 'fetch adds the boundary itself');

    assert.equal(requests[2].headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(requests[2].body), {
      upload: UUID,
      approval_notes: reviewerNotes(),
    });
    assert.match(output, /✔ Version 3\.11\.0 is submitted\./);
  });

  test('the notes are the ones in docs/store/listing-firefox.md', () => {
    assert.match(reviewerNotes(), /^The extension only works on https:\/\/menuelounge\.com/);
    assert.doesNotMatch(reviewerNotes(), /```/);
  });

  test('waits until the package has been checked', async () => {
    const waiting = { processed: false, valid: false };
    const { exitCode, names } = await run({
      checks: [waiting, waiting, { processed: true, valid: true }],
    });
    assert.equal(exitCode, 0);
    const check = `GET upload/${UUID}/`;
    assert.deepEqual(names, [READ, 'POST upload/', check, check, `POST ${VERSIONS}`]);
  });

  test('gives up when that takes more than five minutes', async () => {
    const { exitCode, output, names } = await run({ checks: [{ processed: false }] });
    assert.equal(exitCode, 1);
    assert.match(output, /did not finish checking the package in time/);
    assert.ok(!names.includes(`POST ${VERSIONS}`));
  });

  test('submits nothing when the check finds errors, and names them', async () => {
    const messages = [
      { type: 'error', message: 'The value of id is invalid.' },
      { type: 'warning', message: 'Something less important' },
    ];
    const { exitCode, output, names } = await run({
      checks: [{ processed: true, valid: false, validation: { messages } }],
    });
    assert.equal(exitCode, 1);
    assert.match(output, /did not accept the package\.\n {2}- The value of id is invalid\.$/);
    assert.ok(!names.includes(`POST ${VERSIONS}`));
  });

  test('does nothing for a version that is there already', async () => {
    const { exitCode, output, names } = await run({
      versions: [inStore('3.11.0', 'unreviewed'), inStore('3.10.0', 'public')],
    });
    assert.equal(exitCode, 0);
    assert.match(output, /Version 3\.11\.0 \(waiting for review\) is already in the store/);
    assert.deepEqual(names, [READ]);
  });

  test('--status only reads', async () => {
    const { exitCode, output, names } = await run({ argv: ['--status'] });
    assert.equal(exitCode, 0);
    assert.match(output, /✔ Newest version in the store: 3\.10\.0 \(approved\)\./);
    assert.deepEqual(names, [READ]);
  });

  test('says what is wrong when Mozilla refuses something', async () => {
    const wrongKey = await run({ env: { AMO_API_SECRET: 'another one' } });
    assert.match(wrongKey.output, /HTTP 401: Error decoding signature\.\n {2}Check AMO_API_KEY/);

    const unknown = await run({ answers: { [READ]: () => answer({ detail: 'Not found.' }, 404) } });
    assert.match(
      unknown.output,
      /HTTP 404: Not found\.\n {2}The first version has to be submitted/,
    );

    const conflict = { version: ['Version 3.11.0 was uploaded before and deleted.'] };
    const deleted = await run({ answers: { [`POST ${VERSIONS}`]: () => answer(conflict, 409) } });
    assert.match(deleted.output, /The submission failed: HTTP 409: .*uploaded before and deleted/);

    const busy = await run({
      answers: { 'POST upload/': () => new Response('<h1>Busy</h1>', { status: 503 }) },
    });
    assert.match(busy.output, /The upload failed: HTTP 503: the answer is not JSON/);

    const offline = await run({
      answers: {
        [READ]: () => {
          throw new TypeError('fetch failed');
        },
      },
    });
    assert.match(offline.output, /Reading the versions failed: fetch failed/);
    for (const { exitCode } of [wrongKey, unknown, deleted, busy, offline]) {
      assert.equal(exitCode, 1);
    }
  });

  test('without credentials or a package, nothing is sent', async () => {
    for (const [options, expected] of [
      [{ env: { AMO_API_SECRET: '' } }, /AMO_API_KEY and AMO_API_SECRET have to be set/],
      [{ argv: [join(dir, '*-firefox-v*.zip')] }, /There is no package for Firefox/],
      [{ argv: [] }, /Name one zip file/],
    ]) {
      const { exitCode, output, requests } = await run(options);
      assert.equal(exitCode, 1);
      assert.match(output, expected);
      assert.deepEqual(requests, []);
    }
  });

  test('reports to the workflow run', async () => {
    const summary = join(dir, 'summary.md');
    const inWorkflow = { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary };
    await run({ env: inWorkflow });
    assert.match(readFileSync(summary, 'utf8'), /^### addons\.mozilla\.org\n\nVersion 3\.11\.0 /);
    const { output } = await run({ env: inWorkflow, answers: { 'POST upload/': undefined } });
    assert.match(output, /^::error title=addons\.mozilla\.org::The upload failed: HTTP 404/m);
  });
});
