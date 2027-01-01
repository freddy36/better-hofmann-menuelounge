/*
 * The Chrome Web Store upload (scripts/publish-chrome-web-store.mjs), against a
 * stand-in for Google's token endpoint and the store API. The real API is never
 * called from tests; the request and answer shapes follow its reference:
 * https://developer.chrome.com/docs/webstore/api/reference/rest
 */

import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { zip } from '../../scripts/lib/zip.mjs';
import {
  API_ROOT,
  SCOPE,
  StoreError,
  TOKEN_URL,
  compareVersions,
  main,
  packageVersion,
  parseServiceAccountKey,
  readConfig,
  release,
  serviceAccountAssertion,
  withoutKey,
  zipEntries,
} from '../../scripts/publish-chrome-web-store.mjs';

const PUBLISHER = '0a1b2c3d-1111-4222-8333-444455556666';
const ITEM = 'abcdefghijklmnopabcdefghijklmnop';
const ITEM_URL = `${API_ROOT}/v2/publishers/${PUBLISHER}/items/${ITEM}`;
const UPLOAD_URL = `${API_ROOT}/upload/v2/publishers/${PUBLISHER}/items/${ITEM}:upload`;
const TOKEN = 'ya29.access-token-for-tests';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const KEY = {
  type: 'service_account',
  project_id: 'bhml-tests',
  private_key_id: 'key-1',
  private_key: privateKey,
  client_email: 'cws-publisher@bhml-tests.iam.gserviceaccount.com',
  token_uri: 'https://attacker.example/token', // must be ignored
};

const ENV = { CWS_PUBLISHER_ID: PUBLISHER, CWS_EXTENSION_ID: ITEM, CWS_ACCESS_TOKEN: TOKEN };

/** A package like `npm run build` makes it; `more` goes into its manifest. */
const packageZip = (version = '3.7.0', path = 'manifest.json', more = {}) =>
  zip([
    { name: 'LICENSE', data: Buffer.from('MIT') },
    { name: path, data: Buffer.from(JSON.stringify({ manifest_version: 3, version, ...more })) },
    { name: 'background.js', data: Buffer.from('// service worker\n'.repeat(50)) },
  ]);

const answer = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refusal = (status, code, message, reason) =>
  answer(
    {
      error: {
        code: status,
        message,
        status: code,
        details: reason
          ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'x' }]
          : [],
      },
    },
    status,
  );

const PUBLISHED = (version) => ({
  state: 'PUBLISHED',
  distributionChannels: [{ deployPercentage: 100, crxVersion: version }],
});
const PENDING = (version) => ({
  state: 'PENDING_REVIEW',
  distributionChannels: [{ deployPercentage: 100, crxVersion: version }],
});

/**
 * A stand-in for the token endpoint and the store. Each answer is a value, a
 * function, or a list that is used up one call at a time (the last one repeats).
 */
const fakeStore = (answers = {}) => {
  const requests = [];
  const queues = {
    token: { access_token: TOKEN, expires_in: 3599, token_type: 'Bearer' },
    status: { itemId: ITEM, publishedItemRevisionStatus: PUBLISHED('3.6.0') },
    upload: { itemId: ITEM, crxVersion: '3.7.0', uploadState: 'SUCCEEDED' },
    publish: { itemId: ITEM, state: 'PENDING_REVIEW' },
    ...answers,
  };
  const next = async (kind, request) => {
    let value = queues[kind];
    if (Array.isArray(value)) value = value.length > 1 ? value.shift() : value[0];
    if (typeof value === 'function') value = await value(request);
    if (value instanceof Error) throw value;
    return value instanceof Response ? value : answer(value);
  };
  const fetch = async (url, init = {}) => {
    const request = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: { ...init.headers },
      body: init.body ?? null,
    };
    requests.push(request);
    if (request.url === TOKEN_URL) return next('token', request);
    if (request.url === `${ITEM_URL}:fetchStatus`) return next('status', request);
    if (request.url === UPLOAD_URL) return next('upload', request);
    if (request.url === `${ITEM_URL}:publish`) return next('publish', request);
    return refusal(404, 'NOT_FOUND', 'Requested entity was not found.');
  };
  /** The requests so far, as "GET fetchStatus", "POST upload", "POST token", … */
  const calls = () =>
    requests.map(
      ({ method, url }) =>
        `${method} ${url === TOKEN_URL ? 'token' : url.slice(url.lastIndexOf(':') + 1)}`,
    );
  return { fetch, requests, calls };
};

