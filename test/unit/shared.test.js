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
  page,
} from '../helpers/site.js';

const load = (globals = {}) =>
  loadScripts({ chrome: createChrome().chrome, ...globals }, ['shared.js']).BHML;

const BHML = load();
const [dal, nudeln] = PRODUCTS;

const TODAY = new Date(2026, 11, 23, 10, 0); // Wed 23.12.2026, 10:00
const YESTERDAY = new Date(2026, 11, 22, 10, 0);
const TOMORROW = new Date(2026, 11, 24, 10, 0);
const order = (pickup, extra = {}) =>
  orderEntry({ product: dal, pickup, orderNumber: '100001', ...extra });

describe('date and time helpers', () => {
  test('format days the way the extension and the site need them', () => {
    assert.equal(BHML.ymd(new Date(2026, 0, 5)), '2026-01-05');
    assert.equal(BHML.deDate(new Date(2026, 0, 5)), '05.01.2026');
    assert.equal(BHML.hhmm(new Date(2026, 0, 5, 7, 3).getTime()), '07:03');
  });

  test('parseHm accepts times and rejects everything else', () => {
    assert.deepEqual(plain(BHML.parseHm('09:00')), [9, 0]);
    assert.deepEqual(plain(BHML.parseHm('7:05')), [7, 5]);
    assert.deepEqual(plain(BHML.parseHm('12:30:00')), [12, 30]);
    for (const bad of ['', null, undefined, '24:00', '12:60', '12', 'noon', '12:3']) {
      assert.equal(BHML.parseHm(bad), null, `parseHm(${JSON.stringify(bad)})`);
    }
  });

  test('hmToMinutes and atTimeMs fall back to midnight on bad input', () => {
    assert.equal(BHML.hmToMinutes('12:30'), 750);
    assert.equal(BHML.hmToMinutes('garbage'), 0);
    assert.equal(BHML.minutesOfDay(new Date(2026, 0, 5, 9, 15)), 555);
    assert.equal(BHML.atTimeMs('12:30', TODAY), new Date(2026, 11, 23, 12, 30).getTime());
    assert.equal(BHML.atTimeMs('garbage', TODAY), new Date(2026, 11, 23, 0, 0).getTime());
  });
});

describe('reminderDays', () => {
  const days = (stored) => plain(BHML.reminderDays(stored));

  test('defaults to Monday to Friday', () => {
    assert.deepEqual(days(undefined), [1, 2, 3, 4, 5]);
    assert.deepEqual(plain(BHML.DEFAULTS.reminderDays), [1, 2, 3, 4, 5]);
  });

  test('returns the stored days sorted and without duplicates', () => {
    assert.deepEqual(days([6, 0, 3, 3]), [0, 3, 6]);
    assert.deepEqual(days([]), [], 'an empty list is a choice, not a missing setting');
  });

  test('drops entries that are not weekdays', () => {
    assert.deepEqual(days([1, 7, -1, 2.5, '3', null, 5]), [1, 5]);
  });

  test('falls back to the default when the setting is not a list', () => {
    for (const damaged of [null, '1,2', 3, { 1: true }]) {
      assert.deepEqual(days(damaged), [1, 2, 3, 4, 5], JSON.stringify(damaged));
    }
  });

  test('never hands out the default list itself', () => {
    BHML.reminderDays(undefined).push(6);
    assert.deepEqual(days(undefined), [1, 2, 3, 4, 5]);
  });
});

describe('page tests', () => {
  test('recognise the pages regardless of the language prefix', () => {
    const { PAGE } = BHML;
    assert.ok(PAGE.isLogin('/de_DE/login') && PAGE.isLogin('/en/login'));
    assert.ok(!PAGE.isLogin('/de_DE/login-help') && !PAGE.isLogin('/de_DE/'));
    assert.ok(PAGE.isOrders('/de_DE/my-account/orders') && PAGE.isOrders('/en/my-account/orders'));
    assert.ok(!PAGE.isOrders('/de_DE/my-account/orders-archive'));
    assert.ok(PAGE.isCatalog('/de_DE/Betriebsverpflegung/c/10000'));
    assert.ok(!PAGE.isCatalog('/de_DE/Betriebsverpflegung/Hauptspeisen/c/10200'));
  });
});

