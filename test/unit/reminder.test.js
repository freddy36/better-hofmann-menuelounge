import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { TABLES, createChrome } from '../helpers/chrome-mock.js';
import { fakeFetch, loadScripts, plain } from '../helpers/load.js';
import {
  PRODUCTS,
  cartPage,
  errorPage,
  loginPage,
  orderEntry,
  ordersPage,
} from '../helpers/site.js';

const [dal] = PRODUCTS;
const at = (hours, minutes = 0) => new Date(2026, 11, 23, hours, minutes); // Wed 23.12.2026
const TODAY = at(10);
const YESTERDAY = new Date(2026, 11, 22, 10);
const TOMORROW = new Date(2026, 11, 24, 10);
const SATURDAY = new Date(2026, 11, 26, 10);
const SUNDAY = new Date(2026, 11, 27, 10);
const MONDAY = new Date(2026, 11, 28, 10);
const order = (pickup, extra = {}) =>
  orderEntry({ product: dal, pickup, orderNumber: '100001', ...extra });

const CART = '/de_DE/cart';
const ORDERS = '/de_DE/my-account/orders';
const EMPTY_CART = { status: 500, body: errorPage() };

/** Turns the test double into Firefox, as far as it matters here. */
const likeFirefox = ({ runtime, notifications }) => {
  runtime.getURL = (path) => `moz-extension://0a1b2c3d/${path}`;
  const { create } = notifications;
  notifications.create = (id, options, callback) => {
    for (const property of ['buttons', 'requireInteraction']) {
      if (property in options) throw new Error(`Type error for parameter options (${property})`);
    }
    create(id, options, callback);
  };
};

/**
 * @param {{storage?: object, cart?: unknown, orders?: object[] | unknown, firefox?: boolean}} [world]
 */
const setUp = ({ storage = {}, cart = EMPTY_CART, orders = [], firefox = false } = {}) => {
  const mock = createChrome({ storage });
  if (firefox) likeFirefox(mock.chrome);
  const { fetch, calls } = fakeFetch({
    [CART]: cart,
    '/_locales/en/messages.json': JSON.stringify(TABLES.en),
    [ORDERS]: Array.isArray(orders) ? ordersPage({ orders }) : orders,
  });
  const { BHML } = loadScripts({ chrome: mock.chrome, fetch }, [
    'shared.js',
    'background/reminder.js',
  ]);
  const { notifications, tabs } = mock.chrome;
  return {
    reminder: BHML.reminder,
    CHECK: BHML.CHECK,
    data: mock.data,
    notifications,
    tabs,
    calls,
  };
};