/** Runs a release against the fake store with instant "sleeping". */
const run = async ({ env = {}, argv = [], store = fakeStore(), zipFile = packageZip() } = {}) => {
  const lines = [];
  let clock = Date.UTC(2026, 11, 23, 10, 0, 0);
  const result = await release({
    config: readConfig({ ...ENV, ...env }, argv),
    zip: zipFile,
    fetch: store.fetch,
    log: (line) => lines.push(line),
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  });
  return { result, store, lines, log: lines.join('\n') };
};

const failure = async (options) => {
  const error = await run(options).then(
    () => null,
    (reason) => reason,
  );
  assert.ok(error instanceof StoreError, `expected a StoreError, got ${error}`);
  return error.message;
};

// ---- configuration -----------------------------------------------------------------------

describe('store upload: configuration', () => {
  test('reads IDs, credentials and options from the environment', () => {
    const config = readConfig({
      ...ENV,
      CWS_ACTION: ' upload ',
      CWS_PUBLISH_TYPE: 'STAGED_PUBLISH',
    });
    assert.equal(config.publisherId, PUBLISHER);
    assert.equal(config.extensionId, ITEM);
    assert.equal(config.action, 'upload');
    assert.equal(config.publishType, 'STAGED_PUBLISH');
    assert.equal(config.file, null);
  });

  test('defaults to "publish" with the default publish type', () => {
    const config = readConfig(ENV);
    assert.equal(config.action, 'publish');
    assert.equal(config.publishType, 'DEFAULT_PUBLISH');
  });

  test('the command line overrides the action and names the zip', () => {
    const config = readConfig({ ...ENV, CWS_ACTION: 'publish' }, ['--action=status', 'x.zip']);
    assert.equal(config.action, 'status');
    assert.equal(config.file, 'x.zip');
  });

  test('names everything that is missing at once', () => {
    assert.throws(
      () => readConfig({}),
      (error) => {
        assert.ok(error instanceof StoreError);
        assert.match(error.message, /CWS_PUBLISHER_ID is not set/);
        assert.match(error.message, /CWS_EXTENSION_ID is not set/);
        assert.match(error.message, /No credentials/);
        return true;
      },
    );
  });

  test('rejects values that cannot be right', () => {
    const bad = [
      [{ CWS_EXTENSION_ID: 'abc' }, [], /32 letters from a to p/],
      [{ CWS_EXTENSION_ID: `${ITEM.slice(0, 31)}z` }, [], /32 letters from a to p/],
      [{ CWS_ACTION: 'delete' }, [], /Unknown action "delete"/],
      [{ CWS_PUBLISH_TYPE: 'NOW' }, [], /CWS_PUBLISH_TYPE must be one of/],
      [{}, ['--force'], /Unknown option --force/],
      [{}, ['a.zip', 'b.zip'], /at most one zip/],
    ];
    for (const [env, argv, expected] of bad) {
      assert.throws(() => readConfig({ ...ENV, ...env }, argv), expected);
    }
  });
});

// ---- the package ---------------------------------------------------------------------------

