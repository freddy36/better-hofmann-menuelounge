/*
 * Launches Chrome with the unpacked extension loaded and menuelounge.com mapped
 * to the local mock site.
 *
 * Needs a Chrome that still honours --load-extension: "Chrome for Testing" or
 * Chromium (branded Chrome 137+ ignores the flag). Point CHROME_PATH at it, or
 * install one with `npx @puppeteer/browsers install chrome@stable`.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import puppeteer from 'puppeteer-core';

/** The folder to load; set BHML_EXTENSION_DIR to test an unzipped build instead. */
export const EXTENSION_DIR =
  process.env.BHML_EXTENSION_DIR ?? fileURLToPath(new URL('../../extension', import.meta.url));
export const SITE = 'https://menuelounge.com';

/**
 * The tests always run at noon: in a time zone in which it is twelve-something
 * right now. Reminders depend on the time of day, turn urgent half an hour
 * before a deadline, and end with the day; so at the real time, the tests would
 * fail in the last half hour before midnight.
 *
 * Node takes the zone from the environment, and so does the Chrome started below
 * (except on Windows, where it is left alone). "Etc/GMT-3" is three hours AHEAD of UTC.
 */
if (process.platform !== 'win32') {
  const hoursAhead = 12 - new Date().getUTCHours();
  process.env.TZ = `Etc/GMT${hoursAhead > 0 ? '-' : '+'}${Math.abs(hoursAhead)}`;
}

const CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export const findChrome = () => CANDIDATES.find((path) => path && existsSync(path)) ?? null;

/**
 * @param {number} sitePort port of the mock site
 * @param {object} [options]
 * @param {string} [options.language] the browser's own language, e.g. "en_US"
 * @param {string} [options.dir] the extension's folder
 * @param {string} [options.profile] a profile to be used for several starts, as in real life;
 *   whoever passes it deletes it
 * @param {string} [options.account] plays the account the user is signed in to: a file in which
 *   Chrome's own sync keeps what it would otherwise send to Google (its "local sync backend").
 *   Browsers that share one sync with each other, but have to run one after the other.
 */
export const launchWithExtension = async (
  sitePort,
  { language = 'de_DE', dir = EXTENSION_DIR, profile: keptProfile, account } = {},
) => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('No Chrome found; set CHROME_PATH.');
  const profile = keptProfile ?? mkdtempSync(join(tmpdir(), 'bhml-profile-'));

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    pipe: true, // required for loading unpacked extensions
    // A list installs the extension afresh, which a second start must not do.
    enableExtensions: keptProfile ? true : [dir],
    userDataDir: profile,
    ignoreDefaultArgs: account ? ['--disable-sync'] : [],
    defaultViewport: { width: 1366, height: 900 },
    protocolTimeout: 30000,
    // On Linux the UI language comes from the environment, not from --lang.
    env: { ...process.env, LANGUAGE: language, LANG: `${language}.UTF-8` },
    args: [
      '--no-sandbox',
      '--no-proxy-server',
      '--ignore-certificate-errors',
      `--host-rules=MAP menuelounge.com 127.0.0.1:${sitePort}`,
      `--lang=${language.replace('_', '-')}`,
      ...(keptProfile ? [`--load-extension=${dir}`] : []),
      ...(account ? ['--enable-local-sync-backend', `--local-sync-backend-dir=${account}`] : []),
    ],
  });

  const workerTarget = await browser.waitForTarget(
    (target) => target.type() === 'service_worker' && target.url().endsWith('/background.js'),
    { timeout: 15000 },
  );
  const extensionId = new URL(workerTarget.url()).host;

  return {
    browser,
    extensionId,
    popupUrl: `chrome-extension://${extensionId}/popup/popup.html`,
    close: async () => {
      await browser.close();
      if (!keptProfile) rmSync(profile, { recursive: true, force: true });
    },
  };
};
