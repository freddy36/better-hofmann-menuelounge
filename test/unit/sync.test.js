import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { createAccount } from '../helpers/account.js';
import { createChrome } from '../helpers/chrome-mock.js';
import { createIndexedDB } from '../helpers/fake-indexeddb.js';
import { loadScripts, plain } from '../helpers/load.js';

const DAL = '000000000000040001';
const NUDELN = '000000000000040002';
const SUPPE = '000000000000040003';
const TALER = '000000000000040004';
// The numbers of RATING in data.js, written out: they are part of the format and must not change.
const [GOOD, NEUTRAL, BAD] = [1, 0, -1];
const MON_TO_THU = [1, 2, 3, 4];

/** Lets everything that is waiting (events, queued runs, storage) finish. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** A browser with the extension: its storage outlives its service worker. */
const createBrowser = async (storage = {}, options = {}) => {
  const mock = createChrome({ storage, ...options });
  let popup = Promise.resolve();
  const browser = {
    ...mock,
    /** Starts the service worker (again), as Chrome does all the time. */
    async start() {
      for (const event of [mock.chrome.storage.onChanged, mock.chrome.runtime.onMessage]) {
        event.listeners.length = 0;
      }
      const context = loadScripts(
        {
          chrome: mock.chrome,
          fetch: async () => ({ ok: false }),
          indexedDB: createIndexedDB(),
          console: { ...console, warn: () => {} },
        },
        ['background.js'],
      );
      browser.BHML = context.BHML;
      await settle();
    },
    /** What a page of the site does when the user clicks. */
    async rate(productId, rating, now) {
      const { data } = browser.BHML;
      const entry = data.newRating(mock.data.ratings, productId, rating, now);
      const { ratings = {} } = await mock.chrome.storage.local.get('ratings');
      data.addEntry(ratings, productId, entry);
      await mock.chrome.storage.local.set({ ratings });
      await settle();
    },
    /** What the popup does when the user saves. There is only one popup at a time. */
    change(settings, now) {
      popup = popup.then(async () => {
        const { data } = browser.BHML;
        const stored = await mock.chrome.storage.local.get([...data.SETTINGS, 'settingsChanged']);
        await mock.chrome.storage.local.set(plain(data.changeSettings(stored, settings, now)));
        await settle();
      });
      return popup;
    },
    ratingOf: (productId) => browser.BHML.data.ratingOf(mock.data.ratings, productId),
    settings: () => plain(browser.BHML.data.currentSettings(mock.data)),
  };
  await browser.start();
  return browser;
};

/** Two browsers of one user, and a way to let their syncs talk to each other. */
const createPair = async (storageA, storageB) => {
  const account = createAccount();
  const a = await createBrowser(storageA);
  const b = await createBrowser(storageB);
  const connections = [account.connect(a.chrome), account.connect(b.chrome)];
  const exchange = async () => {
    for (let round = 0; round < 4; round++) {
      for (const connection of connections) {
        await connection.exchange();
        await settle();
      }
    }
  };
  return { a, b, account, connections, exchange };
};

describe('what gets synced', () => {
  // Everything the extension stores, so that nothing can slip into the sync unnoticed.
  const STORED = {
    syncEnabled: true,
    ratings: {
      [DAL]: [GOOD, 1798801996],
      [NUDELN]: [BAD, 1798801997],
      [SUPPE]: [NEUTRAL, 0], // from before version 3.10.0
      [TALER]: [null, 1798801999], // removed
    },
    reminderDays: MON_TO_THU,
    snoozeMin: 15,
    notifyAfter: '09:00', // the default, never touched
    settingsChanged: { reminderDays: 1798802000, snoozeMin: 1798802000 },
    productIds: {
      de: { 'linsen-dal mit reis': DAL, "nudelpfanne 'gartenart' - mit kräutern": NUDELN },
      en: { 'lentil dal with rice': DAL },
    },
    siteLanguage: 'de',
    credsEnc: { v: 1, iv: 'aXY=', data: 'Y2lwaGVydGV4dA==' },
    credsConsent: 'granted',
    skipDate: '2027-01-01',
    snoozeUntil: 1798803000000,
    ignoredCount: 1,
    ignoredDate: '2027-01-01',
    orderedDate: '2026-12-30',
    reloadedFor: '3.10.0',
  };

  test('is exactly what docs/sync-example.json shows, and nothing else', async () => {
    const browser = await createBrowser(STORED);
    const example = JSON.parse(
      readFileSync(new URL('../../docs/sync-example.json', import.meta.url), 'utf8'),
    );
    assert.deepEqual(browser.syncData, example);
    assert.deepEqual(browser.data, STORED, 'and it changes nothing here');
  });

  test('nothing at all if the user has switched it off', async () => {
    const browser = await createBrowser({ ...STORED, syncEnabled: false });
    await browser.rate(DAL, BAD);
    await browser.change({ snoozeMin: 20 });
    assert.deepEqual(browser.syncData, {});
  });
});