describe('store upload: reading the package', () => {
  test('finds the version in the manifest of a built zip', () => {
    assert.equal(packageVersion(packageZip('3.7.0')), '3.7.0');
    assert.equal(packageVersion(packageZip('12.0.3.4')), '12.0.3.4');
  });

  test('lists and reads what the zip writer wrote', () => {
    const data = Buffer.from('äöü €'.repeat(1000));
    const entries = zipEntries(
      zip([
        { name: 'a/ß.txt', data },
        { name: 'empty', data: Buffer.alloc(0) },
      ]),
    );
    assert.deepEqual(
      entries.map(({ name }) => name),
      ['a/ß.txt', 'empty'],
    );
    assert.deepEqual(entries[0].read(), data);
    assert.equal(entries[1].read().length, 0);
  });

  test('the store gets everything but the key in the manifest', () => {
    const contents = (file) =>
      Object.fromEntries(zipEntries(file).map(({ name, read }) => [name, read().toString()]));
    const built = packageZip('3.7.0', 'manifest.json', { key: 'MIIB', name: 'x' });
    const { 'manifest.json': manifest, ...others } = contents(withoutKey(built));
    assert.deepEqual(JSON.parse(manifest), { manifest_version: 3, version: '3.7.0', name: 'x' });
    const { 'manifest.json': original, ...same } = contents(built);
    assert.equal(JSON.parse(original).key, 'MIIB');
    assert.deepEqual(others, same);

    const older = packageZip(); // the releases up to 3.9.0 have none
    assert.equal(withoutKey(older), older);
  });

  test('says so when the extension folder itself was zipped', () => {
    assert.throws(
      () => packageVersion(packageZip('3.7.0', 'extension/manifest.json')),
      /must be at the top level of the zip, but it is at extension\/manifest\.json/,
    );
  });

  test('rejects what is not a package', () => {
    assert.throws(() => packageVersion(Buffer.from('not a zip at all')), /not a readable ZIP/);
    assert.throws(() => packageVersion(zip([])), /contains no manifest\.json/);
    const noVersion = zip([{ name: 'manifest.json', data: Buffer.from('{"name":"x"}') }]);
    assert.throws(() => packageVersion(noVersion), /no valid "version"/);
    const broken = zip([{ name: 'manifest.json', data: Buffer.from('{oops') }]);
    assert.throws(() => packageVersion(broken), /not valid JSON/);
  });

  test('compares versions number by number', () => {
    assert.ok(compareVersions('3.10.0', '3.9.9') > 0);
    assert.ok(compareVersions('3.6', '3.6.1') < 0);
    assert.equal(compareVersions('3.7', '3.7.0.0'), 0);
  });
});

// ---- signing in ----------------------------------------------------------------------------------

