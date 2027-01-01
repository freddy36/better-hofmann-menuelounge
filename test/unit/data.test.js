import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { loadScripts, plain } from '../helpers/load.js';

const { BHML } = loadScripts({}, ['shared.js', 'data.js']);
const { data } = BHML;

const DAL = '000000000000040001';
const NUDELN = '000000000000040002';
const SUPPE = '000000000000040003';
// The numbers of RATING in data.js, written out: they are part of the format and must not change.
const [GOOD, NEUTRAL, BAD] = [1, 0, -1];

describe('ratings', () => {
  /** What a click does to the ratings. */
  const click = (ratings, rating, now) => {
    ratings[DAL] = data.newRating(ratings, DAL, rating, now);
  };

  test('are numbers, and have the time of the click in seconds', () => {
    assert.deepEqual(plain(data.RATING), { good: GOOD, neutral: NEUTRAL, bad: BAD });
    const ratings = {};
    assert.equal(data.ratingOf(ratings, DAL), null);
    click(ratings, NEUTRAL);
    assert.equal(data.ratingOf(ratings, DAL), NEUTRAL);
    assert.ok(Math.abs(ratings[DAL][1] - Date.now() / 1000) < 2);
  });

  test('a removed one is remembered as removed', () => {
    const ratings = { [DAL]: [GOOD, 5] };
    click(ratings, null, 20);
    assert.deepEqual(plain(ratings), { [DAL]: [null, 20] });
    assert.equal(data.ratingOf(ratings, DAL), null);
  });

  test('a change is always later than what the user saw', () => {
    const ratings = { [DAL]: [GOOD, 20] };
    click(ratings, BAD, 20); // a second click within the same second
    assert.deepEqual(plain(ratings), { [DAL]: [BAD, 21] });
    click(ratings, null, 20);
    assert.deepEqual(plain(ratings), { [DAL]: [null, 22] });
    ratings[DAL] = [GOOD, 5000]; // from a browser whose clock is ahead
    click(ratings, BAD, 30);
    assert.deepEqual(plain(ratings), { [DAL]: [BAD, 5001] });
  });

  test('a click that gets stored late does not replace a later one', () => {
    const entry = plain(data.newRating({}, DAL, GOOD, 20));
    for (const [stored, expected] of [
      [{}, entry],
      [{ [DAL]: [BAD, 19] }, entry],
      [{ [DAL]: [BAD, 21] }, [BAD, 21]],
      [{ [DAL]: [null, 21] }, [null, 21]],
    ]) {
      data.addEntry(stored, DAL, entry);
      assert.deepEqual(plain(stored), { [DAL]: expected });
    }
  });

  test('odd product IDs do no harm', () => {
    assert.equal(data.ratingOf({}, 'constructor'), null);
    assert.equal(data.ratingOf({}, '__proto__'), null);
    assert.equal(data.ratingOf({}, ''), null);
    for (const id of ['', 'abc', '12', undefined, null, '4000 1', '__proto__']) {
      assert.equal(data.isProductId(id), false, String(id));
    }
    assert.equal(data.isProductId(DAL), true);
  });
});

describe('settings', () => {
  test('what is missing or makes no sense is replaced by the default', () => {
    const defaults = plain(BHML.DEFAULTS);
    assert.deepEqual(plain(data.currentSettings({})), defaults);
    assert.deepEqual(
      plain(
        data.currentSettings({
          reminderEnabled: 'no',
          reminderDays: [],
          notifyAfter: '25:00',
          snoozeMin: 0,
          fallbackDeadline: null,
        }),
      ),
      defaults,
    );
    const valid = {
      reminderEnabled: false,
      reminderDays: [0, 6],
      notifyAfter: '08:05',
      snoozeMin: 240,
      fallbackDeadline: '11:00',
    };
    assert.deepEqual(plain(data.currentSettings(valid)), valid);
    assert.deepEqual(plain(data.currentSettings({ reminderDays: [9, 3, 1, 3, 'x'] })), {
      ...defaults,
      reminderDays: [1, 3],
    });
    assert.equal(data.currentSettings({ notifyAfter: '7:30' }).notifyAfter, '07:30');
  });

  test('a change is stored with its time, and only what has changed', () => {
    const stored = { snoozeMin: 15, settingsChanged: { snoozeMin: 50, notifyAfter: 900 } };
    const values = {
      reminderEnabled: true,
      snoozeMin: 15,
      notifyAfter: '08:00',
      reminderDays: [1],
    };
    assert.deepEqual(plain(data.changeSettings(stored, values, 100)), {
      notifyAfter: '08:00',
      reminderDays: [1],
      settingsChanged: { snoozeMin: 50, notifyAfter: 901, reminderDays: 100 },
    });
    assert.deepEqual(plain(data.changeSettings(stored, { snoozeMin: 15 }, 100)), {});
    const { settingsChanged } = data.changeSettings({}, { snoozeMin: 15 });
    assert.ok(Math.abs(settingsChanged.snoozeMin - Date.now() / 1000) < 2, 'in seconds');
  });

  test('going back to the default is a change like any other', () => {
    const stored = { snoozeMin: 15 };
    const update = data.changeSettings(stored, { snoozeMin: 30 }, 100);
    assert.deepEqual(plain(data.fromStorage({ ...stored, ...update }).settings), {
      snoozeMin: [30, 100],
    });
  });

  test('only one the user has changed is worth telling anyone', () => {
    const stored = { snoozeMin: 15, notifyAfter: '10:00', settingsChanged: { notifyAfter: 7 } };
    assert.deepEqual(plain(data.fromStorage(stored).settings), {
      notifyAfter: ['10:00', 7],
    });
  });
});