describe('reminder check: when it stays quiet', () => {
  test('switched off', async () => {
    const { reminder, CHECK, calls } = setUp({ storage: { reminderEnabled: false } });
    assert.equal(await reminder.check(TODAY), CHECK.disabled);
    assert.equal(calls.length, 0, 'no request when nothing will be shown');
  });

  test('skipped for today', async () => {
    const { reminder, CHECK, calls } = setUp({ storage: { skipDate: '2026-12-23' } });
    assert.equal(await reminder.check(TODAY), CHECK.skipped);
    assert.equal(calls.length, 0);
  });

  test("yesterday's skip no longer counts", async () => {
    const { reminder, CHECK } = setUp({ storage: { skipDate: '2026-12-22' } });
    assert.equal(await reminder.check(TODAY), CHECK.reminded);
  });

  test('snoozed', async () => {
    const { reminder, CHECK } = setUp({ storage: { snoozeUntil: at(10, 30).getTime() } });
    assert.equal(await reminder.check(at(10, 15)), CHECK.snoozed);
    assert.equal(await reminder.check(at(10, 31)), CHECK.reminded);
  });

  test('before the configured start time', async () => {
    const { reminder, CHECK } = setUp({ storage: { notifyAfter: '09:30' } });
    assert.equal(await reminder.check(at(9, 29)), CHECK.tooEarly);
    assert.equal(await reminder.check(at(9, 30)), CHECK.reminded);
  });

  test('after the deadline: clears a reminder that is still showing', async () => {
    const { reminder, CHECK, notifications, calls } = setUp();
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});
    assert.equal(await reminder.check(at(12, 31)), CHECK.deadlinePassed);
    assert.equal(notifications.shown.size, 0);
    assert.ok(!calls.some((call) => call.url.endsWith(ORDERS)), 'order history is not needed');
  });

  test('already ordered: clears the reminder', async () => {
    const { reminder, CHECK, notifications, data } = setUp({ orders: [order(TODAY)] });
    notifications.shown.set(reminder.NOTIFICATION.urgent, {});
    assert.equal(await reminder.check(TODAY), CHECK.ordered);
    assert.equal(notifications.shown.size, 0);
    assert.equal(data.ignoredCount, undefined);
  });

  test('nothing orderable today: clears what is still showing', async () => {
    const cart = cartPage({ items: [dal], deadline: '12:30', day: TOMORROW });
    const { reminder, CHECK, notifications } = setUp({ cart });
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});
    assert.equal(await reminder.check(TODAY), CHECK.noSlot);
    assert.equal(notifications.shown.size, 0);
  });

  test('order history unreachable: tries again next time', async () => {
    const { reminder, CHECK, notifications } = setUp({ orders: { status: 503 } });
    assert.equal(await reminder.check(TODAY), CHECK.unknown);
    assert.equal(notifications.shown.size, 0);
  });
});

describe('reminder check: weekdays', () => {
  test('by default it reminds from Monday to Friday', async () => {
    const { reminder, CHECK, calls, notifications } = setUp();
    assert.equal(await reminder.check(SATURDAY), CHECK.dayOff);
    assert.equal(await reminder.check(SUNDAY), CHECK.dayOff);
    assert.equal(calls.length, 0, 'no request on a day off');
    assert.equal(notifications.shown.size, 0);
    assert.equal(await reminder.check(MONDAY), CHECK.reminded);
  });

  test('the chosen days are respected', async () => {
    // Saturday and Wednesday only.
    const { reminder, CHECK } = setUp({ storage: { reminderDays: [6, 3] } });
    assert.equal(await reminder.check(SATURDAY), CHECK.reminded);
    assert.equal(await reminder.check(SUNDAY), CHECK.dayOff);
    assert.equal(await reminder.check(MONDAY), CHECK.dayOff);
    assert.equal(await reminder.check(at(10, 20)), CHECK.reminded);
  });

  test('no day chosen means no reminder at all', async () => {
    const { reminder, CHECK } = setUp({ storage: { reminderDays: [] } });
    for (const day of [TODAY, SATURDAY, SUNDAY, MONDAY]) {
      assert.equal(await reminder.check(day), CHECK.dayOff);
    }
  });

  test('a damaged setting falls back to Monday to Friday', async () => {
    for (const reminderDays of ['1,2,3', null, 7, { 3: true }]) {
      const { reminder, CHECK } = setUp({ storage: { reminderDays } });
      assert.equal(await reminder.check(TODAY), CHECK.reminded, JSON.stringify(reminderDays));
      assert.equal(await reminder.check(SATURDAY), CHECK.dayOff, JSON.stringify(reminderDays));
    }
  });

  test('"switched off" wins over the weekday', async () => {
    const { reminder, CHECK } = setUp({ storage: { reminderEnabled: false } });
    assert.equal(await reminder.check(SATURDAY), CHECK.disabled);
  });
});

