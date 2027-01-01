import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { closeAllPages, openPage, sleep } from '../helpers/dom.js';
import { fakeFetch } from '../helpers/load.js';
import {
  CSRF,
  PRODUCTS,
  catalogPage,
  errorPage,
  homePage,
  inEnglish,
  loginPage,
  orderDetailsPopup,
  orderEntry,
  ordersPage,
  page,
  productPage,
} from '../helpers/site.js';

afterEach(closeAllPages);

const SITE = 'https://menuelounge.com';
const URLS = {
  home: `${SITE}/de_DE/`,
  catalog: `${SITE}/de_DE/Betriebsverpflegung/c/10000`,
  orders: `${SITE}/de_DE/my-account/orders`,
};
const ENGLISH_URLS = {
  catalog: `${SITE}/en_DE/Business-Catering/c/10000`,
  orders: `${SITE}/en_DE/my-account/orders`,
  product: `${SITE}/en_DE/x/p/000000000000040001`,
};
const ORDERS_PATH = '/de_DE/my-account/orders';
const [dal, nudeln, suppe, taler, lauch] = PRODUCTS;
const RATING = { good: 1, neutral: 0, bad: -1 };

const TODAY = new Date();
const YESTERDAY = new Date(Date.now() - 24 * 3600 * 1000);
const order = (product, pickup, orderNumber = '100001') =>
  orderEntry({ product, pickup, orderNumber });

const widgetFor = (view, code) => view.$$('.bhml-rate').find((w) => w.dataset.code === code);
const rateButton = (widget, name) => widget.querySelector(`[data-rating="${RATING[name]}"]`);
/** The names of the ratings whose buttons are pressed. */
const pressed = (widget) =>
  Object.keys(RATING).filter(
    (name) => rateButton(widget, name).getAttribute('aria-pressed') === 'true',
  );

const SAVE_DELAY = 320; // > the scripts' own 250 ms write delay

