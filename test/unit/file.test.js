import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { loadScripts, plain } from '../helpers/load.js';

const { BHML } = loadScripts({}, ['shared.js', 'data.js', 'backup/file.js']);

const DAL = '000000000000040001';
const NUDELN = '000000000000040002';
const SUPPE = '000000000000040003';
const [GOOD, NEUTRAL, BAD] = [1, 0, -1];

describe('the exported file', () => {
  const NOW = new Date('2027-01-01T12:00:00Z');
  const CHANGED = Date.parse('2026-12-30T10:15:30Z') / 1000;
  const STORED = {
    ratings: {
      [DAL]: [GOOD, 0],
      [NUDELN]: [BAD, CHANGED],
      [SUPPE]: [null, CHANGED],
    },
    snoozeMin: 15,
    reminderEnabled: false,
    settingsChanged: { snoozeMin: CHANGED },
    productIds: { de: { 'linsen-dal mit reis': DAL }, en: { 'lentil dal with rice': DAL } },
    credsEnc: { v: 1, iv: 'aXY=', data: 'Y2lwaGVydGV4dA==' },
    siteLanguage: 'de',
  };
  const file = (stored = STORED) => JSON.stringify(BHML.file.write(stored, NOW));
  const read = (text) => plain(BHML.file.read(text, NOW.getTime()));
  /** Adds these ratings; returns the counts. */
  const add = (ratings, fromFile) => plain(BHML.file.addRatings(ratings, fromFile));

  test('holds the ratings and all settings in a readable form, and nothing else', () => {
    assert.deepEqual(JSON.parse(file()), {
      app: 'better Hofmann MenueLounge',
      format: 1,
      exported: '2027-01-01T12:00:00.000Z',
      settings: {
        reminderEnabled: false,
        reminderDays: [1, 2, 3, 4, 5],
        notifyAfter: '09:00',
        snoozeMin: 15,
        fallbackDeadline: '12:30',
      },
      ratings: [
        { product: DAL, rating: 1 },
        { product: NUDELN, rating: -1, changed: '2026-12-30T10:15:30.000Z' },
      ],
    });
  });

  test('an empty browser takes over everything in it', () => {
    const content = read(file());
    assert.deepEqual(content, {
      ratings: { [DAL]: [GOOD, 0], [NUDELN]: [BAD, CHANGED] },
      settings: {
        reminderEnabled: false,
        reminderDays: [1, 2, 3, 4, 5],
        notifyAfter: '09:00',
        snoozeMin: 15,
        fallbackDeadline: '12:30',
      },
      unreadable: 0,
    });
    const ratings = {};
    assert.deepEqual(add(ratings, content.ratings), { added: 2, changed: 0, unchanged: 0 });
    assert.equal(ratings[DAL][0], GOOD);
    assert.deepEqual(plain(ratings[NUDELN]), [BAD, CHANGED]);
    assert.deepEqual(add(ratings, content.ratings), { added: 0, changed: 0, unchanged: 2 });
    assert.deepEqual(plain(BHML.data.changeSettings({}, content.settings, 7)), {
      reminderEnabled: false,
      snoozeMin: 15,
      settingsChanged: { reminderEnabled: 7, snoozeMin: 7 },
    });
  });

  test('never removes a rating; of two the later one counts; a removed one comes back', () => {
    const ratings = {
      1001: [GOOD, 50],
      1002: [GOOD, 50],
      1003: [null, 50],
      1004: [GOOD, 50],
      1005: [BAD, 0],
      1006: [NEUTRAL, 50],
      1007: [BAD, 1], // only here
    };
    const fromFile = {
      1001: [BAD, 60],
      1002: [BAD, 40],
      1003: [NEUTRAL, 10],
      1004: [GOOD, 99],
      1005: [GOOD, 0],
      1006: [BAD, 60],
    };
    assert.deepEqual(add(ratings, fromFile), { added: 1, changed: 2, unchanged: 3 });
    assert.deepEqual(plain(ratings), {
      1001: [BAD, 60],
      1002: [GOOD, 50],
      1003: [NEUTRAL, 51], // later than the removal, for the other browsers
      1004: [GOOD, 50],
      1005: [BAD, 0],
      1006: [BAD, 60],
      1007: [BAD, 1],
    });
  });

  test('anything else is turned down', () => {
    const ours = JSON.parse(file());
    const notOurs = [
      '',
      'not JSON',
      'null',
      '[]',
      '{"ratings": []}',
      JSON.stringify({ ...ours, app: 'something else' }),
      JSON.stringify({ ...ours, format: '1' }),
      JSON.stringify({ ...ours, ratings: {} }),
    ];
    for (const text of notOurs) {
      assert.deepEqual(read(text), { error: 'notOurs' }, text);
    }
    const newer = JSON.stringify({ ...ours, format: 2 });
    assert.deepEqual(read(newer), { error: 'newer' });
  });

  test('entries that make no sense are left out and counted', () => {
    const edited = {
      ...JSON.parse(file({})),
      settings: { snoozeMin: -5, notifyAfter: '08:00', credsEnc: 'x', ratings: {} },
      ratings: [
        null,
        1,
        {},
        { product: '1001' },
        { product: '1001', rating: 2 },
        { product: '1001', rating: null },
        { product: '1001', rating: '1' },
        { product: '1001', rating: 'good' },
        { rating: 1, name: 'Linsen-Dal' },
        { product: 'Linsen-Dal', rating: 1 },
        { product: '__proto__', rating: 1 },
        { product: 1001, rating: 1 },
        { product: { toString: 1 }, rating: 1 },
        { product: '1002', rating: -1, changed: 'yesterday' },
        { product: '1003', rating: -1, changed: { toString: 1 } },
        { product: '1004', rating: 1, changed: '2099-01-01' },
        { product: '1005', rating: 0 },
      ],
    };
    assert.deepEqual(read(JSON.stringify(edited)), {
      ratings: {
        1002: [BAD, 0],
        1003: [BAD, 0],
        1004: [GOOD, NOW.getTime() / 1000], // a time in the future becomes now
        1005: [NEUTRAL, 0],
      },
      settings: { notifyAfter: '08:00' },
      unreadable: 13,
    });
  });
});
