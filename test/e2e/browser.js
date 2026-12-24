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
 */
export const launchWithExtension = async (sitePort) => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('No Chrome found; set CHROME_PATH.');
  const profile = mkdtempSync(join(tmpdir(), 'bhml-profile-'));

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    pipe: true, // required for loading unpacked extensions
    enableExtensions: [EXTENSION_DIR],
    userDataDir: profile,
    defaultViewport: { width: 1366, height: 900 },
    protocolTimeout: 30000,
    // A German browser. On Linux the UI language comes from the environment, not --lang.
    env: { ...process.env, LANGUAGE: 'de_DE', LANG: 'de_DE.UTF-8' },
    args: [
      '--no-sandbox',
      '--no-proxy-server',
      '--ignore-certificate-errors',
      `--host-rules=MAP menuelounge.com 127.0.0.1:${sitePort}`,
      '--lang=de-DE',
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
      rmSync(profile, { recursive: true, force: true });
    },
  };
};