describe('ratings on product tiles', () => {
  test('every tile gets exactly one control, unavailable products included', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    assert.equal(view.$$('.product__item').length, PRODUCTS.length);
    assert.equal(view.$$('.bhml-rate').length, PRODUCTS.length);
    for (const product of PRODUCTS) {
      const widget = widgetFor(view, product.code);
      assert.ok(widget, product.name);
      assert.deepEqual({ ...widget.dataset }, { code: product.code }, 'its ID, not its name');
      assert.equal(widget.querySelectorAll('button.bhml-rate__btn').length, 3);
    }

    view.BHML.ratings.annotateCatalog();
    assert.equal(view.$$('.bhml-rate').length, PRODUCTS.length, 'running again adds nothing');
    assert.deepEqual(view.errors, []);
  });

  test('carousel tiles work too, whatever the product is called', async () => {
    const view = await openPage({ html: homePage(), url: URLS.home });
    assert.equal(view.$$('.carousel__item .bhml-rate').length, PRODUCTS.length);
    // "Mehrkorn…" contains "mehr", which the fallback name heuristic rejects.
    assert.ok(widgetFor(view, taler.code));
  });

  test('controls are real, labelled buttons', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    const widget = widgetFor(view, dal.code);
    assert.equal(widget.getAttribute('role'), 'group');
    assert.equal(widget.getAttribute('aria-label'), 'Eigene Bewertung: Linsen-Dal mit Reis');
    assert.deepEqual(
      [...widget.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')),
      ['Gut', 'Neutral', 'Nicht nochmal'],
    );
    assert.ok([...widget.querySelectorAll('button')].every((button) => button.type === 'button'));
  });

  test('clicking rates, clicking again clears, and "bad" marks the tile', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    const widget = widgetFor(view, dal.code);
    const tile = widget.closest('.product__item');

    view.click(rateButton(widget, 'good'));
    await sleep(20);
    assert.deepEqual(pressed(widget), ['good']);
    const [, time] = view.data.ratings[dal.code];
    assert.deepEqual(view.data.ratings, { [dal.code]: [RATING.good, time] });
    assert.ok(Math.abs(time - Date.now() / 1000) < 10, 'with the time of the click, in seconds');
    assert.equal(tile.classList.contains('bhml-tile--disliked'), false);

    view.click(rateButton(widget, 'bad'));
    await sleep(20);
    assert.deepEqual(pressed(widget), ['bad']);
    assert.equal(view.data.ratings[dal.code][0], RATING.bad);
    assert.equal(tile.classList.contains('bhml-tile--disliked'), true);

    view.click(rateButton(widget, 'bad'));
    await sleep(20);
    assert.deepEqual(pressed(widget), []);
    // Other browsers have to hear of it, so the removal is remembered.
    assert.equal(view.data.ratings[dal.code][0], null);
    assert.ok(view.data.ratings[dal.code][1] > time);
    assert.equal(tile.classList.contains('bhml-tile--disliked'), false);

    view.click(rateButton(widget, 'neutral'));
    await sleep(20);
    assert.deepEqual(pressed(widget), ['neutral'], 'and it can be rated again');
  });

  test('a click on the control does not reach the tile', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    const widget = widgetFor(view, dal.code);
    let tileClicks = 0;
    widget.closest('.product__item').addEventListener('click', () => tileClicks++);
    view.click(rateButton(widget, 'neutral'));
    assert.equal(tileClicks, 0);
  });

  test('stored ratings are shown on load', async () => {
    const storage = { ratings: { [suppe.code]: [RATING.bad, 5] } };
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, storage });
    const widget = widgetFor(view, suppe.code);
    assert.deepEqual(pressed(widget), ['bad']);
    assert.ok(widget.closest('.product__item').classList.contains('bhml-tile--disliked'));
    assert.deepEqual(pressed(widgetFor(view, dal.code)), []);
  });

  test('remembers which product ID belongs to which name', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    await sleep(SAVE_DELAY);
    assert.deepEqual(view.data.productIds, {
      de: {
        'linsen-dal mit reis': dal.code,
        "nudelpfanne 'gartenart' - mit kräutern": nudeln.code,
        kartoffelsuppe: suppe.code,
        'mehrkorn-gemüsetaler': taler.code,
        'käse & lauch suppe': lauch.code,
      },
    });
  });

  test("ratings from another tab are neither lost nor overwritten by this tab's copy", async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    // Another tab rates a product after this tab has loaded its copy.
    await view.chromeMock.chrome.storage.local.set({
      ratings: { [nudeln.code]: [RATING.bad, 5] },
    });
    assert.deepEqual(pressed(widgetFor(view, nudeln.code)), ['bad'], 'this tab repaints');

    view.click(rateButton(widgetFor(view, dal.code), 'good'));
    await sleep(20);
    assert.deepEqual(Object.keys(view.data.ratings).sort(), [dal.code, nudeln.code]);
  });

  test('odd product names cannot corrupt the stored maps', async () => {
    const odd = [
      { code: '000000000000049001', name: 'constructor', slug: 'c', available: true },
      { code: '000000000000049002', name: '__proto__', slug: 'p', available: true },
    ];
    const view = await openPage({ html: catalogPage({ products: odd }), url: URLS.catalog });
    assert.equal(view.$$('.bhml-rate').length, 2);
    view.click(rateButton(widgetFor(view, odd[0].code), 'good'));
    await sleep(SAVE_DELAY);
    assert.deepEqual(Object.keys(view.data.ratings), [odd[0].code]);
    assert.equal(view.data.productIds.de.constructor, odd[0].code);
  });
});