describe('reminder check: signed out', () => {
  // Signed out, both pages answer with the login form.
  const signedOut = (storage = {}) => setUp({ storage, cart: loginPage(), orders: loginPage() });

  test('asks to sign in instead of staying silent', async () => {
    // Up to 3.6.0 a signed-out user was never reminded of anything.
    const { reminder, CHECK, notifications, data, calls } = signedOut();
    assert.equal(await reminder.check(TODAY), CHECK.loggedOut);

    assert.deepEqual([...notifications.shown.keys()], [reminder.NOTIFICATION.login]);
    const shown = notifications.shown.get(reminder.NOTIFICATION.login);
    assert.equal(shown.title, 'MenueLounge – bitte anmelden');
    assert.match(shown.message, /^Abgemeldet – .*Bestellende 12:30 Uhr/);
    assert.deepEqual(plain(shown.buttons), [
      { title: 'Snooze 30 Min' },
      { title: 'Heute überspringen' },
    ]);
    assert.equal(shown.requireInteraction, false);
    assert.equal(data.ignoredCount, 1);
    assert.ok(!calls.some((call) => call.url.endsWith(ORDERS)), 'one request was enough');
  });

  test('also when only the order history asks for a sign-in', async () => {
    // The cart of a signed-out visitor may just be "empty" (an error page).
    const { reminder, CHECK, notifications } = setUp({ orders: loginPage() });
    assert.equal(await reminder.check(TODAY), CHECK.loggedOut);
    assert.ok(notifications.shown.has(reminder.NOTIFICATION.login));
  });

  test('replaces a "not ordered" reminder that is still showing', async () => {
    const { reminder, notifications } = signedOut();
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});
    notifications.shown.set(reminder.NOTIFICATION.urgent, {});
    await reminder.check(TODAY);
    assert.deepEqual([...notifications.shown.keys()], [reminder.NOTIFICATION.login]);
  });

  test('turns urgent near the fallback deadline once a notification was ignored', async () => {
    const storage = { ignoredCount: 1, ignoredDate: '2026-12-23', fallbackDeadline: '11:30' };
    const { reminder, CHECK, notifications, data } = signedOut(storage);
    assert.equal(await reminder.check(at(11, 5)), CHECK.loggedOut);

    assert.deepEqual([...notifications.shown.keys()], [reminder.NOTIFICATION.loginUrgent]);
    const shown = notifications.shown.get(reminder.NOTIFICATION.loginUrgent);
    assert.match(shown.title, /Bestellschluss um 11:30 – bitte anmelden/);
    assert.match(shown.message, /10 Min später/);
    assert.deepEqual(plain(shown.buttons), [
      { title: 'Jetzt anmelden' },
      { title: 'Heute überspringen' },
    ]);
    assert.equal(shown.requireInteraction, true);
    assert.equal(data.ignoredCount, 1, 'urgent notifications are not counted');
  });

  test('stays quiet when it would not remind anyway', async () => {
    const quiet = [
      [{ reminderEnabled: false }, TODAY, 'disabled'],
      [{}, SATURDAY, 'dayOff'],
      [{ skipDate: '2026-12-23' }, TODAY, 'skipped'],
      [{ snoozeUntil: at(10, 30).getTime() }, TODAY, 'snoozed'],
      [{}, at(8, 59), 'tooEarly'],
    ];
    for (const [storage, when, expected] of quiet) {
      const { reminder, notifications, calls } = signedOut(storage);
      assert.equal(await reminder.check(when), expected);
      assert.equal(notifications.shown.size, 0, expected);
      assert.equal(calls.length, 0, expected);
    }
  });

  test('after the fallback deadline: takes the notification down', async () => {
    const { reminder, CHECK, notifications } = signedOut();
    notifications.shown.set(reminder.NOTIFICATION.loginUrgent, {});
    assert.equal(await reminder.check(at(12, 31)), CHECK.deadlinePassed);
    assert.equal(notifications.shown.size, 0);
  });

  test("does not ask when today's order was already seen", async () => {
    const world = setUp({ orders: [order(TODAY)] });
    assert.equal(await world.reminder.check(TODAY), world.CHECK.ordered);
    assert.equal(world.data.orderedDate, '2026-12-23');

    const { reminder, CHECK, notifications } = signedOut({ orderedDate: '2026-12-23' });
    notifications.shown.set(reminder.NOTIFICATION.reminder, {}); // left over from before the order
    assert.equal(await reminder.check(at(10, 10)), CHECK.ordered);
    assert.equal(notifications.shown.size, 0);
  });

  test("…but yesterday's order does not count", async () => {
    const { reminder, CHECK } = signedOut({ orderedDate: '2026-12-22' });
    assert.equal(await reminder.check(TODAY), CHECK.loggedOut);
  });

  test('a cancelled order is forgotten again', async () => {
    const { reminder, CHECK, data } = setUp({ storage: { orderedDate: '2026-12-23' } });
    assert.equal(await reminder.check(TODAY), CHECK.reminded);
    assert.equal(data.orderedDate, undefined);
  });

  test('signing in takes the notification down, and only that one', async () => {
    const { reminder, notifications } = signedOut();
    await reminder.check(TODAY);
    notifications.shown.set(reminder.NOTIFICATION.loginUrgent, {});
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});
    notifications.shown.set(reminder.NOTIFICATION.test, {});

    await reminder.onSignedIn();
    assert.deepEqual(
      [...notifications.shown.keys()],
      [reminder.NOTIFICATION.reminder, reminder.NOTIFICATION.test],
    );
  });

  test('once signed in again, the next check reminds as usual', async () => {
    const mock = createChrome();
    let signedIn = false;
    const page = (path) => () => (signedIn ? path : loginPage());
    const { fetch } = fakeFetch({
      [CART]: page(EMPTY_CART),
      [ORDERS]: page(ordersPage({ orders: [] })),
    });
    const { BHML } = loadScripts({ chrome: mock.chrome, fetch }, [
      'shared.js',
      'background/reminder.js',
    ]);
    const { shown } = mock.chrome.notifications;

    assert.equal(await BHML.reminder.check(TODAY), 'loggedOut');
    signedIn = true;
    assert.equal(await BHML.reminder.check(at(10, 10)), 'reminded');
    assert.deepEqual([...shown.keys()], [BHML.reminder.NOTIFICATION.reminder]);
    assert.equal(mock.data.ignoredCount, 2, 'both notifications count as ignored');
  });
});

