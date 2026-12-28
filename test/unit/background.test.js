import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createChrome } from '../helpers/chrome-mock.js';
import { createIndexedDB } from '../helpers/fake-indexeddb.js';
import { fakeFetch, loadScripts, plain } from '../helpers/load.js';
import { errorPage, ordersPage } from '../helpers/site.js';

const ID = 'bhml-test-extension-id';
const LOGIN_PAGE = {
  id: ID,
  frameId: 0,
  tab: { id: 7 },
  url: 'https://menuelounge.com/de_DE/login',
};
const CATALOG_PAGE = {
  id: ID,
  frameId: 0,
  tab: { id: 7 },
  url: 'https://menuelounge.com/de_DE/Betriebsverpflegung/c/10000',
};
const POPUP = { id: ID, url: `chrome-extension://${ID}/popup/popup.html` };

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

const setUp = async (storage = {}) => {
  const mock = createChrome({ storage });
  const { fetch, calls } = fakeFetch({
    '/de_DE/cart': { status: 500, body: errorPage() },
    '/de_DE/my-account/orders': ordersPage({ orders: [] }),
  });
  const context = loadScripts({ chrome: mock.chrome, fetch, indexedDB: createIndexedDB() }, [
    'background.js',
  ]);
  await tick(); // top-level ensureAlarm()

  /** Delivers a message like the browser would; resolves with the response (or undefined). */
  const send = (message, sender) =>
    new Promise((resolve) => {
      const [listener] = mock.chrome.runtime.onMessage.listeners;
      const willRespond = listener(message, sender, (response) => resolve(plain(response)));
      if (willRespond !== true) resolve(undefined);
    });

  return { ...mock, BHML: context.BHML, send, calls };
};

describe('service worker set-up', () => {
  test('creates the periodic alarm on start', async () => {
    const { chrome } = await setUp();
    const alarm = chrome.alarms.created.get('bhml-check');
    assert.equal(alarm.periodInMinutes, 10);
  });

  test('does not recreate an alarm that exists', async () => {
    const { chrome } = await setUp();
    const before = chrome.alarms.created.get('bhml-check');
    chrome.runtime.onStartup.emit();
    await tick();
    assert.equal(chrome.alarms.created.get('bhml-check'), before);
  });

  test('on install: fills in defaults without touching existing settings', async () => {
    const { chrome, data } = await setUp({ notifyAfter: '10:15' });
    chrome.runtime.onInstalled.emit({ reason: 'install' });
    await tick();
    assert.equal(data.notifyAfter, '10:15');
    assert.equal(data.enabled, true);
    assert.equal(data.snoozeMin, 30);
    assert.equal(data.fallbackDeadline, '12:30');
    assert.deepEqual(data.reminderDays, [1, 2, 3, 4, 5]);
  });

  test('on update: keeps the weekdays the user chose', async () => {
    const { chrome, data } = await setUp({ reminderDays: [2, 4, 6] });
    chrome.runtime.onInstalled.emit({ reason: 'update' });
    await tick();
    assert.deepEqual(data.reminderDays, [2, 4, 6]);
  });

  test('on update: encrypts plain-text credentials and drops obsolete keys', async () => {
    const { chrome, data } = await setUp({
      user: 'test.nutzer@example.com',
      pass: 'geheim-123',
      credsConsent: 'granted',
      doneDate: '2026-12-01',
      lastNotifPersistent: true,
      ratings: { '000000000000040001': { r: 'good', name: 'Linsen-Dal mit Reis' } },
    });
    chrome.runtime.onInstalled.emit({ reason: 'update' });
    await tick();
    assert.equal(data.user, undefined);
    assert.equal(data.pass, undefined);
    assert.equal(data.doneDate, undefined);
    assert.equal(data.lastNotifPersistent, undefined);
    assert.ok(data.credsEnc, 'credentials are kept, encrypted');
    assert.ok(!JSON.stringify(data).includes('geheim-123'));
    assert.equal(data.ratings['000000000000040001'].r, 'good', 'ratings are untouched');
  });

  test('its alarm, and only its alarm, runs a check', async () => {
    const { chrome, calls } = await setUp({ notifyAfter: '00:00' });
    chrome.alarms.onAlarm.emit({ name: 'something-else' });
    await tick();
    assert.equal(calls.length, 0);
    chrome.alarms.onAlarm.emit({ name: 'bhml-check' });
    await tick();
    assert.equal(calls.filter((call) => call.url.endsWith('/de_DE/cart')).length, 1);
  });
});

