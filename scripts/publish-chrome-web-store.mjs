#!/usr/bin/env node
/*
 * Sends a packaged version of the extension to the Chrome Web Store: uploads
 * the zip, waits until the store has processed it and submits it for review.
 *
 * Uses the Chrome Web Store API v2 and nothing but Node itself, so that no
 * third-party code runs next to the store credentials.
 *
 *   node scripts/publish-chrome-web-store.mjs [--action=publish|upload|status] [file.zip]
 *
 * Configuration comes from the environment (in CI: repository variables and
 * secrets, see docs/PUBLISHING.md):
 *
 *   CWS_PUBLISHER_ID         publisher ID, shown in the Developer Dashboard under "Account"
 *   CWS_EXTENSION_ID         the item's 32-letter ID
 *   CWS_ACCESS_TOKEN         an OAuth 2.0 access token with the chromewebstore scope, or
 *   CWS_SERVICE_ACCOUNT_KEY  the JSON key of the service account that was added in the
 *                            Developer Dashboard (also accepted base64-encoded)
 *   CWS_ACTION               publish (default): upload and submit for review
 *                            upload: upload only; submit it in the dashboard yourself
 *                            status: only report the item's state (tests the set-up)
 *   CWS_PUBLISH_TYPE         DEFAULT_PUBLISH (default): goes live once the review has passed
 *                            STAGED_PUBLISH: waits after the review until you publish it
 *
 * What the API cannot do: create the item (the first version is uploaded in
 * the dashboard), edit the store listing, or change the visibility.
 * https://developer.chrome.com/docs/webstore/using-api
 */

import { createSign } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { zip as createZip } from './lib/zip.mjs';

export const API_ROOT = 'https://chromewebstore.googleapis.com';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ACTIONS = ['publish', 'upload', 'status'];
const PUBLISH_TYPES = ['DEFAULT_PUBLISH', 'STAGED_PUBLISH'];

const REQUEST_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 5 * 60_000;
const ASSERTION_LIFETIME_S = 600;

/** A failure with a message that is meant for the person running the release. */
export class StoreError extends Error {
  name = 'StoreError';
}

// ---- configuration ---------------------------------------------------------------------

/**
 * @param {Record<string, string | undefined>} env
 * @param {string[]} argv arguments after the script name
 */
export const readConfig = (env, argv = []) => {
  const value = (name) => (env[name] ?? '').trim();
  const flags = argv.filter((arg) => arg.startsWith('--'));
  const files = argv.filter((arg) => !arg.startsWith('--'));
  const problems = [];

  let action = value('CWS_ACTION') || 'publish';
  for (const flag of flags) {
    const match = /^--action=(.+)$/.exec(flag);
    if (match) action = match[1];
    else problems.push(`Unknown option ${flag}.`);
  }
  if (!ACTIONS.includes(action)) {
    problems.push(`Unknown action "${action}"; use one of: ${ACTIONS.join(', ')}.`);
  }
  if (files.length > 1) problems.push('Give at most one zip file.');

  const publisherId = value('CWS_PUBLISHER_ID');
  if (!publisherId) {
    problems.push('CWS_PUBLISHER_ID is not set (Developer Dashboard → Account → Publisher ID).');
  }
  const extensionId = value('CWS_EXTENSION_ID');
  if (!/^[a-p]{32}$/.test(extensionId)) {
    problems.push(
      extensionId
        ? 'CWS_EXTENSION_ID is not an item ID: expected 32 letters from a to p.'
        : 'CWS_EXTENSION_ID is not set (the 32-letter ID of the item in the store).',
    );
  }
  const publishType = value('CWS_PUBLISH_TYPE') || PUBLISH_TYPES[0];
  if (!PUBLISH_TYPES.includes(publishType)) {
    problems.push(`CWS_PUBLISH_TYPE must be one of: ${PUBLISH_TYPES.join(', ')}.`);
  }
  const accessToken = value('CWS_ACCESS_TOKEN');
  const serviceAccountKey = value('CWS_SERVICE_ACCOUNT_KEY');
  if (!accessToken && !serviceAccountKey) {
    problems.push(
      'No credentials: set CWS_ACCESS_TOKEN (an access token with the chromewebstore scope) ' +
        'or CWS_SERVICE_ACCOUNT_KEY (the JSON key of the service account).',
    );
  }

  if (problems.length > 0) {
    throw new StoreError(`The store upload is not configured:\n  - ${problems.join('\n  - ')}`);
  }
  return {
    action,
    publishType,
    publisherId,
    extensionId,
    accessToken,
    serviceAccountKey,
    file: files[0] ?? null,
  };
};

