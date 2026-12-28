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
const ORDERS_PATH = '/de_DE/my-account/orders';
const [dal, nudeln, suppe, taler] = PRODUCTS;

const TODAY = new Date();
const YESTERDAY = new Date(Date.now() - 24 * 3600 * 1000);
const order = (product, pickup, orderNumber = '100001') =>
  orderEntry({ product, pickup, orderNumber });

const widgetFor = (view, code) => view.$$('.bhml-rate').find((w) => w.dataset.code === code);
const rateButton = (widget, value) => widget.querySelector(`[data-value="${value}"]`);
const pressed = (widget) =>
  [...widget.querySelectorAll('[aria-pressed="true"]')].map((button) => button.dataset.value);

const SAVE_DELAY = 320; // > the scripts' own 250 ms write delay

describe('ratings on product tiles', () => {
  test('every tile gets exactly one control, unavailable products included', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    assert.equal(view.$$('.product__item').length, PRODUCTS.length);
    assert.equal(view.$$('.bhml-rate').length, PRODUCTS.length);
    for (const product of PRODUCTS) {
      const widget = widgetFor(view, product.code);
      assert.ok(widget, product.name);
      assert.equal(widget.dataset.name, product.name);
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
    assert.deepEqual(view.data.ratings, { [dal.code]: { r: 'good', name: dal.name } });
    assert.equal(tile.classList.contains('bhml-tile--disliked'), false);

    view.click(rateButton(widget, 'bad'));
    await sleep(20);
    assert.deepEqual(pressed(widget), ['bad']);
    assert.equal(view.data.ratings[dal.code].r, 'bad');
    assert.equal(tile.classList.contains('bhml-tile--disliked'), true);

    view.click(rateButton(widget, 'bad'));
    await sleep(20);
    assert.deepEqual(pressed(widget), []);
    assert.deepEqual(view.data.ratings, {});
    assert.equal(tile.classList.contains('bhml-tile--disliked'), false);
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
    const storage = { ratings: { [suppe.code]: { r: 'bad', name: suppe.name } } };
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, storage });
    const widget = widgetFor(view, suppe.code);
    assert.deepEqual(pressed(widget), ['bad']);
    assert.ok(widget.closest('.product__item').classList.contains('bhml-tile--disliked'));
    assert.deepEqual(pressed(widgetFor(view, dal.code)), []);
  });

  test('a rating saved under the product name moves to the product ID', async () => {
    const storage = { ratings: { 'linsen-dal mit reis': { r: 'good', name: dal.name } } };
    const view = await openPage({ html: catalogPage(), url: URLS.catalog, storage });
    assert.deepEqual(pressed(widgetFor(view, dal.code)), ['good']);
    await sleep(SAVE_DELAY);
    assert.deepEqual(view.data.ratings, { [dal.code]: { r: 'good', name: dal.name } });
  });

  test('remembers which product ID belongs to which name', async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    await sleep(SAVE_DELAY);
    assert.equal(view.data.nameToId['linsen-dal mit reis'], dal.code);
    assert.equal(view.data.nameToId["nudelpfanne 'gartenart' - mit kräutern"], nudeln.code);
    assert.equal(Object.keys(view.data.nameToId).length, PRODUCTS.length);
  });

  test("ratings from another tab are neither lost nor overwritten by this tab's copy", async () => {
    const view = await openPage({ html: catalogPage(), url: URLS.catalog });
    // Another tab rates a product after this tab has loaded its copy.
    await view.chromeMock.chrome.storage.local.set({
      ratings: { [nudeln.code]: { r: 'bad', name: nudeln.name } },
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
    assert.equal(view.data.nameToId.constructor, odd[0].code);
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
      storage: { nameToId: { 'linsen-dal mit reis': dal.code } },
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
    assert.equal(view.data.nameToId['nudelpfanne gartenart - mit kräutern'], nudeln.code);
    assert.equal(view.data.nameToId["nudelpfanne 'gartenart' - mit kräutern"], nudeln.code);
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

  test('a rating given before the ID is known is kept and moved to the ID', async () => {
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
    });
    const widget = view.$('.bhml-rate');
    assert.equal(widget.dataset.code, '');
    view.click(rateButton(widget, 'good'));
    await sleep(20);
    assert.deepEqual(Object.keys(view.data.ratings), ['nudelpfanne gartenart - mit kräutern']);

    release();
    await sleep(600);
    assert.equal(widget.dataset.code, nudeln.code);
    assert.deepEqual(pressed(widget), ['good']);
    assert.deepEqual(Object.keys(view.data.ratings), [nudeln.code]);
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
    assert.equal(posts[0].url, '/de_DE/cart/add');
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
  const EN = {
    catalog: `${SITE}/en_DE/Business-Catering/c/10000`,
    product: `${SITE}/en_DE/x/p/${dal.code}`,
  };

  test("speaks English, whatever the browser's language", async () => {
    const view = await openPage({ html: catalogPage(), url: EN.catalog });
    assert.equal(view.$('a.bhml-catalog-btn').textContent, 'Available items');
    assert.equal(view.$('a.bhml-catalog-btn').href, EN.catalog);
    assert.equal(view.$('.bhml-order-btn').textContent, 'Order now');
    const widget = widgetFor(view, dal.code);
    assert.equal(widget.getAttribute('aria-label'), 'Your rating: Linsen-Dal mit Reis');
    assert.deepEqual(
      [...widget.querySelectorAll('button')].map((button) => button.title),
      ['Good', 'Neutral', 'Not again'],
    );
    assert.equal(view.data.siteLanguage, 'en');
    assert.deepEqual(view.sent(), [], 'without help from the service worker');
    assert.deepEqual(view.errors, []);
  });

  test('without a language in the address, the footer decides, then the page itself', async () => {
    const url = `${SITE}/`;
    const footer = (code) => `<form id="lang-form" action="/_s/language" method="post">
      <select name="code" id="lang-selector">
        <option value="de_DE"${code === 'de_DE' ? ' selected' : ''}>Deutsch</option>
        <option value="en_DE"${code === 'en_DE' ? ' selected' : ''}>English</option>
      </select></form>`;
    const languageOf = async (html) => {
      const view = await openPage({ html, url, storage: { siteLanguage: 'de' } });
      return [view.data.siteLanguage, view.$('a.bhml-catalog-btn').textContent];
    };
    const german = homePage(); // <html lang="de">
    const english = german.replace('<html lang="de">', '<html lang="en_DE">');

    const withFooter = (html, code) => html.replace('</main>', `</main>${footer(code)}`);
    assert.deepEqual(await languageOf(withFooter(german, 'en_DE')), ['en', 'Available items']);
    assert.deepEqual(await languageOf(withFooter(english, 'de_DE')), ['de', 'verfügbare Artikel']);
    assert.deepEqual(await languageOf(english), ['en', 'Available items']);
  });

  test('a one-click order stays on the English paths', async () => {
    const { fetch, calls } = fakeFetch({
      '/de_DE/my-account/orders': ordersPage({ orders: [] }),
      '/en_DE/cart': { status: 500, body: errorPage() }, // empty
      '/en_DE/cart/add': { status: 500, body: errorPage() },
    });
    const view = await openPage({ html: productPage(dal), url: EN.product, fetch });
    view.click(view.$('.bhml-order-btn'));
    await sleep(50);
    assert.deepEqual(
      calls.filter((call) => call.method === 'POST').map((call) => call.url),
      ['/en_DE/cart/add'],
    );
    assert.match(view.toasts().join(), /could not be added to the cart/);
  });
});