describe('ratings in the order history', () => {
  const history = [order(dal, TODAY, '100001'), order(nudeln, YESTERDAY, '100002')];
  const popups = () =>
    fakeFetch({
      '/searchOrderPopup/100001': orderDetailsPopup(dal),
      '/searchOrderPopup/100002': orderDetailsPopup(nudeln),
    });

  test('each order line gets a control between the details link and the article name', async () => {
    const { fetch } = popups();
    const view = await openPage({
      html: ordersPage({ orders: history, rendered: true }),
      url: URLS.orders,
      fetch,
    });
    const lines = view.$$('#orderHistoryListGrid tbody .row');
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.ok(line.classList.contains('bhml-order-item'));
      const [details, widget, name] = line.children;
      assert.ok(details.querySelector('.js-display-details-order'));
      assert.ok(widget.classList.contains('bhml-rate'));
      assert.ok(name.textContent.trim().length > 0);
      assert.equal(name.querySelector('.bhml-rate'), null, 'the name column stays plain text');
    }
    view.BHML.ratings.annotateOrders();
    assert.equal(view.$$('.bhml-rate').length, 2, 'running again adds nothing');
  });

  test("looks up product IDs it does not know yet in the order's details", async () => {
    const { fetch, calls } = popups();
    const view = await openPage({
      html: ordersPage({ orders: history, rendered: true }),
      url: URLS.orders,
      fetch,
      storage: { productIds: { de: { 'linsen-dal mit reis': dal.code } } },
    });
    await sleep(600);
    // Only the unknown one is fetched; the history spells it without the quotes.
    assert.deepEqual(
      calls.map((call) => call.url),
      [`${SITE}/de_DE/my-account/orders/searchOrderPopup/100002`],
    );
    assert.deepEqual(
      view.$$('.bhml-rate').map((widget) => widget.dataset.code),
      [dal.code, nudeln.code],
    );
    assert.deepEqual(view.data.productIds, {
      de: {
        'linsen-dal mit reis': dal.code,
        'nudelpfanne gartenart - mit kräutern': nudeln.code,
        "nudelpfanne 'gartenart' - mit kräutern": nudeln.code,
      },
    });
  });

  test('a rating given here shows up on the catalog tile of the same product', async () => {
    const { fetch } = popups();
    const orders = await openPage({
      html: ordersPage({ orders: history, rendered: true }),
      url: URLS.orders,
      fetch,
    });
    await sleep(600);
    orders.click(rateButton(widgetFor(orders, nudeln.code), 'bad'));
    await sleep(20);
    assert.deepEqual(Object.keys(orders.data.ratings), [nudeln.code]);

    const catalog = await openPage({
      html: catalogPage(),
      url: URLS.catalog,
      chromeMock: orders.chromeMock,
    });
    assert.deepEqual(pressed(widgetFor(catalog, nudeln.code)), ['bad']);
  });

  test('a dish can be rated as soon as its product ID is known, and not before', async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const { fetch } = fakeFetch({
      '/searchOrderPopup/100002': async () => {
        await gate;
        return orderDetailsPopup(nudeln);
      },
    });
    const view = await openPage({
      html: ordersPage({ orders: [order(nudeln, YESTERDAY, '100002')], rendered: true }),
      url: URLS.orders,
      fetch,
      storage: { ratings: { [nudeln.code]: [RATING.bad, 5] } },
    });
    const widget = view.$('.bhml-rate');
    const buttons = [...widget.querySelectorAll('button')];
    assert.equal(widget.dataset.code, '');
    assert.ok(buttons.every((button) => button.disabled));
    assert.match(buttons[0].title, /Produkt-ID ist nicht bekannt/);
    assert.deepEqual(pressed(widget), []);

    release();
    await sleep(100);
    assert.equal(widget.dataset.code, nudeln.code);
    assert.ok(buttons.every((button) => !button.disabled));
    assert.equal(buttons[0].title, 'Gut');
    assert.deepEqual(pressed(widget), ['bad'], 'and shows the rating it has');
    view.click(rateButton(widget, 'good'));
    await sleep(20);
    assert.deepEqual(pressed(widget), ['good']);
    assert.deepEqual(Object.keys(view.data.ratings), [nudeln.code]);
  });

  test('finds the dish among several in one order, even if it is spelled differently', async () => {
    const both = orderDetailsPopup(dal) + orderDetailsPopup(nudeln);
    const { fetch } = fakeFetch({ '/searchOrderPopup/100002': both });
    const view = await openPage({
      html: ordersPage({ orders: [order(nudeln, YESTERDAY, '100002')], rendered: true }),
      url: URLS.orders,
      fetch,
    });
    await sleep(100);
    assert.equal(view.$('.bhml-rate').dataset.code, nudeln.code);
  });

  test('leaves a dish alone if the details do not say which product it is', async () => {
    const others = orderDetailsPopup(dal) + orderDetailsPopup(taler);
    for (const answer of ['<p>no links</p>', others]) {
      const { fetch, calls } = fakeFetch({ '/searchOrderPopup/100002': answer });
      const view = await openPage({
        html: ordersPage({ orders: [order(nudeln, YESTERDAY, '100002')], rendered: true }),
        url: URLS.orders,
        fetch,
      });
      await sleep(700);
      const widget = view.$('.bhml-rate');
      assert.equal(widget.dataset.code, '');
      view.click(rateButton(widget, 'good'));
      assert.equal(view.data.ratings, undefined);
      assert.equal(calls.length, 1, 'asking again would not help');
      assert.deepEqual(view.errors, []);
    }
  });

  test('asks up to three times when the details cannot be loaded', async () => {
    for (const [failures, code] of [
      [2, nudeln.code],
      [9, ''],
    ]) {
      let count = 0;
      const { fetch, calls } = fakeFetch({
        '/searchOrderPopup/100002': () =>
          ++count <= failures ? { status: 503 } : orderDetailsPopup(nudeln),
      });
      const view = await openPage({
        html: ordersPage({ orders: [order(nudeln, YESTERDAY, '100002')], rendered: true }),
        url: URLS.orders,
        fetch,
      });
      await sleep(1200);
      assert.equal(calls.length, 3);
      assert.equal(view.$('.bhml-rate').dataset.code, code);
    }
  });

  test('never follows a details link to another origin', async () => {
    const html = ordersPage({
      orders: [order(nudeln, YESTERDAY, '100002')],
      rendered: true,
    }).replace(
      "data-link='/de_DE/my-account/orders/searchOrderPopup/100002'",
      "data-link='https://evil.example/searchOrderPopup/100002'",
    );
    const { fetch, calls } = popups();
    const view = await openPage({ html, url: URLS.orders, fetch });
    await sleep(300);
    assert.equal(view.$$('.bhml-rate').length, 1);
    assert.deepEqual(calls, []);
  });

  test('also works under another language prefix of the site', async () => {
    const { fetch } = popups();
    const view = await openPage({
      html: ordersPage({ orders: history, rendered: true }),
      url: `${SITE}/en/my-account/orders`,
      fetch,
    });
    assert.equal(view.$$('.bhml-order-item .bhml-rate').length, 2);
  });

  test('does nothing on other pages that happen to contain a table', async () => {
    const html = page({ body: ordersPage({ orders: history, rendered: true }) });
    const view = await openPage({ html, url: URLS.home });
    assert.equal(view.$$('.bhml-rate').length, 0);
  });
});