describe('two browsers of one user', () => {
  const RATED = { [DAL]: [GOOD, 100] };

  test('a new browser gets everything there is', async () => {
    const { a, b, exchange } = await createPair();
    await a.rate(DAL, GOOD, 100);
    await a.change({ snoozeMin: 15, reminderEnabled: false }, 110);
    await exchange();
    assert.deepEqual(b.data.ratings, RATED);
    assert.equal(b.settings().snoozeMin, 15);
    assert.equal(b.settings().reminderEnabled, false);
    assert.deepEqual(b.data.settingsChanged, { reminderEnabled: 110, snoozeMin: 110 });
  });

  test('the same product rated in both: the later click counts, in both', async () => {
    for (const [first, second] of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      const pair = await createPair();
      await pair.exchange();
      await pair[first].rate(DAL, GOOD, 100);
      await pair[second].rate(DAL, BAD, 101);
      await pair.exchange();
      assert.equal(pair.a.ratingOf(DAL), BAD, `${first}, then ${second}`);
      assert.equal(pair.b.ratingOf(DAL), BAD);
      assert.deepEqual(pair.a.syncData, pair.b.syncData);
    }
  });

  test('rated in the very same second: both show the same, and it stays like that', async () => {
    const { a, b, exchange } = await createPair();
    await exchange();
    await a.rate(DAL, GOOD, 100);
    await b.rate(DAL, BAD, 100);
    await exchange();
    assert.equal(a.ratingOf(DAL), b.ratingOf(DAL));
    const before = structuredClone(a.data);
    await exchange();
    assert.deepEqual(a.data, before);
  });

  test('clicked twice within a second: the second click counts', async () => {
    const { a, b, exchange } = await createPair();
    await a.rate(DAL, GOOD, 100);
    await a.rate(DAL, BAD, 100);
    await exchange();
    assert.equal(b.ratingOf(DAL), BAD);
  });

  test('different products rated at the same time: both are kept, even in one item', async () => {
    // Chrome compares whole items only, and drops one of two versions of an item.
    const { a, b, account, exchange } = await createPair();
    await exchange();
    const ids = Array.from({ length: 80 }, (_, i) => String(40000 + i).padStart(18, '0'));
    for (const [i, id] of ids.entries()) await (i < 40 ? a : b).rate(id, GOOD, 100);
    const shared = Object.keys(a.syncData).filter((item) => Object.hasOwn(b.syncData, item));
    assert.ok(shared.length > 5);
    await exchange();
    for (const id of ids) {
      assert.equal(a.ratingOf(id), GOOD, id);
      assert.equal(b.ratingOf(id), GOOD, id);
    }
    assert.ok(Object.keys(account.items).length <= 1 + 32);
  });

  test('a removed rating stays removed, and can be given again', async () => {
    const { a, b, exchange } = await createPair({ ratings: RATED });
    await exchange();
    assert.equal(b.ratingOf(DAL), GOOD);
    await b.rate(DAL, null, 200);
    await exchange();
    assert.equal(a.ratingOf(DAL), null);
    assert.equal(b.ratingOf(DAL), null);
    await a.rate(DAL, NEUTRAL, 300);
    await exchange();
    assert.equal(b.ratingOf(DAL), NEUTRAL);
  });

  test('different settings changed in both: both are kept; the same one: the later', async () => {
    const { a, b, exchange } = await createPair();
    await exchange();
    await a.change({ reminderDays: [1, 2], snoozeMin: 10 }, 100);
    await b.change({ notifyAfter: '08:00', snoozeMin: 20 }, 101);
    await exchange();
    for (const browser of [a, b]) {
      assert.deepEqual(browser.settings(), {
        reminderEnabled: true,
        reminderDays: [1, 2],
        notifyAfter: '08:00',
        snoozeMin: 20,
        fallbackDeadline: '12:30',
      });
    }
  });

  test('a browser whose sync is off neither sends nor takes, until it is on again', async () => {
    const { a, b, exchange } = await createPair();
    await exchange();
    await b.chrome.storage.local.set({ syncEnabled: false });
    await a.rate(DAL, GOOD, 100);
    await b.rate(NUDELN, BAD, 101);
    await exchange();
    assert.equal(b.ratingOf(DAL), null);
    assert.equal(a.ratingOf(NUDELN), null);

    await b.chrome.storage.local.set({ syncEnabled: true });
    await settle();
    await exchange();
    for (const browser of [a, b]) {
      assert.equal(browser.ratingOf(DAL), GOOD);
      assert.equal(browser.ratingOf(NUDELN), BAD);
    }
  });

  test('uninstalled in one browser: the others keep everything and put it back', async () => {
    // Chrome then deletes the synced data in the account, and with that everywhere.
    const { a, b, account, connections, exchange } = await createPair();
    await a.rate(DAL, GOOD, 100);
    await exchange();
    await a.chrome.storage.sync.remove(Object.keys(a.syncData));
    a.chrome.storage.onChanged.listeners.length = 0; // gone
    await connections[0].exchange();
    assert.deepEqual(account.items, {});

    await connections[1].exchange();
    await settle();
    await connections[1].exchange();
    assert.equal(b.ratingOf(DAL), GOOD);
    assert.equal(Object.keys(account.items).length, 2, 'the format and the rating');
  });

  test('once all is said, nobody writes anything any more', async () => {
    const { a, b, exchange } = await createPair();
    await a.rate(DAL, GOOD, 100);
    await b.rate(DAL, BAD, 100);
    await b.rate(NUDELN, BAD, 100);
    await b.change({ snoozeMin: 7 }, 120);
    await exchange();
    let writes = 0;
    for (const { chrome } of [a, b]) chrome.storage.onChanged.addListener(() => writes++);
    await exchange();
    await a.start();
    await b.start();
    await exchange();
    assert.equal(writes, 0);
  });
});