describe('t()', () => {
  test('returns the localized message, with substitutions', () => {
    assert.equal(BHML.t('orderButton'), 'Bestellen');
    assert.equal(BHML.t('notifyButtonSnooze', 30), 'Snooze 30 Min');
    assert.match(BHML.t('notifyMessage', '12:30'), /Bestellende 12:30 Uhr/);
  });

  test('falls back to the key so a missing message is visible', () => {
    assert.equal(BHML.t('noSuchMessage'), 'noSuchMessage');
  });
});

describe('decodeHtmlEntities', () => {
  test('decodes named and numeric references and leaves unknown ones alone', () => {
    assert.equal(
      BHML.decodeHtmlEntities('K&auml;se &amp; Lauch &#39;x&#x27; &quot;y&quot; &lt;&gt; &#0;'),
      'K&auml;se & Lauch \'x\' "y" <> &#0;',
    );
  });
});

describe('parseOrderHistory', () => {
  test('reads the embedded order list', () => {
    const html = ordersPage({ orders: [order(TODAY), order(YESTERDAY, { product: nudeln })] });
    const parsed = BHML.parseOrderHistory(html);
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.orders.length, 2);
    assert.equal(parsed.orders[0].dateAndShift, '23.12.2026 13:00 Uhr');
    assert.equal(parsed.orders[1].product, 'Nudelpfanne Gartenart - mit Kräutern');
  });

  test('decodes entities inside the attribute', () => {
    const suppe = PRODUCTS.find((product) => product.name.includes('&'));
    const html = ordersPage({ orders: [order(TODAY, { product: suppe })] });
    assert.match(html, /K&auml;se|Käse &amp; Lauch/);
    assert.equal(BHML.parseOrderHistory(html).orders[0].product, 'Käse & Lauch Suppe');
  });

  test('also reads a double-quoted attribute with escaped quotes', () => {
    const json = JSON.stringify({ orders: [order(TODAY)] }).replaceAll('"', '&quot;');
    const html = `<div class="x" data-json-data="${json}" id="orderHistoryListGrid"></div>`;
    assert.equal(BHML.parseOrderHistory(html).orders.length, 1);
  });

  test('is not confused by ">" inside the JSON', () => {
    const entry = { ...order(TODAY), product: 'A > B' };
    const html = `<div id="orderHistoryListGrid" data-json-data='${JSON.stringify({ orders: [entry] })}'>`;
    assert.equal(BHML.parseOrderHistory(html).orders[0].product, 'A > B');
  });

  test('an empty or missing attribute means "no orders this month"', () => {
    assert.deepEqual(plain(BHML.parseOrderHistory(ordersPage({ orders: [] }))), {
      status: 'ok',
      orders: [],
    });
    assert.deepEqual(plain(BHML.parseOrderHistory('<div id="orderHistoryListGrid"></div>')), {
      status: 'ok',
      orders: [],
    });
  });

  test('recognises the login page', () => {
    assert.equal(BHML.parseOrderHistory(loginPage()).status, 'loggedout');
  });

  test('reports "unknown" for anything it cannot read', () => {
    const broken = `<div id="orderHistoryListGrid" data-json-data='{"orders":[{'>`;
    const noList = `<div id="orderHistoryListGrid" data-json-data='{"locales":{}}'>`;
    for (const html of [errorPage(), page({ body: '<p>Wartung</p>' }), broken, noList, null]) {
      assert.equal(BHML.parseOrderHistory(html).status, 'unknown');
    }
  });
});