describe('names of dishes', () => {
  const history = [order(dal, TODAY, '100001'), order(nudeln, YESTERDAY, '100002')];
  const openOrders = (english, options) => {
    const local = english ? inEnglish : (html) => html;
    return openPage({
      html: local(ordersPage({ orders: history, rendered: true })),
      url: english ? ENGLISH_URLS.orders : URLS.orders,
      ...fakeFetch({
        // The popups are parts of a page, without an <html> tag of their own.
        '/de_DE/my-account/orders/searchOrderPopup/100001': orderDetailsPopup(dal),
        '/de_DE/my-account/orders/searchOrderPopup/100002': orderDetailsPopup(nudeln),
        '/en_DE/my-account/orders/searchOrderPopup/100001': inEnglish(orderDetailsPopup(dal)),
        '/en_DE/my-account/orders/searchOrderPopup/100002': inEnglish(orderDetailsPopup(nudeln)),
      }),
      ...options,
    });
  };
  const codes = (view) => view.$$('.bhml-rate').map((widget) => widget.dataset.code);

  test('are kept separately for each language of the site', async () => {
    const german = await openPage({ html: catalogPage(), url: URLS.catalog });
    await sleep(SAVE_DELAY);
    const { chromeMock } = german;
    await openPage({ html: inEnglish(catalogPage()), url: ENGLISH_URLS.catalog, chromeMock });
    await sleep(SAVE_DELAY);
    assert.deepEqual(german.data.productIds, {
      de: {
        'linsen-dal mit reis': dal.code,
        "nudelpfanne 'gartenart' - mit kräutern": nudeln.code,
        kartoffelsuppe: suppe.code,
        'mehrkorn-gemüsetaler': taler.code,
        'käse & lauch suppe': lauch.code,
      },
      en: {
        'lentil dal with rice': dal.code,
        "pasta pan 'garden style' - with herbs": nudeln.code,
        'potato soup': suppe.code,
        'multigrain vegetable patties': taler.code,
        'cheese & leek soup': lauch.code,
      },
    });
  });

  test('the order history only uses the table of its own language', async () => {
    const name = 'lentil dal with rice';
    const other = { de: { [name]: taler.code }, en: { 'linsen-dal mit reis': taler.code } };
    for (const english of [false, true]) {
      const view = await openOrders(english, { storage: { productIds: other } });
      await sleep(900);
      assert.deepEqual(codes(view), [dal.code, nudeln.code]);
      const { de, en } = view.data.productIds;
      const [own, untouched] = english ? [en, de] : [de, en];
      assert.equal(own[english ? name : 'linsen-dal mit reis'], dal.code);
      assert.deepEqual(untouched, other[english ? 'de' : 'en']);
    }
  });

  test('a control gets its ID as soon as another tab knows the name', async () => {
    const view = await openPage({
      html: ordersPage({ orders: [order(nudeln, YESTERDAY, '100002')], rendered: true }),
      url: URLS.orders,
      fetch: () => new Promise(() => {}), // the details never arrive in this tab
      storage: { ratings: { [nudeln.code]: [RATING.bad, 5] } },
    });
    const { local } = view.chromeMock.chrome.storage;
    const table = { 'nudelpfanne gartenart - mit kräutern': nudeln.code };
    await local.set({ productIds: { en: table } });
    await sleep(20);
    assert.equal(view.$('.bhml-rate').dataset.code, '', 'the table of the other language');
    await local.set({ productIds: { en: table, de: table } });
    await sleep(20);
    assert.equal(view.$('.bhml-rate').dataset.code, nudeln.code);
    assert.deepEqual(pressed(view.$('.bhml-rate')), ['bad']);
  });

  test('a rating counts in both languages', async () => {
    const german = await openOrders(false);
    await sleep(900);
    german.click(rateButton(widgetFor(german, nudeln.code), 'good'));
    await sleep(20);
    const english = await openOrders(true, { chromeMock: german.chromeMock });
    await sleep(900);
    assert.deepEqual(pressed(widgetFor(english, nudeln.code)), ['good']);
  });

  test('are stored in those tables only, and not in the controls', async () => {
    const view = await openOrders(false);
    await openOrders(true, { chromeMock: view.chromeMock });
    await sleep(900);
    view.click(rateButton(widgetFor(view, dal.code), 'bad'));
    await sleep(SAVE_DELAY);

    const { productIds, ...rest } = view.data;
    assert.deepEqual(Object.keys(productIds).sort(), ['de', 'en']);
    assert.deepEqual(Object.keys(rest).sort(), ['ratings', 'siteLanguage']);
    assert.deepEqual(Object.keys(rest.ratings), [dal.code]);
    for (const widget of view.$$('.bhml-rate')) {
      assert.deepEqual(Object.keys({ ...widget.dataset }), ['code']);
    }
  });
});