describe('messages', () => {
  test('a manual check answers with its outcome', async () => {
    const { send } = await setUp({ enabled: false });
    assert.deepEqual(await send({ type: 'reminder:check' }, POPUP), {
      ok: true,
      result: 'disabled',
    });
  });

  test('a test notification answers with null on success', async () => {
    const { send, chrome } = await setUp();
    assert.deepEqual(await send({ type: 'reminder:test' }, POPUP), { ok: true, result: null });
    assert.ok(chrome.notifications.shown.has('bhml-test'));
  });

  test('a site page reporting a sign-in takes the sign-in notification down', async () => {
    const { send, chrome } = await setUp();
    chrome.notifications.shown.set('bhml-login', {});
    chrome.notifications.shown.set('bhml-login-urgent', {});
    chrome.notifications.shown.set('bhml-reminder', {});
    assert.deepEqual(await send({ type: 'session:signed-in' }, CATALOG_PAGE), {
      ok: true,
      result: null,
    });
    assert.deepEqual([...chrome.notifications.shown.keys()], ['bhml-reminder']);
  });

  test('only a top-level page of the site can report a sign-in', async () => {
    const { send, chrome } = await setUp();
    chrome.notifications.shown.set('bhml-login', {});
    const denied = { ok: false, error: 'not allowed' };
    const otherSenders = [
      POPUP,
      { ...CATALOG_PAGE, frameId: 2 },
      { ...CATALOG_PAGE, url: 'https://menuelounge.com.evil.example/de_DE/' },
      { ...CATALOG_PAGE, url: 'http://menuelounge.com/de_DE/' },
    ];
    for (const sender of otherSenders) {
      assert.deepEqual(await send({ type: 'session:signed-in' }, sender), denied, sender.url);
    }
    assert.ok(chrome.notifications.shown.has('bhml-login'));
  });

  test('unknown messages and foreign senders are ignored', async () => {
    const { send } = await setUp();
    assert.equal(await send({ type: 'nope' }, POPUP), undefined);
    assert.equal(await send('checkNow', POPUP), undefined);
    assert.equal(
      await send({ type: 'reminder:check' }, { ...POPUP, id: 'another-extension' }),
      undefined,
    );
  });

  test('the login page can save and load credentials', async () => {
    const { send, data } = await setUp();
    const saved = await send(
      { type: 'credentials:save', user: 'test.nutzer@example.com', pass: 'geheim-123' },
      LOGIN_PAGE,
    );
    assert.deepEqual(saved, { ok: true, result: null });
    assert.ok(!JSON.stringify(data).includes('geheim-123'));
    assert.deepEqual(await send({ type: 'credentials:load' }, LOGIN_PAGE), {
      ok: true,
      result: { user: 'test.nutzer@example.com', pass: 'geheim-123' },
    });
  });

  test('credentials are only handed to the top frame of the login page', async () => {
    const { send, BHML } = await setUp();
    await BHML.vault.save('test.nutzer@example.com', 'geheim-123');
    const denied = { ok: false, error: 'not allowed' };
    const otherSenders = [
      CATALOG_PAGE,
      POPUP,
      { ...LOGIN_PAGE, frameId: 3 },
      { ...LOGIN_PAGE, url: 'https://menuelounge.com.evil.example/de_DE/login' },
      { ...LOGIN_PAGE, url: 'https://evil.example/de_DE/login' },
      { ...LOGIN_PAGE, url: 'https://menuelounge.com/de_DE/login-help' },
    ];
    for (const sender of otherSenders) {
      assert.deepEqual(await send({ type: 'credentials:load' }, sender), denied, sender.url);
      assert.deepEqual(
        await send({ type: 'credentials:save', user: 'a', pass: 'b' }, sender),
        denied,
        sender.url,
      );
    }
  });

  test('the popup and the login page may delete credentials; other pages may not', async () => {
    const { send, data, BHML } = await setUp();
    await BHML.vault.save('test.nutzer@example.com', 'geheim-123');
    assert.deepEqual(await send({ type: 'credentials:clear' }, CATALOG_PAGE), {
      ok: false,
      error: 'not allowed',
    });
    assert.ok(data.credsEnc);
    assert.deepEqual(await send({ type: 'credentials:clear' }, POPUP), { ok: true, result: null });
    assert.equal(data.credsEnc, undefined);
    assert.equal(data.credsConsent, 'ask');

    await BHML.vault.save('test.nutzer@example.com', 'geheim-123');
    const popupInTab = { ...POPUP, tab: { id: 9 }, frameId: 0 };
    assert.deepEqual(await send({ type: 'credentials:clear' }, popupInTab), {
      ok: true,
      result: null,
    });
    assert.equal(data.credsEnc, undefined);
  });

  test('a failing handler answers with the error instead of leaving the sender hanging', async () => {
    const { send } = await setUp();
    const response = await send({ type: 'credentials:save', user: '', pass: '' }, LOGIN_PAGE);
    assert.equal(response.ok, false);
    assert.match(response.error, /non-empty/);
  });
});

describe('an outdated worker', () => {
  // Chrome keeps the cached worker when the files are replaced and it is only restarted.
  const start = async (version, storage) => {
    const mock = createChrome({ storage });
    mock.chrome.runtime.getManifest = () => ({ version });
    const { fetch } = fakeFetch({});
    loadScripts({ chrome: mock.chrome, fetch, indexedDB: createIndexedDB() }, ['background.js']);
    await tick();
    return { reloads: mock.chrome.runtime.reloads, data: mock.data };
  };

  test('makes way for the new version, once', async () => {
    const { reloads, data } = await start('99.0.0');
    assert.equal(reloads, 1);
    assert.equal(data.reloadedFor, '99.0.0');
    assert.equal((await start('99.0.0', data)).reloads, 0, 'never a second time');
    assert.equal((await start('99.0.1', data)).reloads, 1, 'but for the version after it');
  });

  test('a current worker stays', async () => {
    const { chrome, data } = await setUp();
    assert.equal(chrome.runtime.reloads, 0);
    assert.equal(data.reloadedFor, undefined);
  });
});