describe('when something goes wrong', () => {
  const manyRatings = (count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        String(40000 + i).padStart(18, '0'),
        [[GOOD, NEUTRAL, BAD][i % 3], 1798801996 + i],
      ]),
    );

  test('the account is full: everything is kept here, and the popup is told why', async () => {
    const browser = await createBrowser();
    const ratings = manyRatings(4000);
    await browser.chrome.storage.local.set({ ratings });
    await settle();
    assert.deepEqual(browser.data.ratings, ratings);
    assert.match(browser.data.syncError, /quota exceeded/);

    // The next attempt that works takes the message away.
    browser.data.ratings = manyRatings(500);
    await browser.start();
    assert.equal(browser.data.syncError, undefined);
    assert.equal(Object.keys(browser.syncData).length, 1 + 32);
  });

  test('there is room for 2,800 ratings, in items of a similar size', async () => {
    const browser = await createBrowser();
    await browser.chrome.storage.local.set({ ratings: manyRatings(2800) });
    await settle();
    assert.equal(browser.data.syncError, undefined);
    const { format, ...items } = browser.syncData;
    assert.equal(format, 1);
    const sizes = Object.values(items).map((item) => Object.keys(item).length);
    assert.equal(sizes.length, 32);
    assert.ok(Math.max(...sizes) < 1.5 * (2800 / 32), `largest: ${Math.max(...sizes)}`);
  });

  test('another browser has a newer version: nothing is touched until the update', async () => {
    const synced = {
      format: 2,
      settings: { snoozeMin: [7, 500] },
      'ratings.0': { [DAL]: [5, 500] },
    };
    const mine = { ratings: { [NUDELN]: [GOOD, 5] } };
    const browser = await createBrowser(mine, { synced });
    await browser.rate(NUDELN, BAD, 10);
    await browser.chrome.storage.sync.set({ 'ratings.0': { [DAL]: [1, 600] } });
    await settle();
    assert.deepEqual(browser.syncData, { ...synced, 'ratings.0': { [DAL]: [1, 600] } });
    assert.deepEqual(browser.data, {
      ...mine,
      ratings: { [NUDELN]: [BAD, 10] },
      syncError: 'paused',
    });

    // As if this browser had been updated, too, to a version that knows the format.
    await browser.chrome.storage.sync.set({ format: 1 });
    await settle();
    assert.equal(browser.data.syncError, undefined);
    assert.equal(browser.ratingOf(DAL), GOOD);
    assert.equal(browser.ratingOf(NUDELN), BAD);
  });

  test('odd content of the sync storage does no harm and is left alone', async () => {
    const synced = {
      format: 1,
      settings: {
        snoozeMin: [999, 5],
        notifyAfter: ['08:00', 50],
        future: ['?', 99],
        reminderEnabled: 1,
      },
      'ratings.0': { 1001: [1, 5], 1002: [9, 9], 1003: 'x', 1004: null, 'by name': [1, 5] },
      'ratings.99': { 1005: [-1, 7], 1001: [-1, 6] },
      'ratings.7': 'nonsense',
      somethingElse: { a: 1 },
    };
    const browser = await createBrowser({}, { synced });
    assert.deepEqual(browser.data, {
      ratings: { 1001: [BAD, 6], 1005: [BAD, 7] },
      notifyAfter: '08:00',
      settingsChanged: { notifyAfter: 50 },
    });
    assert.deepEqual(browser.syncData, synced);
    await browser.change({ snoozeMin: 12 }, 60);
    assert.deepEqual(browser.syncData.settings, { ...synced.settings, snoozeMin: [12, 60] });
  });
});