describe('merging copies', () => {
  const copy = (ratings, settings = {}) => data.cleanCopy({ ratings, settings });
  const merge = (...copies) => plain(data.merge(...copies));

  test('the later change wins, separately for every rating and setting', () => {
    const a = copy(
      { [DAL]: [GOOD, 10], [NUDELN]: [null, 30] },
      { snoozeMin: [10, 5], notifyAfter: ['08:00', 50] },
    );
    const b = copy(
      {
        [DAL]: [BAD, 20],
        [NUDELN]: [GOOD, 25],
        [SUPPE]: [NEUTRAL, 0],
      },
      {
        snoozeMin: [20, 6],
        notifyAfter: ['07:00', 40],
        reminderEnabled: [false, 1],
      },
    );
    assert.deepEqual(merge(a, b), {
      ratings: {
        [DAL]: [BAD, 20],
        [NUDELN]: [null, 30],
        [SUPPE]: [NEUTRAL, 0],
      },
      settings: {
        snoozeMin: [20, 6],
        notifyAfter: ['08:00', 50],
        reminderEnabled: [false, 1],
      },
    });
  });

  test('neither the order nor repetitions make a difference, not even at the same time', () => {
    const entries = [GOOD, NEUTRAL, BAD, null].flatMap((rating) => [
      [rating, 10],
      [rating, 11],
      [rating, 0],
    ]);
    const settings = [5, 10].flatMap((minutes) => [
      [minutes, 10],
      [minutes, 0],
    ]);
    for (const x of entries) {
      for (const y of entries) {
        for (const z of entries) {
          const [a, b, c] = [x, y, z].map((entry, i) =>
            copy({ [DAL]: entry }, { snoozeMin: settings[(entries.indexOf(entry) + i) % 4] }),
          );
          const all = merge(a, b, c);
          assert.deepEqual(merge(c, a, b), all);
          assert.deepEqual(merge(b, copy({}), c, b, a, a), all);
          assert.deepEqual(merge(data.merge(a, b), c), all);
          assert.deepEqual(merge(a, data.merge(c, b)), all);
        }
      }
    }
  });

  test('a rating beats a removal of the same age', () => {
    for (const rating of [GOOD, NEUTRAL, BAD]) {
      const removed = copy({ [DAL]: [null, 10] });
      const rated = copy({ [DAL]: [rating, 10] });
      assert.deepEqual(merge(removed, rated).ratings, { [DAL]: [rating, 10] });
      assert.deepEqual(merge(rated, removed).ratings, { [DAL]: [rating, 10] });
    }
  });

  test('tells what is new to one of them', () => {
    const a = copy({ [DAL]: [GOOD, 10] }, { snoozeMin: [10, 5] });
    const b = copy({ [DAL]: [GOOD, 10] }, { snoozeMin: [20, 6] });
    const merged = data.merge(a, b);
    assert.deepEqual(plain(data.newsFor(a, merged)), {
      ratings: {},
      settings: { snoozeMin: [20, 6] },
    });
    assert.equal(data.hasNews(data.newsFor(a, merged)), true);
    assert.equal(data.hasNews(data.newsFor(b, merged)), false);
  });

  test('the same value in another spelling is no news', () => {
    const a = copy({}, { notifyAfter: ['7:30', 5], reminderDays: [[3, 1], 5] });
    const b = copy({}, { notifyAfter: ['07:30', 5], reminderDays: [[1, 3], 5] });
    assert.equal(data.hasNews(data.newsFor(a, data.merge(a, b))), false);
    assert.equal(data.hasNews(data.newsFor(b, data.merge(a, b))), false);
  });

  test('news is added to what is stored, whatever else is there', () => {
    const stored = {
      ratings: { [DAL]: [GOOD, 5], 'of a later version': '?' },
      snoozeMin: 15,
      settingsChanged: { snoozeMin: 5 },
    };
    const news = copy({ [NUDELN]: [BAD, 9] }, { notifyAfter: ['08:00', 7] });
    assert.deepEqual(plain(data.toStorage(news, stored)), {
      ratings: { ...stored.ratings, [NUDELN]: [BAD, 9] },
      notifyAfter: '08:00',
      settingsChanged: { snoozeMin: 5, notifyAfter: 7 },
    });
    assert.deepEqual(plain(data.toStorage(copy({}), stored)), {});
  });

  test('what makes no sense is left out', () => {
    const ratings = JSON.parse(`{
      "1001": [1, 5], "1002": [2, 5], "1003": null, "1004": 1, "1005": [-1, "soon"],
      "1006": [-1, -1], "1007": [-1, 1.5], "1008": [], "1009": {}, "1010": [1],
      "1011": {"r": "good", "name": "Old"}, "1012": ["good", 5], "1013": ["1", 5],
      "linsen-dal": [1, 5], "__proto__": [1, 5]
    }`);
    const settings = {
      snoozeMin: [1000, 5],
      notifyAfter: ['08:00', 'soon'],
      fallbackDeadline: ['11:00', 0],
      somethingElse: [1, 5],
      reminderEnabled: null,
    };
    assert.deepEqual(plain(data.cleanCopy({ ratings, settings })), {
      ratings: { 1001: [GOOD, 5] },
      settings: { fallbackDeadline: ['11:00', 0] },
    });
    assert.deepEqual(plain(data.cleanCopy({ ratings: 'x', settings: 7 })), {
      ratings: {},
      settings: {},
    });
  });
});