describe('orderStatusOn', () => {
  const today = BHML.deDate(TODAY);
  const status = (html) => plain(BHML.orderStatusOn(html, today));

  test('an order picked up today counts as ordered', () => {
    const html = ordersPage({ orders: [order(YESTERDAY), order(TODAY)] });
    assert.deepEqual(status(html), { status: 'ordered', confident: true });
  });

  test('orders for other days do not', () => {
    const html = ordersPage({ orders: [order(YESTERDAY), order(TOMORROW, { placed: YESTERDAY })] });
    assert.deepEqual(status(html), { status: 'none', confident: true });
  });

  test('an order PLACED today for another day is not an order for today', () => {
    // Up to 3.5.4 any mention of today's date on the page silenced the reminder.
    const html = ordersPage({ orders: [order(TOMORROW, { placed: TODAY })] });
    assert.equal(BHML.mentionsDate(html, today), true);
    assert.deepEqual(status(html), { status: 'none', confident: true });
  });

  test('a month without orders is a confident "none"', () => {
    assert.deepEqual(status(ordersPage({ orders: [] })), { status: 'none', confident: true });
  });

  test('recognises the login page', () => {
    assert.deepEqual(status(loginPage()), { status: 'loggedout' });
  });

  test('falls back to "is the date printed anywhere" when the list is unreadable', () => {
    const printed = page({ body: `<table><tr><td>${today} 13:00 Uhr</td></tr></table>` });
    assert.deepEqual(status(printed), { status: 'ordered', confident: false });
    assert.deepEqual(status(page({ body: '<p>Wartung</p>' })), {
      status: 'none',
      confident: false,
    });
  });

  test('is not confident when an entry has no readable pickup date', () => {
    const html = ordersPage({ orders: [{ ...order(YESTERDAY), dateAndShift: undefined }] });
    assert.deepEqual(status(html), { status: 'none', confident: false });
  });

  test('matches whole dates only', () => {
    assert.equal(BHML.mentionsDate('am 23.12.2026 um', '23.12.2026'), true);
    assert.equal(BHML.mentionsDate('123.12.2026', '23.12.2026'), false);
    assert.equal(BHML.mentionsDate('23.12.20261', '23.12.2026'), false);
    assert.equal(BHML.mentionsDate('23x12y2026', '23.12.2026'), false);
  });
});

describe('parseCartDeadline', () => {
  const deadline = (html) => plain(BHML.parseCartDeadline(html, TODAY));

  test("finds today's deadline", () => {
    const html = cartPage({ items: [dal], deadline: '12:30', day: TODAY });
    assert.deepEqual(deadline(html), {
      status: 'date',
      time: new Date(2026, 11, 23, 12, 30).getTime(),
    });
  });

  test('takes the latest of several slots for today', () => {
    const slots = [
      { day: TODAY, code: '1', time: '11:30', deadline: '10:00' },
      { day: TODAY, code: '2', time: '15:00', deadline: '14:15' },
      { day: TOMORROW, code: '1', time: '18:00', deadline: '17:30' },
    ];
    const html = cartPage({ items: [dal], slots });
    assert.equal(deadline(html).time, new Date(2026, 11, 23, 14, 15).getTime());
  });

  test("does not take one slot's deadline for another's", () => {
    const html = cartPage({
      items: [dal],
      slots: [
        { day: TODAY, code: '1', deadline: '' },
        { day: TOMORROW, code: '1', deadline: '12:30' },
      ],
    });
    assert.deepEqual(deadline(html), { status: 'noslot' });
  });

  test('slots for other days only mean "nothing orderable today"', () => {
    const html = cartPage({ items: [dal], deadline: '12:30', day: TOMORROW });
    assert.deepEqual(deadline(html), { status: 'noslot' });
  });

  test('the error page the site shows for an empty cart is "unknown"', () => {
    assert.deepEqual(deadline(errorPage()), { status: 'unknown' });
    assert.deepEqual(deadline(null), { status: 'unknown' });
  });

  test('recognises the login page', () => {
    assert.deepEqual(deadline(loginPage()), { status: 'loggedout' });
  });
});

