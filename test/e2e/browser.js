/*
 * Launches Chrome with the unpacked extension loaded and menuelounge.com mapped
 * to the local mock site. If the extension is the package for Firefox, launches
 * Firefox instead.
 *
 * Needs a Chrome that still honours --load-extension: "Chrome for Testing" or
 * Chromium (branded Chrome 137+ ignores the flag). Point CHROME_PATH at it, or
 * install one with `npx @puppeteer/browsers install chrome@stable`. Firefox is
 * found through FIREFOX_PATH.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import puppeteer from 'puppeteer-core';

/** The folder to load; set BHML_EXTENSION_DIR to test an unzipped build instead. */
export const EXTENSION_DIR =
  process.env.BHML_EXTENSION_DIR ?? fileURLToPath(new URL('../../extension', import.meta.url));
export const SITE = 'https://menuelounge.com';

const { browser_specific_settings: forFirefox } = JSON.parse(
  readFileSync(join(EXTENSION_DIR, 'manifest.json'), 'utf8'),
);
export const IS_FIREFOX = forFirefox !== undefined;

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

const CANDIDATES = IS_FIREFOX
  ? [process.env.FIREFOX_PATH, '/usr/bin/firefox']
  : [
      process.env.CHROME_PATH,
      process.env.PUPPETEER_EXECUTABLE_PATH,
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ];

export const findBrowser = () => CANDIDATES.find((path) => path && existsSync(path)) ?? null;
/** Why no test can run here, or false. */
export const skip = findBrowser() ? false : 'no browser found (set CHROME_PATH or FIREFOX_PATH)';
export const skipInFirefox = skip || (IS_FIREFOX && 'only possible with Chrome');

const launchFirefox = async (sitePort, downloads) => {
  const host = '11111111-1111-4111-8111-111111111111'; // else every installation gets another one
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findBrowser(),
    headless: true,
    acceptInsecureCerts: true,
    defaultViewport: { width: 1366, height: 900 },
    protocolTimeout: 30000,
    // Otherwise, the tests are not allowed to open the extension's pages.
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: {
      'extensions.webextensions.uuids': JSON.stringify({ [forFirefox.gecko.id]: host }),
      // Every address leads to the mock site, which only listens to its own name.
      'network.proxy.type': 0,
      'network.dns.forceResolve': '127.0.0.1',
      'network.socket.forcePort': `443=${sitePort}`,
      'alerts.useSystemBackend': false, // a CI machine has nothing to show notifications with
      'browser.download.folderList': 2, // the folder in the next line
      'browser.download.dir': downloads,
    },
  });
  await browser.installExtension(EXTENSION_DIR);

  /** Two things that Puppeteer cannot do with the extension's pages in Firefox. */
  const adapt = (page) =>
    Object.assign(page, {
      // Firefox does not tell it that they have loaded.
      goto: async (url, options) => {
        if (!url.startsWith('moz-extension:')) return page.mainFrame().goto(url, options);
        await page.mainFrame().goto(url, { waitUntil: [] });
        return page.waitForFunction(() => document.readyState === 'complete');
      },
      // They do not let Puppeteer's own version of this run (CSP).
      waitForFunction: async (condition, options, ...args) => {
        for (const start = Date.now(); Date.now() - start < 30000;) {
          const handle = await page.evaluateHandle(condition, ...args).catch(() => null);
          if (await handle?.evaluate((value) => Boolean(value))) return handle;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(`waited in vain for ${condition}`);
      },
    });
  const [pages, newPage] = [browser.pages.bind(browser), browser.newPage.bind(browser)];
  const [firstPage] = await pages();
  browser.pages = async () => (await pages()).map(adapt);
  browser.newPage = async () => {
    for (let attempt = 1; ; attempt++) {
      // A notification is a window, too. If it is in front, there is no place for a new tab.
      await firstPage.bringToFront();
      try {
        return adapt(await newPage());
      } catch (error) {
        if (attempt === 5) throw error;
      }
    }
  };
  return {
    browser,
    popupUrl: `moz-extension://${host}/popup/popup.html`,
    downloads,
    close: async () => {
      await browser.close();
      rmSync(downloads, { recursive: true, force: true });
    },
  };
};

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
  const downloads = mkdtempSync(join(tmpdir(), 'bhml-downloads-'));
  if (IS_FIREFOX) return launchFirefox(sitePort, downloads);
  const executablePath = findBrowser();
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
  const session = await browser.target().createCDPSession();
  await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

  return {
    browser,
    popupUrl: new URL('/popup/popup.html', workerTarget.url()).href,
    downloads,
    close: async () => {
      await browser.close();
      rmSync(downloads, { recursive: true, force: true });
      if (!keptProfile) rmSync(profile, { recursive: true, force: true });
    },
  };
};