describe('reminder check: reminding', () => {
  test('nothing ordered: shows a reminder with the fallback deadline', async () => {
    const { reminder, CHECK, notifications, data } = setUp({ orders: [order(YESTERDAY)] });
    assert.equal(await reminder.check(TODAY), CHECK.reminded);

    const shown = notifications.shown.get(reminder.NOTIFICATION.reminder);
    assert.equal(shown.title, 'MenueLounge – noch nicht bestellt');
    assert.match(shown.message, /Bestellende 12:30 Uhr/);
    assert.deepEqual(plain(shown.buttons), [
      { title: 'Snooze 30 Min' },
      { title: 'Heute überspringen' },
    ]);
    assert.equal(shown.requireInteraction, false);
    assert.equal(data.ignoredCount, 1);
    assert.equal(data.ignoredDate, '2026-12-23');
  });

  test('uses the deadline from the cart when the site shows one', async () => {
    const cart = cartPage({ items: [dal], deadline: '11:45', day: TODAY });
    const { reminder, notifications } = setUp({ cart });
    await reminder.check(TODAY);
    assert.match(notifications.shown.get(reminder.NOTIFICATION.reminder).message, /11:45/);
  });

  test('an order placed today for tomorrow does not silence it', async () => {
    const { reminder, CHECK } = setUp({ orders: [order(TOMORROW, { placed: TODAY })] });
    assert.equal(await reminder.check(TODAY), CHECK.reminded);
  });

  test('turns urgent near the deadline once a reminder was ignored today', async () => {
    const storage = { ignoredCount: 1, ignoredDate: '2026-12-23', snoozeMin: 15 };
    const { reminder, CHECK, notifications, data } = setUp({ storage });
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});

    assert.equal(await reminder.check(at(12, 5)), CHECK.remindedPersistent);
    assert.equal(notifications.shown.has(reminder.NOTIFICATION.reminder), false);
    const shown = notifications.shown.get(reminder.NOTIFICATION.urgent);
    assert.match(shown.title, /Bestellschluss um 12:30/);
    assert.match(shown.message, /10 Min später/);
    assert.deepEqual(plain(shown.buttons), [
      { title: 'Jetzt bestellen' },
      { title: 'Heute überspringen' },
    ]);
    assert.equal(shown.requireInteraction, true);
    assert.equal(data.ignoredCount, 1, 'urgent reminders are not counted');
  });

  test('stays a normal reminder near the deadline if none was ignored yet', async () => {
    const { reminder, CHECK } = setUp();
    assert.equal(await reminder.check(at(12, 5)), CHECK.reminded);
  });

  test("yesterday's ignored reminders do not make today's first one urgent", async () => {
    // Up to 3.5.4 the counter was never reset: it carried over from day to day.
    const storage = { ignoredCount: 5, ignoredDate: '2026-12-22' };
    const { reminder, CHECK, data } = setUp({ storage });
    assert.equal(await reminder.check(at(12, 5)), CHECK.reminded);
    assert.equal(data.ignoredCount, 1);
    assert.equal(data.ignoredDate, '2026-12-23');
  });

  test('counts every ignored reminder of the day', async () => {
    const { reminder, data } = setUp();
    await reminder.check(at(10, 0));
    await reminder.check(at(10, 10));
    await reminder.check(at(10, 20));
    assert.equal(data.ignoredCount, 3);
  });

  test('concurrent checks share one run', async () => {
    const { reminder, calls, data } = setUp();
    const results = await Promise.all([reminder.check(TODAY), reminder.check(TODAY)]);
    assert.deepEqual(results, ['reminded', 'reminded']);
    assert.equal(calls.filter((call) => call.url.endsWith(CART)).length, 1);
    assert.equal(data.ignoredCount, 1);
  });
});

