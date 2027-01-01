#!/usr/bin/env node
/*
 * Submits a packaged version to addons.mozilla.org, as publish-chrome-web-store.mjs does to the
 * Chrome Web Store. Here, too, no third-party code runs next to the store credentials.
 *
 *   node scripts/publish-firefox-add-ons.mjs <file.zip>
 *   node scripts/publish-firefox-add-ons.mjs --status     only shows what is there
 *
 * Environment (in CI: a repository variable and a secret, see docs/PUBLISHING.md):
 *
 *   AMO_API_KEY      the "JWT issuer" and
 *   AMO_API_SECRET   the "JWT secret" from https://addons.mozilla.org/developers/addon/api/key/
 *
 * The first version is submitted by hand. Later ones keep its listing and licence, but not the
 * notes for the reviewers, so these are sent with every version.
 * https://mozilla.github.io/addons-server/topics/api/addons.html
 */

import { createHmac, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIREFOX_ID } from './lib/firefox-manifest.mjs';
import { StoreError, packageVersion } from './publish-chrome-web-store.mjs';

export const API_ROOT = 'https://addons.mozilla.org/api/v5/addons/';

const TITLE = 'addons.mozilla.org';
const LISTING = new URL('../docs/store/listing-firefox.md', import.meta.url);
const REQUEST_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 5 * 60_000;
const TOKEN_LIFETIME_S = 300; // the longest that Mozilla accepts

const STATES = {
  public: 'approved',
  unreviewed: 'waiting for review',
  disabled: 'rejected or disabled',
};
const HINTS = {
  401: 'Check AMO_API_KEY and AMO_API_SECRET.',
  403: 'Do the credentials belong to the account of the extension?',
  404: 'The first version has to be submitted by hand in the Developer Hub.',
};

/** The text for the reviewers, which is in the listing's document. */
export const reviewerNotes = () =>
  /^## Notes for reviewers\n[^]*?```\n([^]+?)\n```/m.exec(readFileSync(LISTING, 'utf8'))[1];

/** The signed statement ("JWT") that goes with every request. */
export const authorization = ({ key, secret }, nowMs) => {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(nowMs / 1000);
  const claims = { iss: key, jti: randomUUID(), iat, exp: iat + TOKEN_LIFETIME_S };
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
  return `JWT ${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
};

/**
 * @param {object} options
 * @param {{key: string, secret: string}} options.credentials
 * @param {File | null} options.file the package; without one, nothing is submitted
 * @param {typeof fetch} options.fetch
 * @param {(line: string) => void} [options.log]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {() => number} [options.now]
 * @returns {Promise<string>} the outcome in a sentence
 */
export const release = async ({
  credentials,
  file,
  fetch,
  log = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}) => {
  const call = async (what, method, path, body) => {
    const failed = (reason) => new StoreError(`${what} failed: ${reason}`);
    let response;
    let text;
    try {
      response = await fetch(new URL(path, API_ROOT), {
        method,
        headers: {
          Authorization: authorization(credentials, now()),
          ...(typeof body === 'string' && { 'Content-Type': 'application/json' }),
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw failed(error.message);
    }
    let answer = {};
    try {
      answer = JSON.parse(text);
      if (response.ok) return answer;
    } catch {
      answer.detail = 'the answer is not JSON';
    }
    const reason = `HTTP ${response.status}: ${answer?.detail ?? text}`;
    throw failed([reason, HINTS[response.status]].filter(Boolean).join('\n  '));
  };
  const describe = (entry) =>
    `${entry.version} (${STATES[entry.file.status] ?? entry.file.status})`;

  const versions = `addon/${FIREFOX_ID}/versions/`;
  const { results } = await call(
    'Reading the versions',
    'GET',
    `${versions}?filter=all_without_unlisted`,
  );
  const status = `Newest version in the store: ${results[0] ? describe(results[0]) : 'none'}.`;
  if (!file) return status;
  log(`• ${status}`);

  const version = packageVersion(Buffer.from(await file.arrayBuffer()));
  const existing = results.find((entry) => entry.version === version);
  if (existing) return `Version ${describe(existing)} is already in the store; nothing to do.`;

  log(`• Uploading version ${version}`);
  const form = new FormData();
  form.set('channel', 'listed');
  form.set('upload', file);
  let upload = await call('The upload', 'POST', 'upload/', form);
  const deadline = now() + POLL_TIMEOUT_MS;
  while (!upload.processed) {
    if (now() > deadline) {
      throw new StoreError('Mozilla did not finish checking the package in time. Try again later.');
    }
    await sleep(POLL_INTERVAL_MS);
    upload = await call("Reading the check's result", 'GET', `upload/${upload.uuid}/`);
  }
  if (!upload.valid) {
    const errors = (upload.validation?.messages ?? []).filter(({ type }) => type === 'error');
    const reasons = errors.map(({ message }) => `\n  - ${message}`).join('');
    throw new StoreError(`Mozilla's check did not accept the package.${reasons}`);
  }

  log('• Submitting it');
  const submission = { upload: upload.uuid, approval_notes: reviewerNotes() };
  await call('The submission', 'POST', versions, JSON.stringify(submission));
  return `Version ${version} is submitted. It goes live automatically once Mozilla has approved it.`;
};

export const main = async ({
  env = process.env,
  argv = process.argv.slice(2),
  fetch = globalThis.fetch,
  log = console.log,
  ...tools
} = {}) => {
  try {
    const credentials = { key: env.AMO_API_KEY?.trim(), secret: env.AMO_API_SECRET?.trim() };
    if (!credentials.key || !credentials.secret) {
      throw new StoreError('AMO_API_KEY and AMO_API_SECRET have to be set.');
    }
    const [path] = argv;
    if (argv.length !== 1) throw new StoreError('Name one zip file, or use --status.');
    let file = null;
    if (path !== '--status') {
      if (!existsSync(path)) throw new StoreError(`There is no package for Firefox: ${path}`);
      file = new File([readFileSync(path)], basename(path), { type: 'application/zip' });
    }
    log(`${TITLE}: ${file?.name ?? 'status'}`);
    const summary = await release({ credentials, file, fetch, log, ...tools });
    log(`✔ ${summary}`);
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${TITLE}\n\n${summary}\n`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    log(`✖ ${error.message}`);
    if (env.GITHUB_ACTIONS) {
      const [firstLine] = error.message.split('\n');
      log(`::error title=${TITLE}::${firstLine.replaceAll('%', '%25')}`);
    }
    return 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