describe('site requests', () => {
  test('fetchHtml sends the session and returns the body', async () => {
    const seen = [];
    const fetch = async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, text: async () => '<p>hi</p>' };
    };
    assert.equal(await load({ fetch }).fetchHtml('https://menuelounge.com/x'), '<p>hi</p>');
    assert.equal(seen[0].init.credentials, 'include');
    assert.equal(seen[0].init.cache, 'no-store');
    assert.ok(seen[0].init.signal, 'requests must time out');
  });

  test('fetchHtml returns null on HTTP errors and network failures', async () => {
    const { fetch } = fakeFetch({
      '/gone': { status: 500, body: errorPage() },
      '/down': new Error(),
    });
    const api = load({ fetch });
    assert.equal(await api.fetchHtml('https://menuelounge.com/gone'), null);
    assert.equal(await api.fetchHtml('https://menuelounge.com/down'), null);
  });

  test('fetchOrderStatus reads the order history page', async () => {
    const { fetch, calls } = fakeFetch({
      '/de_DE/my-account/orders': ordersPage({ orders: [order(TODAY)] }),
    });
    assert.deepEqual(plain(await load({ fetch }).fetchOrderStatus(TODAY)), {
      status: 'ordered',
      confident: true,
    });
    assert.equal(calls[0].url, 'https://menuelounge.com/de_DE/my-account/orders');
  });

  test('fetchOrderStatus is "unknown" when the page cannot be loaded', async () => {
    const { fetch } = fakeFetch({ '/de_DE/my-account/orders': { status: 503 } });
    assert.deepEqual(plain(await load({ fetch }).fetchOrderStatus(TODAY)), { status: 'unknown' });
  });
});

describe('languages', () => {
  const loadShared = (routes = {}) => {
    const mock = createChrome();
    const { fetch, calls } = fakeFetch(routes);
    const { BHML: shared } = loadScripts({ chrome: mock.chrome, fetch }, ['shared.js']);
    return { shared, calls };
  };

  test('a path tells the language of the site', () => {
    const { shared } = loadShared();
    assert.equal(shared.languageOfPath('/en_DE/cart'), 'en');
    assert.equal(shared.languageOfPath('/de_DE/'), 'de');
    assert.equal(shared.languageOfPath('/en'), 'en');
    assert.equal(shared.languageOfPath('/entries'), null);
    assert.equal(shared.languageOfPath('/'), null);
  });

  test("so does one of the site's language codes", () => {
    const { shared } = loadShared();
    assert.deepEqual(['de_DE', 'en_DE', 'en', 'de-DE'].map(shared.languageOf), [
      ...['de', 'en', 'en', 'de'],
    ]);
    assert.deepEqual(['fr_FR', 'deutsch', '', null, undefined].map(shared.languageOf), [
      ...[null, null, null, null, null],
    ]);
  });

  test('each language has its own paths; German is the default', () => {
    const { shared } = loadShared();
    assert.equal(shared.sitePaths('en').catalog, '/en_DE/Business-Catering/c/10000');
    assert.equal(shared.siteUrls('en').login, 'https://menuelounge.com/en_DE/login');
    assert.equal(shared.sitePaths(null).orders, '/de_DE/my-account/orders');
    assert.equal(shared.sitePaths('toString').cart, '/de_DE/cart');
    assert.ok(shared.PAGE.isCatalog('/en_DE/Business-Catering/c/10000'));
    assert.ok(!shared.PAGE.isCatalog('/en_DE/Business-Catering/Main-menus/c/10200'));
  });

  test('another language is loaded, then fills its placeholders', async () => {
    const { shared, calls } = loadShared({
      '/_locales/en/messages.json': JSON.stringify(TABLES.en),
    });
    await shared.useLanguage('de');
    assert.equal(calls.length, 0, 'the browser speaks German already');
    await shared.useLanguage('en');
    assert.equal(shared.t('notifyButtonSnooze', 45), 'Snooze 45 min');
    assert.equal(shared.t('ratingGroupLabel', 'Dal $& $1'), 'Your rating: Dal $& $1');
    await shared.useLanguage(null);
    assert.equal(shared.t('notifyButtonSkip'), 'Heute überspringen');
  });
});