describe('answering a reminder', () => {
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 2000);

  test('reminder button 1 snoozes for the configured time', async () => {
    const { reminder, data, notifications } = setUp({ storage: { snoozeMin: 45 } });
    notifications.shown.set(reminder.NOTIFICATION.reminder, {});
    await reminder.onButtonClicked(reminder.NOTIFICATION.reminder, 0);
    close(data.snoozeUntil, Date.now() + 45 * 60_000);
    assert.equal(notifications.shown.size, 0);
  });

  test('button 2 skips today, on every kind', async () => {
    for (const kind of ['reminder', 'urgent', 'login', 'loginUrgent']) {
      const { reminder, data, tabs } = setUp();
      await reminder.onButtonClicked(reminder.NOTIFICATION[kind], 1);
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      assert.equal(data.skipDate, today);
      assert.equal(tabs.created.length, 0);
    }
  });

  test('urgent button 1 opens the catalog', async () => {
    const { reminder, tabs, data } = setUp();
    await reminder.onButtonClicked(reminder.NOTIFICATION.urgent, 0);
    assert.equal(tabs.created[0].url, 'https://menuelounge.com/de_DE/Betriebsverpflegung/c/10000');
    assert.equal(data.snoozeUntil, undefined);
  });

  test('clicking a reminder opens the catalog; clicking an urgent one postpones it briefly', async () => {
    const first = setUp();
    await first.reminder.onClicked(first.reminder.NOTIFICATION.reminder);
    assert.equal(first.tabs.created.length, 1);

    const second = setUp();
    await second.reminder.onClicked(second.reminder.NOTIFICATION.urgent);
    assert.equal(second.tabs.created.length, 0);
    close(second.data.snoozeUntil, Date.now() + 10 * 60_000);
  });

  test('a sign-in notification snoozes like a reminder', async () => {
    const { reminder, data, notifications, tabs } = setUp({ storage: { snoozeMin: 20 } });
    notifications.shown.set(reminder.NOTIFICATION.login, {});
    await reminder.onButtonClicked(reminder.NOTIFICATION.login, 0);
    close(data.snoozeUntil, Date.now() + 20 * 60_000);
    assert.equal(notifications.shown.size, 0);
    assert.equal(tabs.created.length, 0);
  });

  test('clicking a sign-in notification, or its urgent "Jetzt anmelden", opens the login page', async () => {
    const first = setUp();
    await first.reminder.onClicked(first.reminder.NOTIFICATION.login);
    assert.deepEqual(plain(first.tabs.created), [
      { url: 'https://menuelounge.com/de_DE/login', active: true },
    ]);
    assert.equal(first.data.snoozeUntil, undefined);

    const second = setUp();
    await second.reminder.onButtonClicked(second.reminder.NOTIFICATION.loginUrgent, 0);
    assert.equal(second.tabs.created[0].url, 'https://menuelounge.com/de_DE/login');
  });

  test('clicking an urgent sign-in notification postpones it briefly', async () => {
    const { reminder, data, tabs } = setUp();
    await reminder.onClicked(reminder.NOTIFICATION.loginUrgent);
    assert.equal(tabs.created.length, 0);
    close(data.snoozeUntil, Date.now() + 10 * 60_000);
  });

  test("other notifications are none of the reminder's business", async () => {
    const { reminder, data, tabs } = setUp();
    await reminder.onClicked(reminder.NOTIFICATION.test);
    await reminder.onButtonClicked('someone-else', 0);
    assert.equal(tabs.created.length, 0);
    assert.deepEqual(data, {});
  });
});