describe('"Bestellen" buttons', () => {
  test('one beside every "Warenkorb" button, none for unavailable products', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    const available = PRODUCTS.filter((product) => product.available);
    assert.equal(view.$$('.bhml-order-btn').length, available.length);
    for (const button of view.$$('.bhml-order-btn')) {
      assert.equal(button.tagName, 'BUTTON');
      assert.equal(button.type, 'button');
      assert.equal(button.textContent, 'Bestellen');
      assert.ok(button.parentElement.classList.contains('bhml-actions'));
      assert.equal(button.previousElementSibling.matches('form.add_to_cart_form'), true);
    }
    const unavailableTile = widgetFor(view, suppe.code).closest('.product__item');
    assert.equal(unavailableTile.querySelector('.bhml-order-btn'), null);

    view.BHML.order.addProductButtons();
    assert.equal(view.$$('.bhml-order-btn').length, available.length, 'running again adds nothing');
  });

  test('also on the product page', async () => {
    const view = await openPage({ html: productPage(dal), url: `${SITE}/de_DE/x/p/${dal.code}` });
    assert.equal(view.$$('.AddToCart-AddToCartAction .bhml-order-btn').length, 1);
  });

  test('not while the "Warenkorb" button is hidden', async () => {
    const html = productPage(dal).replace(
      'class="AddToCart-AddToCartAction"',
      'class="AddToCart-AddToCartAction display-none"',
    );
    const view = await openPage({ html, url: `${SITE}/de_DE/x/p/${dal.code}` });
    assert.equal(view.$$('.bhml-order-btn').length, 0);
  });
});

