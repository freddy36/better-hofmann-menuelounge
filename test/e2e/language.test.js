/*
 * End-to-end tests in a browser that speaks English: the extension has to
 * follow the language of the site, also right after an update.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { EXTENSION_DIR, SITE, findChrome, launchWithExtension } from './browser.js';
import { startMockSite } from './mock-site.js';

const GERMAN = '/de_DE/Betriebsverpflegung/c/10000';
const ENGLISH = '/en_DE/Business-Catering/c/10000';
const skip = findChrome() ? false : 'no Chrome found (set CHROME_PATH)';

/** The texts of the extension's two kinds of buttons on a page of the site. */
const buttonsOn = async (browser, path) => {
  const page = await browser.newPage();
  try {
    await page.goto(SITE + path, { waitUntil: 'load' });
    await page.waitForSelector('.bhml-order-btn');
    return await page.evaluate(() =>
      ['.bhml-catalog-btn', '.bhml-order-btn'].map(
        (selector) => document.querySelector(selector).textContent,
      ),
    );
  } finally {
    await page.close();
  }
};

describe('extension in an English Chrome', { skip }, () => {
  let site;

  before(async () => {
    site = await startMockSite();
  });
  after(() => site?.close());

  test('speaks the language of the site, page by page', async () => {
    const ext = await launchWithExtension(site.port, { language: 'en_US' });
    try {
      const heading = async () => {
        const popup = await ext.browser.newPage();
        await popup.goto(ext.popupUrl);
        await popup.waitForFunction(() => document.getElementById('notifyAfter').value !== '');
        const text = await popup.$eval('h2', (node) => node.textContent.trim());
        await popup.close();
        return text;
      };
      assert.equal(await heading(), 'Order reminder', "the browser's, before the first visit");
      assert.deepEqual(await buttonsOn(ext.browser, GERMAN), ['verfügbare Artikel', 'Bestellen']);
      assert.equal(await heading(), 'Bestell-Erinnerung');
      assert.deepEqual(await buttonsOn(ext.browser, ENGLISH), ['Available items', 'Order now']);
      assert.equal(await heading(), 'Order reminder');
    } finally {
      await ext.close();
    }
  });

  test('after its files were replaced, a restart of Chrome is enough', async () => {
    // Chrome then uses the new pages and content scripts, but goes on running the
    // service worker it has cached, until that notices and has itself replaced.
    const dir = mkdtempSync(join(tmpdir(), 'bhml-update-'));
    const profile = mkdtempSync(join(tmpdir(), 'bhml-profile-'));
    const start = () => launchWithExtension(site.port, { language: 'en_US', dir, profile });
    const setVersion = (file, pattern, version) => {
      const path = join(dir, file);
      writeFileSync(path, readFileSync(path, 'utf8').replace(pattern, `$1${version}$2`));
    };
    /** Waits for a service worker of the given version. */
    const workerOf = async (browser, version) => {
      for (let attempt = 0; attempt < 60; attempt++) {
        for (const target of browser.targets().filter((t) => t.type() === 'service_worker')) {
          const running = await Promise.race([
            target.worker().then((worker) => worker.evaluate('VERSION')),
            new Promise((resolve) => setTimeout(resolve, 500)),
          ]).catch(() => null);
          if (running === version) return running;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return null;
    };

    let ext;
    try {
      cpSync(EXTENSION_DIR, dir, { recursive: true });
      setVersion('manifest.json', /("version": ")[^"]*(")/, '0.9.0');
      setVersion('background.js', /(const VERSION = ')[^']*(')/, '0.9.0');
      ext = await start();
      // Chrome only reloads unpacked extensions while developer mode is on.
      const settings = await ext.browser.newPage();
      await settings.goto('chrome://extensions');
      await settings.evaluate(() =>
        globalThis.chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
      );
      assert.equal(await workerOf(ext.browser, '0.9.0'), '0.9.0');
      await buttonsOn(ext.browser, GERMAN);
      await ext.close();
      ext = null;

      cpSync(EXTENSION_DIR, dir, { recursive: true });
      const { version } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
      ext = await start();
      assert.equal(await workerOf(ext.browser, version), version);
      assert.deepEqual(await buttonsOn(ext.browser, GERMAN), ['verfügbare Artikel', 'Bestellen']);
    } finally {
      await ext?.close();
      for (const path of [dir, profile]) rmSync(path, { recursive: true, force: true });
    }
  });
});
