/* To be removed together with extension/background/migrate.js, see there. */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createChrome } from '../helpers/chrome-mock.js';
import { createIndexedDB } from '../helpers/fake-indexeddb.js';
import { loadScripts, plain } from '../helpers/load.js';

const DAL = '000000000000040001';
const NUDELN = '000000000000040002';
const SUPPE = '000000000000040003';
const [GOOD, NEUTRAL, BAD] = [1, 0, -1];

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** The service worker of a browser that has just got this version. */
const update = async (storage, synced) => {
  const mock = createChrome({ storage, synced });
  const { BHML } = loadScripts({ chrome: mock.chrome, indexedDB: createIndexedDB() }, [
    'background.js',
  ]);
  await settle();
  return { ...mock, BHML };
};

/** What version 3.9.0 stored on installation. */
const DEFAULTS_390 = {
  enabled: true,
  reminderDays: [1, 2, 3, 4, 5],
  notifyAfter: '09:00',
  snoozeMin: 30,
  fallbackDeadline: '12:30',
};

describe('data of earlier versions', () => {
  test('ratings become numbers, and no name is left', async () => {
    const { data } = await update({
      ratings: {
        'linsen-dal mit reis': { r: 'bad', name: 'Linsen-Dal mit Reis' },
        [DAL]: { r: 'good', name: 'Linsen-Dal mit Reis' }, // of two, this one counts
        'potato soup': { r: 'neutral', name: 'Potato soup' },
        'hähnchen-curry': { r: 'bad', name: 'Hähnchen-Curry' }, // nobody knows its ID
        constructor: { r: 'good', name: 'Constructor' },
      },
      nameToId: { 'linsen-dal mit reis': DAL, kartoffelsuppe: SUPPE, 'potato soup': SUPPE },
    });
    assert.deepEqual(data, { ratings: { [DAL]: [GOOD, 0], [SUPPE]: [NEUTRAL, 0] } });
  });

  test('settings that are not the default must have been chosen by the user', async () => {
    const { enabled, ...defaults } = DEFAULTS_390;
    const { BHML, data } = await update({
      ...defaults,
      enabled: !enabled,
      notifyAfter: '10:15',
      reminderDays: [2, 4],
    });
    assert.deepEqual(data, {
      ...defaults,
      reminderEnabled: false, // its new name
      notifyAfter: '10:15',
      reminderDays: [2, 4],
      settingsChanged: { reminderEnabled: 0, notifyAfter: 0, reminderDays: 0 },
    });
    assert.deepEqual(plain(BHML.data.fromStorage(data).settings), {
      reminderEnabled: [false, 0],
      reminderDays: [[2, 4], 0],
      notifyAfter: ['10:15', 0],
    });
  });

  test('the defaults are nothing the user has chosen', async () => {
    const { enabled, ...others } = DEFAULTS_390;
    assert.equal(enabled, true);
    const { BHML, data } = await update(DEFAULTS_390);
    assert.deepEqual(data, others);
    assert.deepEqual(plain(BHML.data.fromStorage(data).settings), {});
    assert.equal(BHML.data.currentSettings(data).reminderEnabled, true);
  });

  test('both lose against later changes from another browser', async () => {
    const synced = {
      format: 1,
      'ratings.0': { [DAL]: [-1, 50] },
      settings: { snoozeMin: [45, 50] },
    };
    const { data, syncData } = await update(
      {
        ...DEFAULTS_390,
        snoozeMin: 10,
        notifyAfter: '08:00',
        ratings: {
          [DAL]: { r: 'good', name: 'Linsen-Dal' },
          [NUDELN]: { r: 'good', name: 'Nudelpfanne' },
        },
      },
      synced,
    );
    assert.deepEqual(data.ratings, { [DAL]: [BAD, 50], [NUDELN]: [GOOD, 0] });
    assert.equal(data.snoozeMin, 45);
    assert.equal(data.notifyAfter, '08:00');
    assert.deepEqual(data.settingsChanged, { snoozeMin: 50, notifyAfter: 0 });
    assert.deepEqual(syncData.settings, { snoozeMin: [45, 50], notifyAfter: ['08:00', 0] });
  });

  test('a login in plain text gets encrypted, and obsolete keys go', async () => {
    const PASS = 'geheim-123';
    const { BHML, data } = await update({
      user: 'test.nutzer@example.com',
      pass: PASS,
      credsConsent: 'granted',
      doneDate: '2026-12-01',
      lastNotifPersistent: true,
    });
    // Encrypting takes its time.
    for (let attempt = 0; attempt < 100 && 'pass' in data; attempt++) await settle();
    assert.deepEqual(Object.keys(data).sort(), ['credsConsent', 'credsEnc']);
    assert.ok(!JSON.stringify(data).includes(PASS));
    assert.deepEqual(plain(await BHML.vault.load()), {
      user: 'test.nutzer@example.com',
      pass: PASS,
    });
  });

  test('half a login is of no use', async () => {
    const { data } = await update({ user: 'test.nutzer@example.com' });
    assert.deepEqual(data, {});
  });

  test('data of this version stay as they are', async () => {
    const stored = {
      ratings: { [DAL]: [GOOD, 1798801996], [NUDELN]: [null, 1798801997] },
      productIds: { de: { 'linsen-dal mit reis': DAL }, en: { 'lentil dal with rice': DAL } },
      reminderEnabled: false,
      snoozeMin: 15,
      settingsChanged: { reminderEnabled: 1798801999, snoozeMin: 1798801998 },
    };
    const { BHML, chrome, data } = await update(stored);
    let writes = 0;
    chrome.storage.onChanged.addListener(() => writes++);
    await BHML.migrate.run();
    assert.deepEqual(data, stored);
    assert.equal(writes, 0);
  });
});