describe('store upload: signing in', () => {
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

  test('the service account assertion is a correctly signed JWT for the store scope', () => {
    const now = Date.UTC(2026, 11, 23, 10, 0, 0);
    const [header, claims, signature] = serviceAccountAssertion(KEY, now).split('.');
    assert.deepEqual(decode(header), { alg: 'RS256', typ: 'JWT', kid: 'key-1' });
    assert.deepEqual(decode(claims), {
      iss: KEY.client_email,
      scope: 'https://www.googleapis.com/auth/chromewebstore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now / 1000,
      exp: now / 1000 + 600,
    });
    const verified = createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(publicKey, signature, 'base64url');
    assert.equal(verified, true);
    assert.equal(SCOPE, decode(claims).scope);
  });

  test('accepts the key file as it is or base64-encoded, and nothing else', () => {
    const text = JSON.stringify(KEY, null, 2);
    assert.equal(parseServiceAccountKey(text).client_email, KEY.client_email);
    assert.equal(
      parseServiceAccountKey(Buffer.from(text).toString('base64')).client_email,
      KEY.client_email,
    );
    for (const bad of ['', 'ya29.token', '{"type":"authorized_user"}', '{"client_email":"x"}']) {
      assert.throws(() => parseServiceAccountKey(bad), /not a service account key/);
    }
  });

  test('exchanges the key for a token at Google, and only there', async () => {
    const { store, log } = await run({
      env: { CWS_ACCESS_TOKEN: '', CWS_SERVICE_ACCOUNT_KEY: JSON.stringify(KEY) },
    });
    const [tokenRequest, ...others] = store.requests;
    assert.equal(tokenRequest.url, 'https://oauth2.googleapis.com/token');
    assert.equal(tokenRequest.method, 'POST');
    assert.equal(tokenRequest.headers['Content-Type'], 'application/x-www-form-urlencoded');
    const form = new URLSearchParams(tokenRequest.body);
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    assert.equal(form.get('assertion').split('.').length, 3);
    assert.ok(others.every(({ url }) => url.startsWith(`${API_ROOT}/`)));
    assert.ok(others.every(({ headers }) => headers.Authorization === `Bearer ${TOKEN}`));
    assert.match(log, /Signing in as the service account cws-publisher@bhml-tests/);
    assert.ok(!log.includes(TOKEN) && !log.includes('PRIVATE KEY'), 'no secret in the log');
  });

  test('a ready access token is used as it is', async () => {
    const { store } = await run();
    assert.ok(store.requests.every(({ url }) => url !== TOKEN_URL));
    assert.equal(store.requests[0].headers.Authorization, `Bearer ${TOKEN}`);
  });

  test('explains a key that Google refuses', async () => {
    const store = fakeStore({
      token: answer({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, 400),
    });
    const message = await failure({
      store,
      env: { CWS_ACCESS_TOKEN: '', CWS_SERVICE_ACCOUNT_KEY: JSON.stringify(KEY) },
    });
    assert.match(message, /did not accept the service account key \(Invalid JWT Signature\.\)/);
    assert.deepEqual(store.calls(), ['POST token'], 'the store is not contacted');
  });

  test('explains a key whose private key is unusable', async () => {
    const key = JSON.stringify({ ...KEY, private_key: 'not a key' });
    const message = await failure({
      env: { CWS_ACCESS_TOKEN: '', CWS_SERVICE_ACCOUNT_KEY: key },
    });
    assert.match(message, /"private_key" in CWS_SERVICE_ACCOUNT_KEY could not be used/);
  });
});

// ---- the release -----------------------------------------------------------------------------------

describe('store upload: releasing', () => {
  test('checks the status, uploads the zip and submits it for review', async () => {
    const zipFile = packageZip();
    const { result, store, log } = await run({ zipFile });

    assert.deepEqual(store.calls(), ['GET fetchStatus', 'POST upload', 'POST publish']);
    const [, upload, publish] = store.requests;
    assert.equal(upload.url, UPLOAD_URL);
    assert.deepEqual(Buffer.from(upload.body), zipFile, 'the zip is sent as the raw body');
    assert.deepEqual(Object.keys(upload.headers), ['Authorization']);
    assert.equal(publish.url, `${ITEM_URL}:publish`);
    assert.equal(publish.headers['Content-Type'], 'application/json');
    assert.equal(publish.body, '{}');

    assert.deepEqual(
      { outcome: result.outcome, version: result.version, state: result.state },
      { outcome: 'submitted', version: '3.7.0', state: 'PENDING_REVIEW' },
    );
    assert.match(result.summary, /Version 3\.7\.0 is submitted \(PENDING_REVIEW\)\. .*goes live/);
    assert.match(log, /In the store: 3\.6\.0 \(PUBLISHED\)/);
    assert.match(log, /Submitted: nothing waiting/);
  });

  test('the key in the manifest stays out of the upload', async () => {
    const zipFile = packageZip('3.7.0', 'manifest.json', { key: 'MIIB' });
    const { store } = await run({ zipFile });
    const { body } = store.requests.find(({ url }) => url === UPLOAD_URL);
    assert.deepEqual(Buffer.from(body), withoutKey(zipFile));
    assert.equal(packageVersion(Buffer.from(body)), '3.7.0');
  });

  test('a first automatic release works on an item that has never been published', async () => {
    const { result, log } = await run({ store: fakeStore({ status: { itemId: ITEM } }) });
    assert.equal(result.outcome, 'submitted');
    assert.match(log, /In the store: not published yet/);
  });

  test('"upload" stops before the submission', async () => {
    const { result, store } = await run({ env: { CWS_ACTION: 'upload' } });
    assert.deepEqual(store.calls(), ['GET fetchStatus', 'POST upload']);
    assert.equal(result.outcome, 'uploaded');
    assert.match(result.summary, /uploaded as a draft\. Submit it for review in the Developer/);
  });

  test('"status" only reads, and needs no package', async () => {
    const store = fakeStore({
      status: {
        publishedItemRevisionStatus: PUBLISHED('3.6.0'),
        submittedItemRevisionStatus: PENDING('3.7.0'),
      },
    });
    const { result } = await run({ store, argv: ['--action=status'], zipFile: null });
    assert.deepEqual(store.calls(), ['GET fetchStatus']);
    assert.equal(result.outcome, 'status');
    assert.equal(
      result.summary,
      'Store status: 3.6.0 (PUBLISHED); submitted: 3.7.0 (PENDING_REVIEW).',
    );
  });

  test('staged publishing is asked for in the request body', async () => {
    const { result, store } = await run({ env: { CWS_PUBLISH_TYPE: 'STAGED_PUBLISH' } });
    assert.equal(store.requests.at(-1).body, '{"publishType":"STAGED_PUBLISH"}');
    assert.match(result.summary, /will then be staged until you publish it/);
  });

  test('waits while the store is still processing the upload', async () => {
    const store = fakeStore({
      upload: { itemId: ITEM, uploadState: 'IN_PROGRESS' },
      status: [
        { publishedItemRevisionStatus: PUBLISHED('3.6.0') },
        { lastAsyncUploadState: 'IN_PROGRESS' },
        { lastAsyncUploadState: 'IN_PROGRESS' },
        { lastAsyncUploadState: 'SUCCEEDED' },
      ],
    });
    const { result, log } = await run({ store });
    assert.deepEqual(store.calls(), [
      'GET fetchStatus',
      'POST upload',
      'GET fetchStatus',
      'GET fetchStatus',
      'GET fetchStatus',
      'POST publish',
    ]);
    assert.equal(result.outcome, 'submitted');
    assert.match(log, /still processing the upload/);
  });

  test('also understands the "UPLOAD_IN_PROGRESS" spelling', async () => {
    const store = fakeStore({
      upload: { uploadState: 'UPLOAD_IN_PROGRESS' },
      status: [{}, { lastAsyncUploadState: 'SUCCEEDED' }],
    });
    assert.equal((await run({ store })).result.outcome, 'submitted');
  });

  test('does not submit a package the store could not process', async () => {
    const processingFailed = fakeStore({
      upload: { uploadState: 'IN_PROGRESS' },
      status: [{}, { lastAsyncUploadState: 'FAILED' }],
    });
    assert.match(await failure({ store: processingFailed }), /could not process the package/);
    assert.ok(!processingFailed.calls().includes('POST publish'));

    const refused = fakeStore({ upload: { uploadState: 'FAILED' } });
    assert.match(await failure({ store: refused }), /did not accept the package .*FAILED/);
    assert.ok(!refused.calls().includes('POST publish'));
  });

  test('gives up waiting after five minutes', async () => {
    const store = fakeStore({
      upload: { uploadState: 'IN_PROGRESS' },
      status: [{}, { lastAsyncUploadState: 'IN_PROGRESS' }],
    });
    assert.match(await failure({ store }), /did not finish processing the upload in time/);
    const polls = store.calls().filter((call) => call === 'GET fetchStatus').length - 1;
    assert.ok(polls >= 59 && polls <= 62, `${polls} polls`);
    assert.ok(!store.calls().includes('POST publish'));
  });

  test('refuses to continue when the store reports another version than the zip', async () => {
    const store = fakeStore({ upload: { crxVersion: '3.6.9', uploadState: 'SUCCEEDED' } });
    assert.match(
      await failure({ store }),
      /reports version 3\.6\.9 for the upload, expected 3\.7\.0/,
    );
    assert.ok(!store.calls().includes('POST publish'));
  });

  test('a rejected submission is a failure', async () => {
    const store = fakeStore({ publish: { state: 'REJECTED' } });
    assert.match(await failure({ store }), /ended in the state REJECTED/);
  });

  test('passes on warnings of the store', async () => {
    const store = fakeStore({
      publish: { state: 'PENDING_REVIEW', warningInfo: { warnings: [{ message: 'careful' }] } },
    });
    assert.match((await run({ store })).log, /! The store reported warnings: .*careful/);
  });
});

describe('store upload: running a release twice', () => {
  test('nothing is sent when the version is already live', async () => {
    const store = fakeStore({ status: { publishedItemRevisionStatus: PUBLISHED('3.7.0') } });
    const { result } = await run({ store });
    assert.deepEqual(store.calls(), ['GET fetchStatus']);
    assert.equal(result.outcome, 'alreadyPublished');
  });

  test('nothing is sent when the version is already waiting for review', async () => {
    const store = fakeStore({
      status: {
        publishedItemRevisionStatus: PUBLISHED('3.6.0'),
        submittedItemRevisionStatus: PENDING('3.7.0'),
      },
    });
    const { result } = await run({ store });
    assert.deepEqual(store.calls(), ['GET fetchStatus']);
    assert.equal(result.outcome, 'alreadySubmitted');
    assert.match(result.summary, /already submitted and waiting for review/);
  });

  test('a staged version is left for the dashboard', async () => {
    const staged = { ...PENDING('3.7.0'), state: 'STAGED' };
    const store = fakeStore({ status: { submittedItemRevisionStatus: staged } });
    const { result } = await run({ store });
    assert.deepEqual(store.calls(), ['GET fetchStatus']);
    assert.match(result.summary, /passed the review and is staged/);
  });

  test('a version that was rejected or cancelled can be sent again', async () => {
    for (const state of ['REJECTED', 'CANCELLED']) {
      const store = fakeStore({
        status: { submittedItemRevisionStatus: { ...PENDING('3.7.0'), state } },
      });
      assert.equal((await run({ store })).result.outcome, 'submitted', state);
    }
  });

  test('an older version than the store has is not uploaded', async () => {
    const store = fakeStore({
      status: {
        publishedItemRevisionStatus: PUBLISHED('3.6.0'),
        submittedItemRevisionStatus: PENDING('3.10.0'),
      },
    });
    const message = await failure({ store, zipFile: packageZip('3.9.0') });
    assert.match(message, /already has version 3\.10\.0; version 3\.9\.0 is older/);
    assert.deepEqual(store.calls(), ['GET fetchStatus']);
  });

  test('warns about a take-down or policy warning', async () => {
    const store = fakeStore({ status: { takenDown: true, warned: true } });
    const { log } = await run({ store, argv: ['--action=status'], zipFile: null });
    assert.match(log, /taken this item down/);
    assert.match(log, /policy warning/);
  });
});

describe('store upload: when the API says no', () => {
  test('missing access: says where it is granted', async () => {
    const store = fakeStore({
      status: refusal(403, 'PERMISSION_DENIED', 'The caller does not have permission'),
    });
    const message = await failure({ store });
    assert.match(message, /HTTP 403 PERMISSION_DENIED: The caller does not have permission/);
    assert.match(message, /service account added in the Developer Dashboard under "Account"/);
    assert.deepEqual(store.calls(), ['GET fetchStatus'], 'nothing is uploaded');
  });

  test('unknown item: explains that the API cannot create it', async () => {
    const store = fakeStore({
      status: refusal(404, 'NOT_FOUND', 'Requested entity was not found.'),
    });
    const message = await failure({ store });
    assert.match(message, /HTTP 404 NOT_FOUND/);
    assert.match(message, /first version is uploaded in the Developer Dashboard/);
  });

  test('a refused upload shows the reason the store gives', async () => {
    const store = fakeStore({
      upload: refusal(
        400,
        'INVALID_ARGUMENT',
        'Version must be greater than 3.7.0.',
        'BAD_VERSION',
      ),
    });
    const message = await failure({ store });
    assert.match(message, /The upload was refused: HTTP 400 INVALID_ARGUMENT: Version must be/);
    assert.match(message, /Reason: BAD_VERSION/);
    assert.ok(!store.calls().includes('POST publish'));
  });

  test('an expired token is named as such', async () => {
    const store = fakeStore({ status: refusal(401, 'UNAUTHENTICATED', 'Invalid Credentials') });
    assert.match(await failure({ store }), /access token was not accepted/);
  });

  test('an answer that is not JSON still produces a message', async () => {
    const store = fakeStore({ publish: new Response('<html>Bad Gateway</html>', { status: 502 }) });
    assert.equal(await failure({ store }), 'The submission was refused: HTTP 502');
  });

  test('a network failure is reported, not thrown as a crash', async () => {
    const store = fakeStore({ upload: new TypeError('fetch failed') });
    assert.equal(await failure({ store }), 'The upload failed: fetch failed.');
  });
});

// ---- the command ---------------------------------------------------------------------------------------

describe('store upload: the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bhml-publish-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const zipPath = join(dir, 'package.zip');
  writeFileSync(zipPath, packageZip());

  const command = async (options) => {
    const lines = [];
    const code = await main({ log: (line) => lines.push(line), sleep: async () => {}, ...options });
    return { code, output: lines.join('\n') };
  };

  test('without configuration it fails before any request', async () => {
    const store = fakeStore();
    const { code, output } = await command({ env: {}, argv: [zipPath], fetch: store.fetch });
    assert.equal(code, 1);
    assert.match(output, /✖ The store upload is not configured:/);
    assert.deepEqual(store.requests, []);
  });

  test('a missing zip is reported before any request', async () => {
    const store = fakeStore();
    const { code, output } = await command({
      env: ENV,
      argv: [join(dir, 'nope.zip')],
      fetch: store.fetch,
    });
    assert.equal(code, 1);
    assert.match(output, /nope\.zip does not exist; run "npm run build"/);
    assert.deepEqual(store.requests, []);
  });

  test('on success it prints the outcome and writes the workflow summary', async () => {
    const summary = join(dir, 'summary.md');
    writeFileSync(summary, '');
    const { code, output } = await command({
      env: { ...ENV, GITHUB_STEP_SUMMARY: summary },
      argv: [zipPath],
      fetch: fakeStore().fetch,
    });
    assert.equal(code, 0);
    assert.match(output, /^Chrome Web Store: package\.zip$/m);
    assert.match(output, /✔ Version 3\.7\.0 is submitted \(PENDING_REVIEW\)/);
    assert.match(
      readFileSync(summary, 'utf8'),
      /### Chrome Web Store\n\nVersion 3\.7\.0 is submitted/,
    );
  });

  test('on failure it exits with 1 and annotates the workflow run', async () => {
    const store = fakeStore({ status: refusal(403, 'PERMISSION_DENIED', 'No access (100% sure)') });
    const { code, output } = await command({
      env: { ...ENV, GITHUB_ACTIONS: 'true' },
      argv: [zipPath],
      fetch: store.fetch,
    });
    assert.equal(code, 1);
    assert.match(output, /^✖ Reading the item status was refused: HTTP 403/m);
    assert.match(
      output,
      /^::error title=Chrome Web Store::Reading the item status was refused: .*100%25 sure/m,
    );
  });

  test('a bug is not disguised as a store problem', async () => {
    const options = {
      env: { ...ENV, CWS_ACCESS_TOKEN: '', CWS_SERVICE_ACCOUNT_KEY: JSON.stringify(KEY) },
      argv: [zipPath],
      fetch: fakeStore().fetch,
      now: () => {
        throw new RangeError('clock broke');
      },
    };
    await assert.rejects(command(options), /clock broke/);
  });
});

