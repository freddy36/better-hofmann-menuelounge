/*
 * End-to-end tests of the sync, with Chrome's own sync engine: two browsers of
 * one user, started one after the other, share an account (see browser.js).
 *
 * In between, everything happens that makes syncing hard: changes in both, a
 * browser that is offline, and the extension being uninstalled in one of them.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { PRODUCTS } from '../helpers/site.js';
import { SITE, findChrome, launchWithExtension } from './browser.js';
import { startMockSite } from './mock-site.js';

const [dal, nudeln, suppe, taler] = PRODUCTS;
const CATALOG = `${SITE}/de_DE/Betriebsverpflegung/c/10000`;
const RATING = { good: 1, neutral: 0, bad: -1 };
const skip = findChrome() ? false : 'no Chrome found (set CHROME_PATH)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('sync between two browsers', { skip }, () => {
  let site;
  let dir;
  let running;

  before(async () => {
    site = await startMockSite();
  });
  after(() => site?.close());
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bhml-sync-'));
  });
  afterEach(async () => {
    await running?.browser.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });

  /**
   * Starts a browser of the user, lets something happen in it and closes it again.
   * @param {string} name 'work', 'home', …
   * @param {(browser: object) => Promise<void>} run
   * @param {{online?: boolean}} [options] offline, Chrome does not sync at all
   */
  const inBrowser = async (name, run, { online = true } = {}) => {
    const { browser, popupUrl, close } = await launchWithExtension(site.port, {
      profile: join(dir, name),
      account: online ? join(dir, 'account') : undefined,
    });
    running = { browser };
    const page = await browser.newPage();
    const control = await browser.newPage();
    await control.goto(popupUrl);

    const read = (area) => control.evaluate((key) => chrome.storage[key].get(null), area);
    /** Waits until something in the storage is as expected. */
    const waitFor = async (area, path, expected) => {
      let found;
      for (let attempt = 0; attempt < 100; attempt++) {
        found = path.reduce((value, key) => value?.[key], await read(area)) ?? null;
        if (isDeepStrictEqual(found, expected)) return;
        await sleep(100);
      }
      assert.deepEqual(found, expected, `${name}: ${area} ${path.join(' ')}`);
    };

    await run({
      browser,
      page,
      control,
      openCatalog: async () => {
        await page.bringToFront();
        await page.goto(CATALOG, { waitUntil: 'load' });
        await page.waitForSelector('.bhml-rate');
      },
      /** What the control of a product shows, e.g. 'good', or null. */
      shown: async (product) => {
        const rating = await page.$eval(
          `.bhml-rate[data-code="${product.code}"]`,
          (widget) => widget.querySelector('[aria-pressed="true"]')?.dataset.rating,
        );
        return Object.keys(RATING).find((key) => String(RATING[key]) === rating) ?? null;
      },
      click: async (product, value) => {
        await page.bringToFront();
        await page.click(
          `.bhml-rate[data-code="${product.code}"] [data-rating="${RATING[value]}"]`,
        );
      },
      /** Waits until the rating has arrived in the storage of this browser. */
      waitForRating: (product, rating) =>
        waitFor('local', ['ratings', product.code, '0'], rating && RATING[rating]),
      waitFor,
      stored: (area = 'local') => read(area),
    });
    await sleep(1500); // what has just been written still has to get to the account
    await close();
    running = null;
  };

  test('switched off in the popup, everything stays in this browser', async () => {
    await inBrowser('work', async ({ control, openCatalog, click, waitForRating, stored }) => {
      await control.click('#syncEnabled');
      await openCatalog();
      await click(dal, 'good');
      await waitForRating(dal, 'good');
      await sleep(500);
      assert.equal((await stored()).syncEnabled, false);
      assert.equal(
        Object.keys(await stored('sync')).some((item) => /^ratings/.test(item)),
        false,
      );
    });
    await inBrowser('home', async ({ openCatalog, shown }) => {
      await sleep(3000);
      await openCatalog();
      assert.equal(await shown(dal), null);
    });
  });

  test('ratings and settings travel, and the later change counts', async () => {
    await inBrowser('work', async ({ control, openCatalog, click, waitFor }) => {
      await openCatalog();
      await click(dal, 'good');
      await click(nudeln, 'neutral');
      await control.bringToFront();
      await control.$eval('#snoozeMin', (input) => (input.value = '15'));
      await control.click('#save');
      await waitFor('sync', ['settings', 'snoozeMin', '0'], 15);
    });

    await inBrowser('home', async ({ control, openCatalog, click, shown, waitForRating }) => {
      await waitForRating(nudeln, 'neutral');
      await openCatalog();
      assert.equal(await shown(dal), 'good');
      assert.equal(await shown(nudeln), 'neutral');
      await control.reload();
      await control.waitForFunction(() => document.getElementById('snoozeMin').value === '15');

      await sleep(1100); // the next clicks are in another second
      await click(dal, 'bad');
      await click(nudeln, 'neutral'); // the same again removes it
      await click(taler, 'good');
      await waitForRating(taler, 'good');
    });

    await inBrowser('work', async ({ openCatalog, shown, waitForRating, stored }) => {
      await waitForRating(taler, 'good');
      await openCatalog();
      assert.equal(await shown(dal), 'bad');
      assert.equal(await shown(nudeln), null);
      assert.equal(await shown(taler), 'good');
      assert.equal((await stored()).syncError, undefined);
    });
  });

  test('what was done while one of them did not sync is not lost in either', async () => {
    // Left to itself, Chrome would throw away what the offline browser has written.
    await inBrowser('work', async ({ openCatalog, click, waitFor }) => {
      await openCatalog();
      await click(dal, 'good');
      await waitFor('sync', ['format'], 1);
    });
    await inBrowser('home', async ({ waitForRating }) => {
      await waitForRating(dal, 'good');
    });

    await inBrowser(
      'work',
      async ({ openCatalog, click, waitForRating }) => {
        await openCatalog();
        await click(suppe, 'bad');
        await click(dal, 'neutral');
        await waitForRating(dal, 'neutral');
      },
      { online: false },
    );
    await sleep(1100);
    await inBrowser('home', async ({ openCatalog, click, waitForRating }) => {
      await openCatalog();
      await click(taler, 'good');
      await click(dal, 'bad'); // later than "neutral" at work
      await waitForRating(dal, 'bad');
    });

    await inBrowser('work', async ({ openCatalog, shown, waitForRating }) => {
      await waitForRating(taler, 'good');
      await openCatalog();
      assert.deepEqual(
        [await shown(dal), await shown(suppe), await shown(taler)],
        ['bad', 'bad', 'good'],
      );
    });
    await inBrowser('home', async ({ openCatalog, shown, waitForRating }) => {
      await waitForRating(suppe, 'bad');
      await openCatalog();
      assert.deepEqual([await shown(dal), await shown(taler)], ['bad', 'good']);
    });
  });

  test('uninstalled in one browser, everything is still there in the other', async () => {
    await inBrowser('work', async ({ openCatalog, click, waitFor }) => {
      await openCatalog();
      await click(dal, 'good');
      await waitFor('sync', ['format'], 1);
    });
    await inBrowser('home', async ({ waitForRating }) => {
      await waitForRating(dal, 'good');
    });
    await inBrowser('work', async ({ control }) => {
      const gone = new Promise((resolve) => control.once('close', resolve));
      control.evaluate(() => void chrome.management.uninstallSelf()).catch(() => {});
      await gone;
    });

    await inBrowser('home', async ({ openCatalog, shown, waitFor }) => {
      // Chrome has deleted the data in the account. This browser puts them back …
      await sleep(3000);
      await waitFor('sync', ['format'], 1);
      await openCatalog();
      assert.equal(await shown(dal), 'good');
    });
    await inBrowser('new', async ({ openCatalog, shown, waitForRating }) => {
      // … so that a third one finds everything.
      await waitForRating(dal, 'good');
      await openCatalog();
      assert.equal(await shown(dal), 'good');
    });
  });
});