// ---- the package --------------------------------------------------------------------------

/**
 * Reads a ZIP archive's table of contents (its central directory).
 * @param {Buffer} zip
 * @returns {{name: string, read: () => Buffer}[]}
 */
export const zipEntries = (zip) => {
  const damaged = () => new StoreError('The package is not a readable ZIP archive.');
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length) throw damaged();
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);

  const entries = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== 0x02014b50) throw damaged();
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localHeader = zip.readUInt32LE(offset + 42);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.push({
      name,
      read: () => {
        if (localHeader + 30 > zip.length) throw damaged();
        const start =
          localHeader +
          30 +
          zip.readUInt16LE(localHeader + 26) +
          zip.readUInt16LE(localHeader + 28);
        const data = zip.subarray(start, start + compressedSize);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return inflateRawSync(data);
        throw new StoreError(`${name} in the package uses an unsupported compression.`);
      },
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

/**
 * The version of the extension inside a store package.
 * @param {Buffer} zip
 */
export const packageVersion = (zip) => {
  const entries = zipEntries(zip);
  const manifest = entries.find(({ name }) => name === 'manifest.json');
  if (!manifest) {
    const nested = entries.find(({ name }) => name.endsWith('/manifest.json'));
    throw new StoreError(
      nested
        ? `manifest.json must be at the top level of the zip, but it is at ${nested.name}. ` +
            'Zip the contents of the extension folder, not the folder (npm run build does).'
        : 'The package contains no manifest.json.',
    );
  }
  let version;
  try {
    ({ version } = JSON.parse(manifest.read().toString('utf8')));
  } catch {
    throw new StoreError('manifest.json in the package is not valid JSON.');
  }
  if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) {
    throw new StoreError('manifest.json in the package has no valid "version".');
  }
  return version;
};

/**
 * The package as the store takes it. The manifest contains the item's public key, so that copies
 * installed by hand get the same ID as the version from the store. The store knows the key and
 * refuses a manifest that has it.
 * @param {Buffer} zip
 */
export const withoutKey = (zip) => {
  const entries = zipEntries(zip).map(({ name, read }) => ({ name, data: read() }));
  const manifest = entries.find(({ name }) => name === 'manifest.json');
  const content = JSON.parse(manifest.data.toString('utf8'));
  if (!Object.hasOwn(content, 'key')) return zip;
  delete content.key;
  manifest.data = Buffer.from(`${JSON.stringify(content, null, 2)}\n`);
  return createZip(entries);
};

/** Compares two dotted version numbers the way Chrome does; negative when a < b. */
export const compareVersions = (a, b) => {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

// ---- signing in --------------------------------------------------------------------------

/** Accepts the key file's content as it is, or base64-encoded. */
export const parseServiceAccountKey = (text) => {
  const invalid = () =>
    new StoreError(
      'CWS_SERVICE_ACCOUNT_KEY is not a service account key: expected the content of the ' +
        'JSON key file (with "client_email" and "private_key").',
    );
  const raw = text.trim();
  let key;
  try {
    key = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (typeof key?.client_email !== 'string' || typeof key?.private_key !== 'string') {
    throw invalid();
  }
  return key;
};

const base64url = (value) => Buffer.from(value).toString('base64url');

/**
 * The signed statement ("JWT") with which a service account asks for an access token.
 * https://developers.google.com/identity/protocols/oauth2/service-account#httprest
 */
export const serviceAccountAssertion = (key, nowMs) => {
  const issuedAt = Math.floor(nowMs / 1000);
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(key.private_key_id && { kid: key.private_key_id }),
  };
  const claims = {
    iss: key.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + ASSERTION_LIFETIME_S,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  let signature;
  try {
    signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
  } catch {
    throw new StoreError('The "private_key" in CWS_SERVICE_ACCOUNT_KEY could not be used.');
  }
  return `${unsigned}.${signature}`;
};

const readJson = async (response) => {
  try {
    return JSON.parse(await response.text());
  } catch {
    return null;
  }
};

/** A network failure, told apart from an answer of the API. */
const request = async (fetch, url, init, what) => {
  try {
    return await fetch(url, init);
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? 'no answer in time' : (error?.message ?? error);
    throw new StoreError(`${what} failed: ${reason}.`);
  }
};

/**
 * @param {ReturnType<typeof readConfig>} config
 * @param {{fetch: typeof fetch, now: () => number, log: (line: string) => void}} tools
 * @returns {Promise<string>} an access token for the Chrome Web Store API
 */
export const getAccessToken = async (config, { fetch, now, log }) => {
  if (config.accessToken) {
    log('• Using the access token from CWS_ACCESS_TOKEN');
    return config.accessToken;
  }
  const key = parseServiceAccountKey(config.serviceAccountKey);
  log(`• Signing in as the service account ${key.client_email}`);
  const response = await request(
    fetch,
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: serviceAccountAssertion(key, now()),
      }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    'Signing in to Google',
  );
  const body = await readJson(response);
  if (!response.ok || typeof body?.access_token !== 'string') {
    const reason = body?.error_description ?? body?.error ?? `HTTP ${response.status}`;
    throw new StoreError(
      `Google did not accept the service account key (${reason}). ` +
        'Was the key deleted or the service account disabled?',
    );
  }
  return body.access_token;
};

// ---- the API -----------------------------------------------------------------------------------

const HINTS = {
  401: 'The access token was not accepted. Check the credentials.',
  403:
    'Is the service account added in the Developer Dashboard under "Account", and is the ' +
    'Chrome Web Store API enabled in its Google Cloud project?',
  404:
    'Check CWS_PUBLISHER_ID and CWS_EXTENSION_ID. The item must already exist: the API ' +
    'cannot create it, so the first version is uploaded in the Developer Dashboard.',
};

/** Turns an error answer of the API into a readable message. */
const apiError = async (response, what) => {
  const { error } = (await readJson(response)) ?? {};
  const reasons = (error?.details ?? []).map((detail) => detail?.reason).filter(Boolean);
  const lines = [
    `${what} was refused: HTTP ${response.status}${error?.status ? ` ${error.status}` : ''}` +
      (error?.message ? `: ${error.message}` : ''),
    reasons.length > 0 ? `Reason: ${reasons.join(', ')}` : null,
    HINTS[response.status] ?? null,
  ];
  return new StoreError(lines.filter(Boolean).join('\n  '));
};

/**
 * @param {{publisherId: string, extensionId: string}} item
 * @param {string} token
 * @param {typeof fetch} fetch
 */
export const createClient = (item, token, fetch) => {
  const name = `publishers/${encodeURIComponent(item.publisherId)}/items/${encodeURIComponent(item.extensionId)}`;
  const authorization = { Authorization: `Bearer ${token}` };

  const call = async (what, url, init, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const response = await request(
      fetch,
      url,
      {
        ...init,
        headers: { ...authorization, ...init.headers },
        signal: AbortSignal.timeout(timeoutMs),
      },
      what,
    );
    if (!response.ok) throw await apiError(response, what);
    return (await readJson(response)) ?? {};
  };

  return {
    /** State of the published version and of a version waiting for review. */
    fetchStatus: () =>
      call('Reading the item status', `${API_ROOT}/v2/${name}:fetchStatus`, { method: 'GET' }),

    /** Uploads a new package (the raw zip) as the item's draft. */
    upload: (zip) =>
      call(
        'The upload',
        `${API_ROOT}/upload/v2/${name}:upload`,
        { method: 'POST', body: zip },
        UPLOAD_TIMEOUT_MS,
      ),

    /** Submits the uploaded draft for review. */
    publish: (publishType) =>
      call('The submission', `${API_ROOT}/v2/${name}:publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(publishType === PUBLISH_TYPES[0] ? {} : { publishType }),
      }),
  };
};

/** "3.6.0 (PUBLISHED)" for one of the two revisions in a status answer, or null. */
const describeRevision = (revision) => {
  if (!revision) return null;
  const versions = (revision.distributionChannels ?? [])
    .map((channel) => channel?.crxVersion)
    .filter(Boolean);
  return {
    versions,
    state: revision.state ?? 'state unknown',
    text: `${versions.join(', ') || 'unknown version'} (${revision.state ?? 'state unknown'})`,
  };
};

const isInProgress = (state) => typeof state === 'string' && state.endsWith('IN_PROGRESS');

/** Polls until the store has finished processing an upload. */
const waitForUpload = async (client, { sleep, now, log }) => {
  const deadline = now() + POLL_TIMEOUT_MS;
  log('• The store is still processing the upload; waiting');
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const { lastAsyncUploadState: state } = await client.fetchStatus();
    if (state === 'SUCCEEDED') return;
    if (state === 'FAILED') {
      throw new StoreError(
        'The store could not process the package. The Developer Dashboard shows the reason.',
      );
    }
    if (now() > deadline) {
      throw new StoreError(
        `The store did not finish processing the upload in time (last state: ${state ?? 'none'}). ` +
          'Check the Developer Dashboard, then run the release again.',
      );
    }
  }
};

// ---- the release ---------------------------------------------------------------------------------

/**
 * @param {object} options
 * @param {ReturnType<typeof readConfig>} options.config
 * @param {Buffer | null} options.zip the package; not needed for the "status" action
 * @param {typeof fetch} options.fetch
 * @param {(line: string) => void} [options.log]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {() => number} [options.now]
 * @returns {Promise<{outcome: 'status' | 'alreadyPublished' | 'alreadySubmitted' | 'uploaded' |
 *                    'submitted', version: string | null, state: string | null, summary: string}>}
 */
export const release = async ({
  config,
  zip,
  fetch,
  log = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}) => {
  const version = zip ? packageVersion(zip) : null;
  const token = await getAccessToken(config, { fetch, now, log });
  const client = createClient(config, token, fetch);

  const status = await client.fetchStatus();
  const published = describeRevision(status.publishedItemRevisionStatus);
  const submitted = describeRevision(status.submittedItemRevisionStatus);
  log(`• In the store: ${published ? published.text : 'not published yet'}`);
  log(`• Submitted: ${submitted ? submitted.text : 'nothing waiting'}`);
  if (status.takenDown) log('! The store has taken this item down; see the Developer Dashboard.');
  if (status.warned) log('! The item has a policy warning; see the Developer Dashboard.');

  const done = (outcome, state, summary) => ({ outcome, version, state, summary });
  if (config.action === 'status') {
    return done(
      'status',
      submitted?.state ?? published?.state ?? null,
      `Store status: ${published ? published.text : 'not published yet'}; ` +
        `submitted: ${submitted ? submitted.text : 'nothing waiting'}.`,
    );
  }

  // Running a release twice must not fail the second time.
  if (published?.versions.includes(version)) {
    return done(
      'alreadyPublished',
      published.state,
      `Version ${version} is already in the store (${published.state}); nothing to do.`,
    );
  }
  if (
    submitted?.versions.includes(version) &&
    ['PENDING_REVIEW', 'STAGED'].includes(submitted.state)
  ) {
    return done(
      'alreadySubmitted',
      submitted.state,
      submitted.state === 'STAGED'
        ? `Version ${version} has passed the review and is staged; publish it in the Developer Dashboard.`
        : `Version ${version} is already submitted and waiting for review; nothing to do.`,
    );
  }
  const newest = [...(published?.versions ?? []), ...(submitted?.versions ?? [])]
    .sort(compareVersions)
    .at(-1);
  if (newest && compareVersions(version, newest) < 0) {
    throw new StoreError(
      `The store already has version ${newest}; version ${version} is older and would be refused.`,
    );
  }

  log(`• Uploading version ${version} (${(zip.length / 1024).toFixed(1)} kB)`);
  const uploaded = await client.upload(withoutKey(zip));
  if (isInProgress(uploaded.uploadState)) {
    await waitForUpload(client, { sleep, now, log });
  } else if (uploaded.uploadState !== 'SUCCEEDED') {
    throw new StoreError(
      `The store did not accept the package (upload state: ${uploaded.uploadState ?? 'none'}). ` +
        'The Developer Dashboard shows the reason.',
    );
  }
  if (uploaded.crxVersion && uploaded.crxVersion !== version) {
    throw new StoreError(
      `The store reports version ${uploaded.crxVersion} for the upload, expected ${version}.`,
    );
  }
  log('• Upload accepted');

  if (config.action === 'upload') {
    return done(
      'uploaded',
      null,
      `Version ${version} is uploaded as a draft. Submit it for review in the Developer Dashboard.`,
    );
  }

  const submission = await client.publish(config.publishType);
  const warnings = JSON.stringify(submission.warningInfo ?? {});
  if (warnings !== '{}') log(`! The store reported warnings: ${warnings}`);
  if (['REJECTED', 'CANCELLED'].includes(submission.state)) {
    throw new StoreError(
      `The submission ended in the state ${submission.state}. See the Developer Dashboard.`,
    );
  }
  const whatNext = {
    PENDING_REVIEW:
      config.publishType === 'STAGED_PUBLISH'
        ? 'It is waiting for review and will then be staged until you publish it.'
        : 'It is waiting for review and goes live automatically once it has passed.',
    STAGED: 'It is staged; publish it in the Developer Dashboard when you are ready.',
    PUBLISHED: 'It is live.',
    PUBLISHED_TO_TESTERS: 'It is live for the trusted testers.',
  };
  return done(
    'submitted',
    submission.state ?? null,
    `Version ${version} is submitted (${submission.state ?? 'state unknown'}). ` +
      (whatNext[submission.state] ?? 'See the Developer Dashboard for its progress.'),
  );
};

// ---- command line -----------------------------------------------------------------------------------

/** The zip to send: the one named on the command line, else the build of the current version. */
const packagePath = (file) => {
  if (file) return file;
  const { version } = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8'));
  return join(ROOT, 'dist', `better-hofmann-menuelounge-extension-v${version}.zip`);
};

export const main = async ({
  env = process.env,
  argv = process.argv.slice(2),
  fetch = globalThis.fetch,
  log = console.log,
  ...tools
} = {}) => {
  try {
    const config = readConfig(env, argv);
    let zip = null;
    if (config.action !== 'status') {
      const path = packagePath(config.file);
      if (!existsSync(path)) {
        throw new StoreError(
          `${relative(process.cwd(), path)} does not exist; run "npm run build".`,
        );
      }
      zip = readFileSync(path);
      log(`Chrome Web Store: ${basename(path)}`);
    } else {
      log('Chrome Web Store: status');
    }

    const result = await release({ config, zip, fetch, log, ...tools });
    log(`✔ ${result.summary}`);
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `### Chrome Web Store\n\n${result.summary}\n`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    log(`✖ ${error.message}`);
    if (env.GITHUB_ACTIONS) {
      // Shown as an annotation on the workflow run ("%" has to be escaped in such commands).
      const [firstLine] = error.message.split('\n');
      log(`::error title=Chrome Web Store::${firstLine.replaceAll('%', '%25')}`);
    }
    return 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