describe('one-click order: nothing is ordered unless it is safe', () => {
  const clickOrder = async (ordersAnswer, extraRoutes = {}) => {
    const { fetch, calls } = fakeFetch({ [ORDERS_PATH]: ordersAnswer, ...extraRoutes });
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, fetch });
    const button = view.$('.bhml-order-btn');
    view.click(button);
    await sleep(60);
    return { view, button, calls, posts: calls.filter((call) => call.method === 'POST') };
  };

  test('already ordered today: stops with a message', async () => {
    const { view, button, posts } = await clickOrder(ordersPage({ orders: [order(dal, TODAY)] }));
    assert.deepEqual(posts, [], 'nothing is added to the cart');
    assert.equal(view.$$('iframe').length, 0, 'the cart is not opened');
    assert.match(view.toasts()[0], /bereits etwas bestellt/);
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Bestellen');
  });

  test('signed out: stops with a message', async () => {
    const { view, posts } = await clickOrder(loginPage());
    assert.deepEqual(posts, []);
    assert.match(view.toasts()[0], /nicht angemeldet/);
  });

  test('order history unreachable: stops with a message', async () => {
    const { view, posts } = await clickOrder({ status: 503 });
    assert.deepEqual(posts, []);
    assert.match(view.toasts()[0], /konnte nicht geprüft werden/);
  });

  test('order history unreadable: stops rather than guessing', async () => {
    const { view, posts } = await clickOrder(page({ body: '<p>Wartungsarbeiten</p>' }));
    assert.deepEqual(posts, []);
    assert.match(view.toasts()[0], /konnte nicht geprüft werden/);
  });

  test('no order for today (even in an empty month): adds exactly this product', async () => {
    // Up to 3.5.4 an empty order list made the check time out and refuse.
    const { view, posts } = await clickOrder(ordersPage({ orders: [] }), {
      '/de_DE/cart': { status: 500, body: errorPage() }, // empty
      '/de_DE/cart/add': { status: 500, body: errorPage() }, // stop here; the rest needs a browser
    });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, `${SITE}/de_DE/cart/add`);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(posts[0].body)), {
      productCodePost: dal.code,
      qty: '1',
      CSRFToken: CSRF,
    });
    assert.match(view.toasts()[0], /konnte nicht in den Warenkorb gelegt werden/);
    assert.equal(view.navigations.length, 0);
  });

  test('a second click while an order is in progress is ignored', async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const { fetch, calls } = fakeFetch({
      [ORDERS_PATH]: async () => {
        await gate;
        return ordersPage({ orders: [order(dal, TODAY)] });
      },
    });
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, fetch });
    const button = view.$('.bhml-order-btn');
    button.click();
    await sleep(10);
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, 'Prüfe…');
    button.click();
    button.click();
    release();
    await sleep(40);
    assert.equal(calls.length, 1);
    assert.equal(view.toasts().length, 1);
  });
});

describe('one-click order: one at a time', () => {
  test('a click on another product while an order is in progress is ignored', async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const { fetch, calls } = fakeFetch({
      [ORDERS_PATH]: async () => {
        await gate;
        return ordersPage({ orders: [order(dal, TODAY)] });
      },
    });
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, fetch });
    const [first, second] = view.$$('.bhml-order-btn');
    first.click();
    await sleep(10);
    second.click();
    await sleep(10);
    assert.equal(second.disabled, false);
    assert.equal(second.textContent, 'Bestellen', 'the second button never starts');
    release();
    await sleep(40);
    assert.equal(calls.length, 1);

    second.click(); // afterwards it works again
    await sleep(40);
    assert.equal(calls.length, 2);
  });
});