describe('test notification', () => {
  test('reports success as null', async () => {
    const { reminder, notifications } = setUp();
    assert.equal(await reminder.sendTest(), null);
    assert.match(
      notifications.shown.get(reminder.NOTIFICATION.test).message,
      /Test-Benachrichtigung/,
    );
  });
});

describe('language of the notifications', () => {
  test('follows the language last used on the site', async () => {
    const { reminder, notifications, tabs } = setUp({ storage: { siteLanguage: 'en' } });
    await reminder.check(TODAY);
    const shown = notifications.shown.get(reminder.NOTIFICATION.reminder);
    assert.equal(shown.title, 'MenueLounge: nothing ordered yet');
    assert.match(shown.message, /orders close at 12:30/);
    assert.deepEqual(plain(shown.buttons), [{ title: 'Snooze 30 min' }, { title: 'Skip today' }]);
    await reminder.onClicked(reminder.NOTIFICATION.reminder);
    assert.equal(tabs.created[0].url, 'https://menuelounge.com/en_DE/Business-Catering/c/10000');
  });

  test("is the browser's while the site has not been visited", async () => {
    const { reminder, notifications } = setUp();
    await reminder.check(TODAY);
    const shown = notifications.shown.get(reminder.NOTIFICATION.reminder);
    assert.equal(shown.title, 'MenueLounge – noch nicht bestellt');
  });
});

describe('reminder in Firefox, whose notifications have no buttons', () => {
  test('comes without them, and does not insist near the deadline', async () => {
    for (const [orders, kind] of [
      [[], 'reminder'],
      [loginPage(), 'login'],
    ]) {
      const { reminder, CHECK, notifications, data, tabs } = setUp({
        firefox: true,
        storage: { ignoredDate: '2026-12-23', ignoredCount: 1 },
        cart: kind === 'login' ? loginPage() : EMPTY_CART,
        orders,
      });
      const result = await reminder.check(at(12, 15)); // the fallback deadline is 12:30
      assert.equal(result, kind === 'login' ? CHECK.loggedOut : CHECK.reminded);
      const id = reminder.NOTIFICATION[kind];
      assert.deepEqual([...notifications.shown.keys()], [id]);
      assert.deepEqual(Object.keys(notifications.shown.get(id)).sort(), [
        ...['iconUrl', 'message', 'priority', 'title', 'type'],
      ]);
      assert.equal(data.ignoredCount, 2);

      await reminder.onClicked(id);
      assert.equal(tabs.created.length, 1, 'a click leads to the site, as in Chrome');
    }
  });

  test('the test notification works, too', async () => {
    const { reminder, notifications } = setUp({ firefox: true });
    assert.equal(await reminder.sendTest(), null);
    assert.equal(notifications.shown.size, 1);
  });
});