describe('everything at once', () => {
  const ROUNDS = Number(process.env.BHML_SYNC_ROUNDS ?? 60); // more of them for changes in sync.js

  /** A reproducible source of chance. */
  const createRandom = (seed) => {
    let state = seed;
    const next = () => {
      state = (state + 0x6d2b79f5) | 0;
      let x = Math.imul(state ^ (state >>> 15), 1 | state);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    return { chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)] };
  };

  const PRODUCTS = [DAL, NUDELN, SUPPE, TALER];

  /** Three browsers, many clicks, no waiting: see what remains. */
  const play = async (seed, { clockOffsets = [0, 0, 0] } = {}) => {
    const random = createRandom(seed);
    const latency = async () => {
      while (random.chance(0.4)) await new Promise((resolve) => setImmediate(resolve));
    };
    const account = createAccount({ keepsLocal: () => random.chance(0.5) });
    const browsers = [];
    for (let i = 0; i < 3; i++) {
      browsers.push(await createBrowser({}, { latency }));
    }
    const connections = browsers.map(({ chrome }) => account.connect(chrome));
    const exchangeAll = async () => {
      for (let round = 0; round < 6; round++) {
        for (const connection of connections) {
          await connection.exchange();
          await settle();
          await settle();
        }
      }
    };

    /** What was clicked last, by the one clock that is right. */
    const last = { ratings: {}, settings: {} };
    const actions = {
      rate({ browser, time, product }) {
        last.ratings[product] = random.pick([GOOD, NEUTRAL, BAD, null]);
        return browser.rate(product, last.ratings[product], time);
      },
      change({ browser, time, step }) {
        last.settings.snoozeMin = 31 + step; // the same value as before would be no change
        return browser.change({ snoozeMin: last.settings.snoozeMin }, time);
      },
      exchange: ({ connection }) => connection.exchange(),
    };
    const often = ['rate', 'rate', 'rate', 'rate', 'change', 'exchange'];

    const pending = [];
    const pause = async () => {
      await Promise.all(pending.splice(0));
      await settle();
    };
    for (let step = 0; step < 60; step++) {
      const number = random.pick([0, 1, 2]);
      const scene = {
        step,
        browser: browsers[number],
        connection: connections[number],
        time: 1000 + 20 * step + clockOffsets[number],
        product: random.pick(PRODUCTS),
      };
      pending.push(actions[random.pick(often)](scene));
      // Sometimes the next thing happens right away, sometimes after a pause.
      if (random.chance(0.5)) await pause();
      if (random.chance(0.03)) {
        await pause();
        await scene.browser.start();
      }
      if (random.chance(0.03)) {
        for (const item of Object.keys(account.items)) delete account.items[item]; // uninstalled
      }
    }
    await pause();
    await exchangeAll();
    return { browsers, last, account };
  };

  const shownBy = (browser) => ({
    ratings: PRODUCTS.map((product) => browser.ratingOf(product)),
    settings: browser.settings(),
  });

  test('all browsers end up with what was clicked last', async () => {
    for (let seed = 1; seed <= ROUNDS; seed++) {
      const { browsers, last } = await play(seed);
      const expected = PRODUCTS.map((product) => last.ratings[product] ?? null);
      for (const [i, browser] of browsers.entries()) {
        const shown = shownBy(browser);
        assert.deepEqual(shown.ratings, expected, `seed ${seed}, browser ${i}`);
        const { snoozeMin } = shown.settings;
        assert.equal(snoozeMin, last.settings.snoozeMin ?? 30, `seed ${seed}, snoozeMin`);
      }
    }
  });

  test('with wrong clocks they still agree', async () => {
    for (let seed = 1; seed <= ROUNDS / 2; seed++) {
      const { browsers } = await play(seed, { clockOffsets: [0, 500, -300] });
      const [first, ...others] = browsers.map(shownBy);
      for (const other of others) assert.deepEqual(other, first, `seed ${seed}`);
    }
  });
});