describe('order outcome on the history page', () => {
  const open = (session) =>
    openPage({ html: ordersPage({ rendered: true }), url: URLS.orders, session });

  test('confirms a successful one-click order once', async () => {
    const view = await open({ 'bhml:order-outcome': 'ok' });
    assert.deepEqual(view.session(), {}, 'the flag is consumed');
    await sleep(1600);
    assert.match(view.toasts()[0], /Bestellung aufgegeben/);
    assert.ok(view.$('.bhml-toast--ok'));
  });

  test('warns when the order could not be confirmed', async () => {
    const view = await open({ 'bhml:order-outcome': 'unconfirmed' });
    await sleep(1600);
    assert.match(view.toasts()[0], /konnte nicht bestätigt werden/);
    assert.ok(view.$('.bhml-toast--error'));
  });

  test('says nothing otherwise', async () => {
    const view = await open({});
    await sleep(1600);
    assert.deepEqual(view.toasts(), []);
  });
});

describe('"verfügbare Artikel" shortcut', () => {
  test('is the first thing in the navigation bar', async () => {
    const view = await openPage({ html: homePage(), url: URLS.home });
    const button = view.$('.row.nav-general .col-md-12').firstElementChild;
    assert.ok(button.matches('a.bhml-catalog-btn'));
    assert.equal(button.href, URLS.catalog);
    assert.equal(button.textContent, 'verfügbare Artikel');

    view.BHML.catalogButton.ensure();
    assert.equal(view.$$('.bhml-catalog-btn').length, 1);
  });

  test('falls back to a spot beside the logo', async () => {
    const html = homePage().replace('class="row nav-general"', 'class="row"');
    const view = await openPage({ html, url: URLS.home });
    const button = view.$('.js-site-logo').nextElementSibling;
    assert.ok(button.matches('a.bhml-catalog-btn.bhml-catalog-btn--inline'));
  });
});

describe('on the English site', () => {
  test("speaks English, whatever the browser's language", async () => {
    const view = await openPage({ html: inEnglish(catalogPage()), url: ENGLISH_URLS.catalog });
    assert.equal(view.$('a.bhml-catalog-btn').textContent, 'Available items');
    assert.equal(view.$('a.bhml-catalog-btn').href, ENGLISH_URLS.catalog);
    assert.equal(view.$('.bhml-order-btn').textContent, 'Order now');
    const widget = widgetFor(view, dal.code);
    assert.equal(widget.getAttribute('aria-label'), 'Your rating: Lentil dal with rice');
    assert.deepEqual(
      [...widget.querySelectorAll('button')].map((button) => button.title),
      ['Good', 'Neutral', 'Not again'],
    );
    assert.equal(view.data.siteLanguage, 'en');
    assert.deepEqual(view.sent(), [], 'without help from the service worker');
    assert.deepEqual(view.errors, []);
  });

  test('the language of a page is that of its <html> tag, also where the address has none', async () => {
    const languageOf = async (html, siteLanguage) => {
      const view = await openPage({ html, url: `${SITE}/`, storage: { siteLanguage } });
      return [view.data.siteLanguage, view.$('a.bhml-catalog-btn')?.textContent];
    };
    const german = homePage();
    assert.match(german, /<html lang="de_DE">/);
    const english = inEnglish(german);
    assert.match(english, /<html lang="en_DE">/);

    assert.deepEqual(await languageOf(german, 'en'), ['de', 'verfügbare Artikel']);
    assert.deepEqual(await languageOf(english, 'de'), ['en', 'Available items']);
    assert.deepEqual(await languageOf(errorPage(), 'en'), ['en', undefined], 'it does not say');
  });

  test('stays with the language of the page when Chrome translates it', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    view.document.documentElement.lang = 'en'; // what the translation does
    assert.equal(view.BHML.ui.sitePaths().cart, '/de_DE/cart');
  });

  test('a one-click order stays on the English paths', async () => {
    const { fetch, calls } = fakeFetch({
      '/de_DE/my-account/orders': ordersPage({ orders: [] }),
      '/en_DE/cart': { status: 500, body: errorPage() }, // empty
      '/en_DE/cart/add': { status: 500, body: errorPage() },
    });
    const view = await openPage({
      html: inEnglish(productPage(dal)),
      url: ENGLISH_URLS.product,
      fetch,
    });
    view.click(view.$('.bhml-order-btn'));
    await sleep(50);
    assert.deepEqual(
      calls.filter((call) => call.method === 'POST').map((call) => call.url),
      [`${SITE}/en_DE/cart/add`],
    );
    assert.match(view.toasts().join(), /could not be added to the cart/);
  });
});