describe('store upload: over real HTTP', () => {
  test('sends what the API documentation asks for', async () => {
    const seen = [];
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      seen.push({
        line: `${request.method} ${request.url}`,
        headers: request.headers,
        body: Buffer.concat(chunks),
      });
      const body = request.url.endsWith(':upload')
        ? { crxVersion: '3.7.0', uploadState: 'SUCCEEDED' }
        : request.url.endsWith(':publish')
          ? { state: 'PENDING_REVIEW' }
          : request.url === '/token'
            ? { access_token: TOKEN }
            : { publishedItemRevisionStatus: PUBLISHED('3.6.0') };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const local = `http://127.0.0.1:${server.address().port}`;
    // The script only ever talks to Google's hosts; this sends those requests to the test server.
    const redirected = (url, init) =>
      fetch(String(url).replace(TOKEN_URL, `${local}/token`).replace(API_ROOT, local), init);

    try {
      const zipFile = packageZip();
      const { result } = await run({
        zipFile,
        store: { fetch: redirected },
        env: { CWS_ACCESS_TOKEN: '', CWS_SERVICE_ACCOUNT_KEY: JSON.stringify(KEY) },
      });
      assert.equal(result.outcome, 'submitted');

      const item = `/v2/publishers/${PUBLISHER}/items/${ITEM}`;
      assert.deepEqual(
        seen.map(({ line }) => line),
        [
          'POST /token',
          `GET ${item}:fetchStatus`,
          `POST /upload${item}:upload`,
          `POST ${item}:publish`,
        ],
      );
      const [token, status, upload, publish] = seen;
      assert.equal(token.headers['content-type'], 'application/x-www-form-urlencoded');
      assert.equal(token.headers.authorization, undefined);
      for (const call of [status, upload, publish]) {
        assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
      }
      assert.deepEqual(upload.body, zipFile);
      assert.equal(upload.headers['content-length'], String(zipFile.length));
      assert.equal(upload.headers['content-type'], undefined, 'like curl -T: no content type');
      assert.equal(publish.headers['content-type'], 'application/json');
      assert.equal(publish.body.toString(), '{}');
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
