/*
 * End-to-end tests: the real, unpacked extension in a real Chrome, against the
 * mock site. Run with `npm run test:e2e`.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { PRODUCTS, germanDate } from '../helpers/site.js';
import { IS_FIREFOX, SITE, launchWithExtension, skip } from './browser.js';
import { ACCOUNT, startMockSite } from './mock-site.js';

const [dal, nudeln, suppe, taler] = PRODUCTS;
const CATALOG = '/de_DE/Betriebsverpflegung/c/10000';
const ORDERS = '/de_DE/my-account/orders';
const RED = 'rgb(200, 16, 46)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const daysAgo = (days) => new Date(Date.now() - days * 24 * 3600 * 1000);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** The test Chrome is German (see browser.js); Firefox only comes in English. */
const FROM_THE_START = IS_FIREFOX ? { siteLanguage: 'de' } : {};
const ymd = (date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

describe(`extension in ${IS_FIREFOX ? 'Firefox' : 'Chrome'}`, { skip }, () => {
  let site;
  let ext;
  /** An extension page, used to look at storage and talk to the service worker. */
  let control;
  /** What is open apart from the pages of the tests; in Firefox also the background page. */
  let permanentPages;
  /** Errors and warnings logged by pages opened in the current test. */
  let problems;

  before(async () => {
    site = await startMockSite();
    ext = await launchWithExtension(site.port);
    control = await ext.browser.newPage();
    await control.goto(ext.popupUrl);
    permanentPages = new Set(await ext.browser.pages());
  });

  after(async () => {
    await ext?.close();
    await site?.close();
  });

  beforeEach(async () => {
    for (const page of await ext.browser.pages()) if (!permanentPages.has(page)) await page.close();
    await ext.browser.deleteCookie(...(await ext.browser.cookies()));
    site.reset();
    problems = [];
    await control.evaluate(async (language) => {
      await chrome.runtime.sendMessage({ type: 'credentials:clear' });
      const initial = {
        // Remind on any day and at any time of day, whenever the tests happen to run.
        reminderEnabled: true,
        reminderDays: [0, 1, 2, 3, 4, 5, 6],
        notifyAfter: '00:00',
        snoozeMin: 30,
        fallbackDeadline: '23:59',
        // It would bring back what the next lines remove. The sync has tests of its own.
        syncEnabled: false,
        ...language,
      };
      await chrome.storage.local.set(initial);
      const stored = Object.keys(await chrome.storage.local.get(null));
      await chrome.storage.local.remove(stored.filter((key) => !Object.hasOwn(initial, key)));
      for (const id of Object.keys(await chrome.notifications.getAll())) {
        await chrome.notifications.clear(id);
      }
    }, FROM_THE_START);
  });

  // ---- helpers ---------------------------------------------------------------------------

  const signIn = async () => {
    site.state.sessions.add('e2e-session');
    await ext.browser.setCookie({
      name: 'JSESSIONID',
      value: 'e2e-session',
      domain: 'menuelounge.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    });
  };

  const newTab = async () => {
    const page = await ext.browser.newPage();
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      const isSiteError = message.text().includes('Failed to load resource');
      if (['error', 'warn'].includes(message.type()) && !isSiteError) {
        problems.push(`${message.type()}: ${message.text()}`);
      }
    });
    return page;
  };

  /** Opens a site page and waits until the content script has done its work. */
  const open = async (path, page) => {
    const tab = page ?? (await newTab());
    await tab.goto(SITE + path, { waitUntil: 'load' });
    await tab.waitForSelector('.bhml-catalog-btn');
    return tab;
  };

  const storage = () => control.evaluate(() => chrome.storage.local.get(null));
  const checkNow = () =>
    control.evaluate(() => chrome.runtime.sendMessage({ type: 'reminder:check' }));
  const notifications = () =>
    control.evaluate(async () => Object.keys(await chrome.notifications.getAll()));
  /** Waits until exactly these notifications are showing. */
  const waitForNotifications = async (expected) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (JSON.stringify(await notifications()) === JSON.stringify(expected)) return;
      await sleep(100);
    }
    assert.deepEqual(await notifications(), expected);
  };
  const toastText = (page) =>
    page.waitForSelector('.bhml-toast').then((toast) => toast.evaluate((node) => node.textContent));
  const text = (page, selector) => page.$eval(selector, (node) => node.textContent.trim());
  const count = (page, selector) => page.$$eval(selector, (nodes) => nodes.length);

  // ---- packaging ----------------------------------------------------------------------------

  describe('the package', () => {
    test('runs in the time zone of these tests (see browser.js)', async () => {
      const offset = await control.evaluate(() => new Date().getTimezoneOffset());
      assert.equal(offset, new Date().getTimezoneOffset());
    });

    test('has a localized name and description within the store limits', async () => {
      const manifest = await control.evaluate(() => chrome.runtime.getManifest());
      assert.equal(manifest.name, 'better Hofmann MenueLounge');
      assert.ok(manifest.description.length > 20 && manifest.description.length <= 132);
      assert.match(manifest.description, /menuelounge\.com/);
    });

    // Needs the German browser, see browser.js.
    test('Chrome fills the placeholders of the German messages', { skip: IS_FIREFOX }, async () => {
      const texts = await control.evaluate(() => ({
        reminder: chrome.i18n.getMessage('notifyMessage', ['12:30']),
        urgent: chrome.i18n.getMessage('notifyUrgentTitle', ['12:30']),
        snooze: chrome.i18n.getMessage('notifyButtonSnooze', ['45']),
        blocked: chrome.i18n.getMessage('popupTestBlocked', ['abc']),
        signIn: chrome.i18n.getMessage('notifyLoginMessage', ['12:30']),
        signInUrgent: chrome.i18n.getMessage('notifyLoginUrgentTitle', ['12:30']),
        signInUrgentText: chrome.i18n.getMessage('notifyLoginUrgentMessage', ['10']),
      }));
      assert.match(texts.reminder, /\(Bestellende 12:30 Uhr\)/);
      assert.match(texts.urgent, /Bestellschluss um 12:30 –/);
      assert.match(texts.signIn, /^Abgemeldet – .*\(Bestellende 12:30 Uhr\)/);
      assert.equal(texts.signInUrgent, '⚠️ Bestellschluss um 12:30 – bitte anmelden');
      assert.match(texts.signInUrgentText, /= 10 Min später erinnern\)$/);
      assert.equal(texts.snooze, 'Snooze 45 Min');
      assert.equal(texts.blocked, 'Benachrichtigung blockiert (abc).');
    });
  });

  // ---- languages ------------------------------------------------------------------------------

  describe('English', () => {
    const EN_CATALOG = '/en_DE/Business-Catering/c/10000';

    test("the extension's own placeholders match what the browser fills in", async () => {
      const differences = await control.evaluate(async () => {
        const table = await BHML.readMessages(chrome.i18n.getMessage('uiLanguage'));
        BHML.useMessages(table);
        const result = Object.keys(table).filter(
          (key) => BHML.t(key, 'a$1', 'b') !== chrome.i18n.getMessage(key, ['a$1', 'b']),
        );
        BHML.useMessages(null);
        return result;
      });
      assert.deepEqual(differences, []);
    });

    test('the English site gets English buttons and a popup to match', async () => {
      await signIn();
      const page = await open(EN_CATALOG);
      assert.equal(await text(page, '.nav-general a.bhml-catalog-btn'), 'Available items');
      assert.equal(await text(page, '.bhml-order-btn'), 'Order now');

      const popup = await newTab();
      await popup.goto(ext.popupUrl);
      await popup.waitForFunction(() => document.getElementById('notifyAfter').value !== '');
      assert.equal(await text(popup, 'h2'), 'Order reminder');
      assert.equal(await text(popup, '#save'), 'Save settings');
      assert.equal(await popup.evaluate(() => document.documentElement.lang), 'en');
      assert.deepEqual(problems, []);
    });

    test('keeps the names of dishes apart by language, and ratings by product ID', async () => {
      await signIn();
      site.state.orders = [site.order(nudeln, daysAgo(1)), site.order(dal, daysAgo(2))];
      const english = await open('/en_DE/my-account/orders');
      // The details popup, which the ID comes from, is English as well.
      const rated = (product) => `#orderHistoryListGrid .bhml-rate[data-code="${product.code}"]`;
      await english.waitForSelector(rated(nudeln));
      await english.waitForSelector(rated(dal));
      assert.match(await text(english, '#orderHistoryListGrid'), /Pasta pan garden style/);
      await english.click(`${rated(nudeln)} [data-rating="1"]`);
      await sleep(400);
      assert.deepEqual((await storage()).productIds, {
        en: {
          'pasta pan garden style - with herbs': nudeln.code,
          "pasta pan 'garden style' - with herbs": nudeln.code,
          'lentil dal with rice': dal.code,
        },
      });

      const german = await open(ORDERS);
      await german.waitForSelector(`${rated(nudeln)} [data-rating="1"][aria-pressed="true"]`);
      await german.waitForSelector(rated(dal));
      await sleep(400);
      const { productIds, ratings } = await storage();
      assert.deepEqual(productIds.de, {
        'nudelpfanne gartenart - mit kräutern': nudeln.code,
        "nudelpfanne 'gartenart' - mit kräutern": nudeln.code,
        'linsen-dal mit reis': dal.code,
      });
      assert.equal(Object.keys(productIds.en).length, 3);
      assert.deepEqual(Object.keys(ratings), [nudeln.code]);
      assert.deepEqual(problems, []);
    });

    test('a one-click order from the English site stays English', async () => {
      await signIn();
      const page = await open(EN_CATALOG);
      await page.click('.bhml-order-btn');
      assert.match(await toastText(page), /Order placed/);
      assert.equal(new URL(page.url()).pathname, '/en_DE/my-account/orders');
      assert.equal(site.state.placedOrders, 1);
      assert.ok(site.state.requests.includes('POST /en_DE/cart/add'));
    });
  });

  // ---- product pages ------------------------------------------------------------------------

  describe('product tiles', () => {
    test('get ratings, "Bestellen" and the catalog shortcut, without errors', async () => {
      await signIn();
      const page = await open(CATALOG);
      assert.equal(await count(page, '.product__item .bhml-rate'), PRODUCTS.length);
      assert.equal(
        await count(page, '.bhml-order-btn'),
        PRODUCTS.filter((product) => product.available).length,
      );
      assert.equal(await text(page, '.nav-general a.bhml-catalog-btn'), 'verfügbare Artikel');
      assert.equal(
        await page.$eval(`.bhml-rate[data-code="${dal.code}"]`, (w) =>
          w.getAttribute('aria-label'),
        ),
        `Eigene Bewertung: ${dal.name}`,
      );
      assert.deepEqual(problems, []);
    });

    test('"Bestellen" lines up with the site\'s "Warenkorb" button', async () => {
      await signIn();
      const page = await open(CATALOG);
      const boxes = await page.evaluate(() => {
        const order = document.querySelector('.bhml-order-btn');
        const cart = order.parentElement.querySelector('button[type="submit"]');
        const box = (element) => element.getBoundingClientRect().toJSON();
        const style = getComputedStyle(order);
        return {
          order: box(order),
          cart: box(cart),
          background: style.backgroundColor,
          cursor: style.cursor,
        };
      });
      assert.equal(boxes.order.height, boxes.cart.height);
      assert.equal(boxes.order.top, boxes.cart.top);
      assert.ok(boxes.order.left >= boxes.cart.right, 'side by side');
      assert.equal(boxes.background, 'rgb(46, 125, 50)');
      assert.equal(boxes.cursor, 'pointer');
    });

    test('a rating is stored, survives a reload and frames a disliked tile', async () => {
      await signIn();
      const page = await open(CATALOG);
      const down = `.bhml-rate[data-code="${dal.code}"] [data-rating="-1"]`;
      await page.click(down);
      await page.waitForSelector(`${down}[aria-pressed="true"]`);
      await sleep(100);
      const { ratings } = await storage();
      assert.deepEqual(ratings, { [dal.code]: [-1, ratings[dal.code][1]] });

      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector(`${down}[aria-pressed="true"]`);
      const look = await page.$eval(down, (button) => {
        const tile = button.closest('.product__item');
        const frame = getComputedStyle(tile, '::after');
        return {
          color: getComputedStyle(button).color,
          frame: `${frame.borderTopWidth} ${frame.borderTopStyle} ${frame.borderTopColor}`,
          frameHeight: parseFloat(frame.height),
          tileHeight: tile.getBoundingClientRect().height,
        };
      });
      assert.equal(look.color, RED);
      assert.equal(look.frame, `2px solid ${RED}`);
      assert.ok(look.frameHeight > 100 && look.frameHeight <= look.tileHeight);
    });

    test('the frame also works on carousel tiles, which have no height of their own', async () => {
      await signIn();
      const page = await open('/de_DE/');
      const tileHeight = () =>
        page.$eval(`.bhml-rate[data-code="${nudeln.code}"]`, (widget) => {
          const tile = widget.closest('.carousel__item');
          return {
            tile: tile.getBoundingClientRect().height,
            frame: parseFloat(getComputedStyle(tile, '::after').height) || 0,
            slot: tile.parentElement.getBoundingClientRect().height,
          };
        });
      const collapsed = await tileHeight();
      assert.equal(collapsed.tile, 0, 'the mock reproduces the collapsed tile of the real site');

      await page.click(`.bhml-rate[data-code="${nudeln.code}"] [data-rating="-1"]`);
      await page.waitForSelector('.carousel__item.bhml-tile--disliked');
      const framed = await tileHeight();
      assert.ok(framed.frame > 100, `frame is ${framed.frame}px high`);
      assert.equal(framed.slot, collapsed.slot, 'the carousel layout does not move');
    });

    test('ratings can be given with the keyboard', async () => {
      await signIn();
      const page = await open(CATALOG);
      await page.focus(`.bhml-rate[data-code="${suppe.code}"] [data-rating="1"]`);
      await page.keyboard.press('Enter');
      await page.waitForSelector(
        `.bhml-rate[data-code="${suppe.code}"] [data-rating="1"][aria-pressed="true"]`,
      );
    });

    test('a rating made in one tab shows up in another that is already open', async () => {
      await signIn();
      const first = await open(CATALOG);
      const second = await open('/de_DE/');
      await first.bringToFront(); // background tabs are not rendered
      await first.click(`.bhml-rate[data-code="${dal.code}"] [data-rating="1"]`);
      await second.bringToFront();
      await second.waitForSelector(
        `.bhml-rate[data-code="${dal.code}"] [data-rating="1"][aria-pressed="true"]`,
      );
      await second.click(`.bhml-rate[data-code="${nudeln.code}"] [data-rating="0"]`);
      await sleep(200);
      assert.deepEqual(Object.keys((await storage()).ratings).sort(), [dal.code, nudeln.code]);
    });
  });

  // ---- order history ---------------------------------------------------------------------------

  describe('order history', () => {
    const fillHistory = (current, november) => {
      site.state.orders = Array.from({ length: current }, (_, i) =>
        site.order(i % 2 ? dal : nudeln, daysAgo(i + 1)),
      );
      site.state.otherMonths['2026-11'] = Array.from({ length: november }, (_, i) =>
        site.order(dal, daysAgo(40 + i)),
      );
    };
    const grid = (page) =>
      page.evaluate(() => ({
        rows: document.querySelectorAll('#orderHistoryListGrid tbody tr').length,
        pager: document.querySelector('.k-pager-sizes select').value,
        info: document.querySelector('.k-pager-info').textContent,
        renders: window.orderGridRenders,
      }));

    test('shows every order of the month from the first paint', async () => {
      await signIn();
      fillHistory(15, 18);
      const page = await open(ORDERS);
      const state = await grid(page);
      assert.equal(state.renders[0], 15, 'no flash of only ten rows');
      assert.deepEqual({ rows: state.rows, pager: state.pager }, { rows: 15, pager: 'all' });
      assert.deepEqual(problems, []);
    });

    test('does so on the English order history too', async () => {
      await signIn();
      fillHistory(15, 0);
      const page = await open('/en_DE/my-account/orders');
      const state = await grid(page);
      assert.equal(state.renders[0], 15);
      assert.deepEqual({ rows: state.rows, pager: state.pager }, { rows: 15, pager: 'all' });
      assert.deepEqual(problems, []);
    });

    test('keeps showing everything after switching the month', async () => {
      // Up to 3.5.4 the month switch fell back to ten rows per page.
      await signIn();
      fillHistory(15, 18);
      const page = await open(ORDERS);
      await page.select('#hmmMonthAndYearDate', '2026-11');
      await page.waitForFunction(
        () => document.querySelectorAll('#orderHistoryListGrid tbody tr').length === 18,
      );
      assert.equal((await grid(page)).pager, 'all');
    });

    test('respects the user\'s own page size, until they pick "Alle" again', async () => {
      await signIn();
      fillHistory(15, 18);
      const page = await open(ORDERS);
      await page.select('.k-pager-sizes select', '10');
      assert.equal((await grid(page)).rows, 10);

      await page.select('#hmmMonthAndYearDate', '2026-11');
      await page.waitForFunction(() =>
        document.querySelector('.k-pager-info').textContent.includes('von 18'),
      );
      assert.deepEqual(
        { rows: (await grid(page)).rows, pager: (await grid(page)).pager },
        { rows: 10, pager: '10' },
      );

      await page.select('.k-pager-sizes select', 'all');
      assert.equal((await grid(page)).rows, 18);
      await page.select('#hmmMonthAndYearDate', '2026-12');
      await page.waitForFunction(
        () => document.querySelectorAll('#orderHistoryListGrid tbody tr').length === 15,
      );
    });

    test('every order line gets a rating that stays inside its cell', async () => {
      await signIn();
      fillHistory(4, 0);
      const page = await open(ORDERS);
      await page.waitForSelector('#orderHistoryListGrid tbody .bhml-rate');
      await page.setViewport({ width: 900, height: 800 }); // a narrow window
      const lines = await page.$$eval('#orderHistoryListGrid tbody tr', (rows) =>
        rows.map((row) => {
          const cell = row.children[3].getBoundingClientRect();
          const widget = row.querySelector('.bhml-rate').getBoundingClientRect();
          const link = row.querySelector('.js-display-details-order').getBoundingClientRect();
          return {
            inside: widget.left >= cell.left && widget.right <= cell.right,
            afterLink: widget.left >= link.right,
          };
        }),
      );
      assert.equal(lines.length, 4);
      assert.ok(
        lines.every((line) => line.inside && line.afterLink),
        JSON.stringify(lines),
      );
    });

    test('learns product IDs from the order details and shares ratings with the catalog', async () => {
      await signIn();
      site.state.orders = [site.order(nudeln, daysAgo(1))];
      const page = await open(ORDERS);
      // The history shows the name without quotes; the ID comes from the details popup.
      const rated = `#orderHistoryListGrid .bhml-rate[data-code="${nudeln.code}"]`;
      await page.waitForSelector(rated);
      await page.click(`${rated} [data-rating="1"]`);
      await sleep(200);

      const catalog = await open(CATALOG);
      await catalog.waitForSelector(
        `.bhml-rate[data-code="${nudeln.code}"] [data-rating="1"][aria-pressed="true"]`,
      );
    });
  });

  // ---- one-click order ----------------------------------------------------------------------------

  describe('one-click order', () => {
    const orderButtonOf = (product) =>
      `.product__item:has(.bhml-rate[data-code="${product.code}"]) .bhml-order-btn`;
    const orderButton = orderButtonOf(dal);
    const requests = (request) => site.state.requests.filter((entry) => entry === request);
    const posts = (path) => requests(`POST ${path}`);
    const submissions = () => requests('GET /de_DE/cart/orderNow').length;
    const today = () => site.state.slots[0].day;
    /** Presses "Bestellen" and waits for the order history that follows an order. */
    const orderAndWait = (page, button = orderButton) =>
      Promise.all([page.waitForNavigation({ timeout: 25000 }), page.click(button)]);
    /** Presses "Bestellen" for an order that is not placed; resolves with the message. */
    const orderInVain = async (page, button = orderButton) => {
      await page.click(button);
      const toast = await page.waitForSelector('.bhml-toast', { timeout: 25000 });
      assert.equal(new URL(page.url()).pathname, CATALOG, 'stays on the page');
      assert.equal(site.state.placedOrders, 0);
      assert.equal(submissions(), 0, 'the order button is not pressed');
      return toast.evaluate((node) => node.textContent);
    };

    test('orders the product and confirms it on the order history', async () => {
      await signIn();
      const page = await open(CATALOG);
      await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click(orderButton)]);

      assert.equal(new URL(page.url()).pathname, ORDERS);
      assert.match(await toastText(page), /Bestellung aufgegeben/);
      assert.equal(site.state.placedOrders, 1);
      assert.equal(site.state.orders[0].product, dal.name);
      assert.equal(submissions(), 1, 'the cart is submitted exactly once');
      assert.deepEqual(site.state.cart, []);
      assert.deepEqual(problems, []);
    });

    test("selects today's pickup time, as the cart still holds the previous one", async () => {
      await signIn();
      const page = await open(CATALOG);
      await orderAndWait(page);
      assert.equal(site.state.placedOrders, 1);
      assert.equal(site.state.slotRequests.at(-1), ymd(today()));
      assert.ok(site.state.orders[0].dateAndShift.startsWith(germanDate(today())));
    });

    test('leaves a pickup time alone that is selected already', async () => {
      await signIn();
      site.state.slot = site.state.slots[0];
      const page = await open(CATALOG);
      await orderAndWait(page);
      assert.equal(site.state.placedOrders, 1);
      assert.deepEqual(site.state.slotRequests, []);
    });

    test('selects it again if the site has it selected, but keeps its button locked', async () => {
      await signIn();
      site.state.slot = { day: today(), code: '1', marked: false };
      const page = await open(CATALOG);
      await orderAndWait(page);
      assert.equal(site.state.placedOrders, 1);
      assert.equal(site.state.slotRequests.at(-1), ymd(today()));
    });

    test('never orders for another day', async () => {
      await signIn();
      const tomorrow = { day: daysAgo(-1), code: '1', deadline: '23:59' };
      site.state.slots = [tomorrow];
      site.state.slot = tomorrow; // even though the site would accept this order right away
      const page = await open(CATALOG);
      assert.match(await orderInVain(page), /keine Ausgabezeit/);
      assert.deepEqual(site.state.slotRequests, []);
      assert.equal(await text(page, orderButton), 'Bestellen');
    });

    test('orders nothing when no pickup time is on offer', async () => {
      await signIn();
      site.state.slots = [];
      const page = await open(CATALOG);
      assert.match(await orderInVain(page), /keine Ausgabezeit/);
    });

    test('leaves the choice between several pickup times to the user', async () => {
      await signIn();
      site.state.slots.push({ day: today(), code: '2', time: '11:30', deadline: '23:59' });
      const page = await open(CATALOG);
      assert.match(await orderInVain(page), /mehrere Ausgabezeiten/);
      assert.deepEqual(site.state.slotRequests, []);

      site.state.slot = site.state.slots[1]; // chosen in the cart
      await page.reload();
      await page.waitForSelector(orderButton);
      await page.click(orderButton);
      await page.waitForSelector('dialog.bhml-dialog[open]'); // the product is in the cart by now
      await orderAndWait(page, '.bhml-dialog__btn[value="confirm"]');
      assert.equal(site.state.placedOrders, 1);
      assert.deepEqual(site.state.slotRequests, []);
    });

    describe('with something in the cart already', () => {
      const CONFIRM = '.bhml-dialog__btn[value="confirm"]';
      const CANCEL = '.bhml-dialog__btn[value="cancel"]';
      const nudelnButton = orderButtonOf(nudeln);

      /** Presses an order button; resolves with the lines of the dialog that opens. */
      const askedFor = async (page, button) => {
        await page.click(button);
        return linesOf(page);
      };
      const linesOf = async (page) => {
        await page.waitForSelector('dialog.bhml-dialog[open]', { timeout: 25000 });
        return page.$$eval('.bhml-dialog .bhml-items__item', (items) =>
          items.map((item) =>
            ['quantity', 'name']
              .map((part) => item.querySelector(`.bhml-items__${part}`).textContent)
              .join(' '),
          ),
        );
      };
      /** Presses "Nur dieses bestellen" in the given line of the dialog, counted from 1. */
      const onlyLine = (line) => `.bhml-items__item:nth-child(${line}) .bhml-items__only`;
      const removals = () => posts('/de_DE/cart/entry/execute/REMOVE').length;
      const confirmAndWait = (page) =>
        Promise.all([page.waitForNavigation({ timeout: 25000 }), page.click(CONFIRM)]);
      const cancel = async (page, button) => {
        await page.click(CANCEL);
        await page.waitForFunction(
          (selector) => !document.querySelector(selector).disabled,
          {},
          button,
        );
        assert.equal(submissions(), 0);
        assert.equal(await count(page, '.bhml-toast'), 0);
      };

      test('shows all of it, the new product included, and orders after a yes', async () => {
        await signIn();
        site.state.cart = [dal, dal, taler];
        const page = await open(CATALOG);
        const everything = [
          `2 × ${dal.name}`,
          `1 × ${taler.name}`,
          `1 × ${nudeln.name} neu`, // as it is called on its tile
        ];
        assert.deepEqual(await askedFor(page, nudelnButton), everything);
        await cancel(page, nudelnButton);
        assert.deepEqual(site.state.cart, [dal, dal, taler], 'after a no the cart is as it was');

        assert.deepEqual(await askedFor(page, nudelnButton), everything);
        await confirmAndWait(page);
        assert.equal(site.state.placedOrders, 4);
        assert.equal(removals(), 0);
        assert.deepEqual(problems, []);
      });

      test('can order only the new product and removes the others', async () => {
        await signIn();
        site.state.cart = [dal, dal, taler];
        const page = await open(CATALOG);
        await askedFor(page, nudelnButton);
        await Promise.all([page.waitForNavigation({ timeout: 25000 }), page.click(onlyLine(3))]);
        assert.match(await toastText(page), /Bestellung aufgegeben/);
        assert.deepEqual(
          site.state.orders.map(({ product }) => product),
          [nudeln.historyName],
        );
        assert.equal(removals(), 2);
        assert.deepEqual(site.state.cart, []);
        assert.deepEqual(problems, []);
      });

      test('can order only one that was there before; the new one is not added then', async () => {
        await signIn();
        // The site numbers the rest anew after each removal: number 1 is taler first, then dal.
        site.state.cart = [suppe, taler, dal, dal];
        const page = await open(CATALOG);
        await askedFor(page, nudelnButton);
        await Promise.all([page.waitForNavigation({ timeout: 25000 }), page.click(onlyLine(3))]);
        assert.deepEqual(
          site.state.orders.map(({ product }) => product),
          [dal.name, dal.name],
        );
        assert.deepEqual(posts('/de_DE/cart/add'), []);
        assert.equal(removals(), 2);
      });

      test('removes nothing when the new product cannot be added', async () => {
        await signIn();
        site.state.cart = [dal, taler];
        site.state.addToCartFails = true;
        const page = await open(CATALOG);
        await askedFor(page, nudelnButton);
        await page.click(onlyLine(3));
        assert.match(await toastText(page), /konnte nicht in den Warenkorb gelegt werden/);
        assert.deepEqual(site.state.cart, [dal, taler]);
        assert.equal(removals(), 0);
      });

      test('orders nothing when the others cannot be removed', async () => {
        await signIn();
        for (const problem of ['removalFails', 'removalIgnored']) {
          site.state.cart = [dal, taler];
          site.state[problem] = true;
          const page = await open(CATALOG);
          await askedFor(page, orderButton);
          await page.click(onlyLine(1));
          assert.match(await toastText(page), /konnten nicht aus dem Warenkorb entfernt werden/);
          assert.equal(submissions(), 0, problem);
          assert.deepEqual(site.state.cart, [dal, taler]);
          site.state[problem] = false;
        }
      });

      test('does not touch the cart when there is no pickup time for today', async () => {
        await signIn();
        site.state.cart = [taler];
        site.state.slots = [];
        const page = await open(CATALOG);
        assert.match(await orderInVain(page), /keine Ausgabezeit/);
        assert.equal(await count(page, 'dialog'), 0);
        assert.deepEqual(site.state.cart, [taler]);
      });

      test('a stray Enter orders nothing', async () => {
        await signIn();
        site.state.cart = [dal, taler];
        const page = await open(CATALOG);
        await askedFor(page, nudelnButton);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.querySelector('dialog'));
        await sleep(300);
        assert.deepEqual(site.state.cart, [dal, taler]);
        assert.deepEqual([submissions(), removals(), posts('/de_DE/cart/add').length], [0, 0, 0]);
      });

      test('also shows the chosen product when it is one of them, and adds no second one', async () => {
        await signIn();
        site.state.cart = [dal, nudeln];
        const page = await open(CATALOG);
        assert.deepEqual(await askedFor(page, nudelnButton), [
          `1 × ${dal.name}`,
          `1 × ${nudeln.name}`,
        ]);
        await confirmAndWait(page);
        assert.equal(site.state.placedOrders, 2);
        assert.deepEqual(posts('/de_DE/cart/add'), []);
      });

      test('also asks when it is only the chosen product', async () => {
        // As after an attempt that got no further than the cart.
        await signIn();
        site.state.cart = [dal];
        const page = await open(CATALOG);
        assert.deepEqual(await askedFor(page, orderButton), [`1 × ${dal.name}`]);
        assert.equal(await text(page, CONFIRM), 'Bestellen');
        assert.equal(await count(page, '.bhml-items__only'), 0, 'there is nothing to choose');
        await confirmAndWait(page);
        assert.equal(site.state.placedOrders, 1);
        assert.deepEqual(posts('/de_DE/cart/add'), []);
      });

      test('names the product on its own page, too', async () => {
        await signIn();
        site.state.cart = [dal];
        const page = await open(`/de_DE/x/p/${nudeln.code}`);
        assert.deepEqual(await askedFor(page, '.bhml-order-btn'), [
          `1 × ${dal.name}`,
          `1 × ${nudeln.name} neu`,
        ]);
        await cancel(page, '.bhml-order-btn');
      });

      test('still asks if the cart could not be read at first', async () => {
        await signIn();
        site.state.cart = [taler];
        site.state.cartUnavailable = 1;
        const page = await open(CATALOG);
        const everything = [`1 × ${taler.name}`, `1 × ${dal.name}`];
        assert.deepEqual(await askedFor(page, orderButton), everything);
        await cancel(page, orderButton);

        site.state.cart = [taler];
        site.state.cartUnavailable = 1;
        assert.deepEqual(await askedFor(page, orderButton), everything);
        await Promise.all([page.waitForNavigation({ timeout: 25000 }), page.click(onlyLine(2))]);
        assert.deepEqual(
          site.state.orders.map(({ product }) => product),
          [dal.name],
        );
        assert.deepEqual(site.state.cart, []);
      });

      test('orders nothing when the site has not added the product after all', async () => {
        await signIn();
        site.state.cart = [taler];
        site.state.addToCartIgnored = true;
        const page = await open(CATALOG);
        await askedFor(page, orderButton);
        await page.click(CONFIRM);
        assert.match(await toastText(page), /konnte nicht in den Warenkorb gelegt werden/);
        assert.equal(submissions(), 0);
      });

      test('a long list scrolls inside the dialog, and long names wrap', async () => {
        await signIn();
        const long = { ...dal, name: `Schnitzel ${'mit extra viel Beilage '.repeat(6)}` };
        site.state.cart = [
          long,
          ...Array.from({ length: 20 }, (_, i) => ({ ...dal, code: `9${i}` })),
        ];
        const page = await open(CATALOG);
        assert.equal((await askedFor(page, nudelnButton)).length, 22);
        const layout = await page.evaluate(() => {
          const dialog = document.querySelector('.bhml-dialog');
          const list = dialog.querySelector('.bhml-items');
          const button = dialog.querySelector('[value="confirm"]').getBoundingClientRect();
          return {
            fits: dialog.getBoundingClientRect().height <= window.innerHeight,
            buttonVisible: button.bottom <= window.innerHeight,
            scrolls: list.scrollHeight > list.clientHeight,
            sideways: list.scrollWidth > list.clientWidth,
          };
        });
        assert.deepEqual(layout, {
          fits: true,
          buttonVisible: true,
          scrolls: true,
          sideways: false,
        });
        await cancel(page, nudelnButton);
      });
    });

    test('passes on the reason when the site refuses the order', async () => {
      await signIn();
      site.state.refusal = 'Die Bestellfrist ist abgelaufen.';
      const page = await open(CATALOG);
      await orderAndWait(page);
      assert.equal(new URL(page.url()).pathname, ORDERS);
      assert.match(
        await toastText(page),
        /nicht bestätigt werden.*Meldung der Seite: Die Bestellfrist ist abgelaufen\./,
      );
      assert.equal(site.state.placedOrders, 0);
      assert.equal(submissions(), 1, 'it is not tried again');
    });

    test('works for the first order of a month, too', async () => {
      // Up to 3.5.4 an empty order history made the safety check time out.
      await signIn();
      site.state.orders = [];
      const page = await open(CATALOG);
      await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click(orderButton)]);
      assert.equal(site.state.placedOrders, 1);
    });

    test('refuses a second order for the same day', async () => {
      await signIn();
      site.state.orders = [site.order(nudeln, new Date())];
      const page = await open(CATALOG);
      await page.click(orderButton);
      assert.match(await toastText(page), /bereits etwas bestellt/);
      assert.equal(site.state.placedOrders, 0);
      assert.deepEqual(posts('/de_DE/cart/add'), [], 'nothing was put into the cart');
      assert.equal(await text(page, orderButton), 'Bestellen');
    });

    test('an order placed today for another day does not block today', async () => {
      await signIn();
      site.state.orders = [site.order(nudeln, daysAgo(-1), { placed: new Date() })];
      const page = await open(CATALOG);
      await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click(orderButton)]);
      assert.equal(site.state.placedOrders, 1);
    });

    test('orders nothing when the product cannot be added to the cart', async () => {
      await signIn();
      site.state.addToCartFails = true;
      const page = await open(CATALOG);
      await page.click(orderButton);
      assert.match(await toastText(page), /konnte nicht in den Warenkorb gelegt werden/);
      assert.equal(site.state.placedOrders, 0);
      assert.equal(submissions(), 0);
    });

    test('orders nothing when signed out', async () => {
      const page = await open(CATALOG);
      await page.click(orderButton);
      assert.match(await toastText(page), /nicht angemeldet/);
      assert.equal(site.state.placedOrders, 0);
    });
  });

  // ---- reminder ---------------------------------------------------------------------------------------

  describe('order reminder', () => {
    test('reminds while nothing is ordered and stops once it is', async () => {
      await signIn();
      assert.deepEqual(await checkNow(), { ok: true, result: 'reminded' });
      assert.deepEqual(await notifications(), ['bhml-reminder']);
      assert.equal((await storage()).ignoredCount, 1);

      site.state.orders = [site.order(dal, new Date())];
      assert.deepEqual(await checkNow(), { ok: true, result: 'ordered' });
      assert.deepEqual(await notifications(), []);
    });

    test('reads the order history with the session of the browser, without opening a tab', async () => {
      await signIn();
      const tabsBefore = (await ext.browser.pages()).length;
      await checkNow();
      assert.ok(site.state.requests.includes(`GET ${ORDERS}`));
      assert.equal((await ext.browser.pages()).length, tabsBefore);
    });

    test('stays quiet on a weekday that is not ticked, without asking the site', async () => {
      await signIn();
      const today = new Date().getDay();
      await control.evaluate(
        (reminderDays) => chrome.storage.local.set({ reminderDays }),
        EVERY_DAY.filter((day) => day !== today),
      );
      assert.deepEqual(await checkNow(), { ok: true, result: 'dayOff' });
      assert.deepEqual(await notifications(), []);
      assert.deepEqual(site.state.requests, []);

      await control.evaluate((reminderDays) => chrome.storage.local.set({ reminderDays }), [today]);
      assert.deepEqual(await checkNow(), { ok: true, result: 'reminded' });
    });

    test('asks to sign in when signed out, instead of guessing or staying silent', async () => {
      assert.deepEqual(await checkNow(), { ok: true, result: 'loggedOut' });
      assert.deepEqual(await notifications(), ['bhml-login']);
      assert.equal((await storage()).ignoredCount, 1);
    });

    test('a manual sign-in takes the sign-in notification down', async () => {
      await control.evaluate(() => chrome.storage.local.set({ credsConsent: 'declined' }));
      await checkNow();
      assert.deepEqual(await notifications(), ['bhml-login']);

      const page = await open('/de_DE/login');
      await page.type('#j_username', ACCOUNT.user);
      await page.type('#j_password', ACCOUNT.pass);
      await Promise.all([page.waitForNavigation(), page.click('#loginForm button[type="submit"]')]);
      await page.waitForSelector('a[href="/de_DE/logout"]');
      await waitForNotifications([]);
      assert.deepEqual(problems, []);

      // Signed in and nothing ordered: from here on it is the ordinary reminder.
      assert.deepEqual(await checkNow(), { ok: true, result: 'reminded' });
      assert.deepEqual(await notifications(), ['bhml-reminder']);
    });

    test('with a stored login, opening the login page signs in and clears the notification', async () => {
      // Store a login, then let the session expire.
      const first = await open('/de_DE/login');
      await first.type('#j_username', ACCOUNT.user);
      await first.type('#j_password', ACCOUNT.pass);
      await first.click('#loginForm button[type="submit"]');
      await first.waitForSelector('dialog.bhml-dialog[open]');
      await Promise.all([
        first.waitForNavigation(),
        first.click('.bhml-dialog__actions button:nth-child(2)'),
      ]);
      await first.close();
      await ext.browser.deleteCookie(...(await ext.browser.cookies()));
      site.state.sessions.clear();

      assert.deepEqual(await checkNow(), { ok: true, result: 'loggedOut' });
      assert.deepEqual(await notifications(), ['bhml-login']);

      // What a click on the notification does: open the login page in a new tab.
      const page = await newTab();
      await page.goto(`${SITE}/de_DE/login`);
      await page.waitForFunction((path) => location.pathname === path, {}, CATALOG);
      await page.waitForSelector('a[href="/de_DE/logout"]');
      await waitForNotifications([]);
    });

    test('a sign-in elsewhere is noticed by the next check', async () => {
      await checkNow();
      assert.deepEqual(await notifications(), ['bhml-login']);
      await signIn(); // the session cookie appears without any page of the site being open
      site.state.orders = [site.order(dal, new Date())];
      assert.deepEqual(await checkNow(), { ok: true, result: 'ordered' });
      assert.deepEqual(await notifications(), []);
    });

    test('a one-click order resets the ignored counter and is remembered for the day', async () => {
      await signIn();
      await checkNow();
      await checkNow();
      assert.equal((await storage()).ignoredCount, 2);
      const page = await open(CATALOG);
      await Promise.all([
        page.waitForNavigation({ timeout: 20000 }),
        page.click('.bhml-order-btn'),
      ]);
      const stored = await storage();
      assert.equal(stored.ignoredCount, 0);
      assert.equal(stored.orderedDate, ymd(new Date()));

      // Signed out right after ordering: no "please sign in" for an order that is known.
      await ext.browser.deleteCookie(...(await ext.browser.cookies()));
      site.state.sessions.clear();
      assert.deepEqual(await checkNow(), { ok: true, result: 'ordered' });
      assert.deepEqual(await notifications(), []);
    });
  });

  // ---- sign-in -------------------------------------------------------------------------------------------

  describe('stay signed in', () => {
    const typeCredentials = async (page, password = ACCOUNT.pass) => {
      await page.type('#j_username', ACCOUNT.user);
      await page.type('#j_password', password);
    };
    const submitAndAnswer = async (page, answer) => {
      await page.click('#loginForm button[type="submit"]');
      await page.waitForSelector('dialog.bhml-dialog[open]');
      assert.equal(new URL(page.url()).pathname, '/de_DE/login', 'the login waits for the answer');
      if (answer === 'escape') {
        await Promise.all([page.waitForNavigation(), page.keyboard.press('Escape')]);
      } else {
        const index = answer === 'save' ? 2 : 1;
        await Promise.all([
          page.waitForNavigation(),
          page.click(`.bhml-dialog__actions button:nth-child(${index})`),
        ]);
      }
    };
    /** Signs in by hand and lets the extension store the credentials. */
    const signInAndSave = async () => {
      const page = await open('/de_DE/login');
      await typeCredentials(page);
      await submitAndAnswer(page, 'save');
      await page.waitForSelector('a[href="/de_DE/logout"]');
      return page;
    };

    test('asks before storing anything and explains what happens', async () => {
      const page = await open('/de_DE/login');
      assert.equal(await page.$eval('#_spring_security_remember_me', (box) => box.checked), true);
      await typeCredentials(page);
      await page.click('#loginForm button[type="submit"]');
      const dialog = await page.waitForSelector('dialog.bhml-dialog[open]');
      const words = await dialog.evaluate((node) => node.textContent);
      assert.match(words, /inoffizielle Erweiterung/);
      assert.match(words, /Zugangsdaten gespeichert werden/);
      assert.match(words, /verschlüsselt auf diesem Gerät/);
      assert.equal(site.state.loginAttempts, 0, 'nothing is sent before the answer');
      assert.equal((await storage()).credsEnc, undefined);
    });

    test('"save" stores the credentials encrypted and signs in', async () => {
      await signInAndSave();
      const stored = await storage();
      assert.deepEqual(Object.keys(stored.credsEnc).sort(), ['data', 'iv', 'v']);
      assert.equal(stored.credsConsent, 'granted');
      const everything = JSON.stringify(stored);
      assert.ok(!everything.includes(ACCOUNT.pass) && !everything.includes(ACCOUNT.user));
      assert.equal(site.state.loginAttempts, 1);
      assert.deepEqual(problems, []);
    });

    test('"don\'t save" signs in, stores nothing and does not ask again', async () => {
      const page = await open('/de_DE/login');
      await typeCredentials(page);
      await submitAndAnswer(page, 'decline');
      await page.waitForSelector('a[href="/de_DE/logout"]');
      const stored = await storage();
      assert.equal(stored.credsEnc, undefined);
      assert.equal(stored.credsConsent, 'declined');

      await page.goto(`${SITE}/de_DE/logout`);
      await open('/de_DE/login', page);
      await typeCredentials(page);
      await Promise.all([page.waitForNavigation(), page.click('#loginForm button[type="submit"]')]);
      await page.waitForSelector('a[href="/de_DE/logout"]');
    });

    test('closing the dialog with Escape signs in and asks again next time', async () => {
      const page = await open('/de_DE/login');
      await typeCredentials(page);
      await submitAndAnswer(page, 'escape');
      await page.waitForSelector('a[href="/de_DE/logout"]');
      const stored = await storage();
      assert.equal(stored.credsEnc, undefined);
      assert.equal(stored.credsConsent, undefined);
    });

    test('a new tab is signed in automatically and lands on the catalog', async () => {
      const first = await signInAndSave();
      await first.close();
      await ext.browser.deleteCookie(...(await ext.browser.cookies())); // session expired
      site.state.sessions.clear();

      const page = await newTab();
      await page.goto(`${SITE}/de_DE/`);
      await page.waitForFunction((path) => location.pathname === path, {}, CATALOG);
      await page.waitForSelector('a[href="/de_DE/logout"]');
      assert.equal(site.state.loginAttempts, 2);
    });

    test('"Abmelden" really signs out', async () => {
      // Up to 3.5.4 the extension signed the user straight back in.
      const page = await signInAndSave();
      await Promise.all([page.waitForNavigation(), page.click('a[href="/de_DE/logout"]')]);
      await page.waitForSelector('.bhml-catalog-btn');
      await sleep(800);
      assert.equal(new URL(page.url()).pathname, '/de_DE/');
      assert.ok(await page.$('a[href="/de_DE/login"]'), 'still signed out');
      assert.equal(site.state.loginAttempts, 1);
    });

    test('a changed password is tried once, then the stale credentials are dropped', async () => {
      const first = await signInAndSave();
      await first.close();
      await ext.browser.deleteCookie(...(await ext.browser.cookies()));
      site.state.sessions.clear();
      site.state.password = 'neues-kennwort';

      const page = await newTab();
      await page.goto(`${SITE}/de_DE/`);
      assert.match(await toastText(page), /Automatische Anmeldung fehlgeschlagen/);
      assert.equal(new URL(page.url()).search, '?error=true');
      assert.equal(site.state.loginAttempts, 2, 'exactly one automatic attempt');
      const stored = await storage();
      assert.equal(stored.credsEnc, undefined);
      assert.equal(stored.credsConsent, 'ask');

      // Another new tab does not try the old password again.
      const another = await open('/de_DE/');
      await sleep(500);
      assert.equal(new URL(another.url()).pathname, '/de_DE/');
      assert.equal(site.state.loginAttempts, 2);
    });
  });

  // ---- popup -------------------------------------------------------------------------------------------------

  describe('popup', () => {
    const openPopup = async () => {
      const popup = await newTab();
      await popup.goto(ext.popupUrl);
      await popup.waitForFunction(() => document.getElementById('notifyAfter').value !== '');
      return popup;
    };
    const status = (popup) =>
      popup
        .waitForFunction(() => document.getElementById('status').textContent || false)
        .then((handle) => handle.jsonValue());

    test('shows the settings in German and saves changes', async () => {
      const popup = await openPopup();
      assert.equal(await text(popup, 'h2'), 'Bestell-Erinnerung');
      assert.equal(await text(popup, '#save'), 'Einstellungen speichern');
      assert.match(await text(popup, '#version'), /^v\d+\.\d+\.\d+$/);
      assert.equal(await text(popup, '#credentialsState'), 'nicht gespeichert');

      await popup.$eval('#notifyAfter', (input) => (input.value = '10:15'));
      await popup.$eval('#snoozeMin', (input) => (input.value = '999'));
      await popup.click('#reminderEnabled');
      await popup.click('#save');
      assert.equal(await status(popup), 'Gespeichert.');
      const stored = await storage();
      assert.equal(stored.notifyAfter, '10:15');
      assert.equal(stored.snoozeMin, 240, 'out-of-range values are clamped');
      assert.equal(stored.reminderEnabled, false);
      assert.deepEqual(problems, []);
    });

    test('offers one toggle per weekday, Monday first, on one line', async () => {
      await control.evaluate(() => chrome.storage.local.remove('reminderDays'));
      const popup = await openPopup();
      const days = await popup.$$eval('#days label', (labels) =>
        labels.map((label) => {
          const box = label.querySelector('input');
          const { top, left, right } = label.getBoundingClientRect();
          return {
            text: label.textContent,
            name: box.getAttribute('aria-label'),
            value: box.value,
            checked: box.checked,
            top,
            left,
            right,
          };
        }),
      );
      assert.equal(await text(popup, '.days legend'), 'Erinnern an');
      assert.deepEqual(
        days.map((day) => day.text),
        ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
      );
      assert.deepEqual(
        days.map((day) => day.value),
        ['1', '2', '3', '4', '5', '6', '0'],
      );
      assert.equal(days[0].name, 'Montag');
      assert.equal(days[6].name, 'Sonntag');
      assert.deepEqual(
        days.filter((day) => day.checked).map((day) => day.text),
        ['Mo', 'Di', 'Mi', 'Do', 'Fr'],
        'Monday to Friday unless chosen otherwise',
      );
      const bodyWidth = await popup.$eval('body', (body) => body.getBoundingClientRect().width);
      assert.ok(
        days.every((day) => day.top === days[0].top),
        'all on one line',
      );
      assert.ok(days[0].left >= 0 && days[6].right <= bodyWidth, 'inside the popup');
    });

    test('saves the chosen weekdays and insists on at least one', async () => {
      await control.evaluate(() => chrome.storage.local.set({ reminderDays: [1, 2, 3, 4, 5] }));
      const popup = await openPopup();
      const toggle = (day) => popup.click(`#days input[value="${day}"]`);

      await toggle(6); // Saturday on
      await toggle(3); // Wednesday off
      await popup.click('#save');
      assert.equal(await status(popup), 'Gespeichert.');
      assert.deepEqual((await storage()).reminderDays, [1, 2, 4, 5, 6]);

      const look = await popup.$eval('#days input[value="6"] + span', (chip) => {
        const style = getComputedStyle(chip);
        return { background: style.backgroundColor, color: style.color };
      });
      assert.deepEqual(look, { background: 'rgb(46, 125, 50)', color: 'rgb(255, 255, 255)' });

      for (const day of [1, 2, 4, 5, 6]) await toggle(day);
      await popup.click('#save');
      await popup.waitForFunction(() =>
        document.getElementById('status').textContent.includes('mindestens einen Wochentag'),
      );
      assert.deepEqual((await storage()).reminderDays, [1, 2, 4, 5, 6], 'nothing was saved');

      // The toggles work with the keyboard as well.
      await popup.focus('#days input[value="0"]');
      await popup.keyboard.press(' ');
      await popup.click('#save');
      await popup.waitForFunction(
        () => document.getElementById('status').textContent === 'Gespeichert.',
      );
      assert.deepEqual((await storage()).reminderDays, [0]);
      assert.deepEqual(problems, []);
    });

    test('saves only what was changed in it', async () => {
      const popup = await openPopup();
      // Meanwhile, a change arrives from another browser.
      await control.evaluate(() =>
        chrome.storage.local.set({ notifyAfter: '07:45', settingsChanged: { notifyAfter: 5 } }),
      );
      await popup.$eval('#snoozeMin', (input) => (input.value = '20'));
      await popup.click('#save');
      assert.equal(await status(popup), 'Gespeichert.');
      const { notifyAfter, snoozeMin, settingsChanged } = await storage();
      assert.deepEqual([notifyAfter, snoozeMin], ['07:45', 20]);
      assert.deepEqual(Object.keys(settingsChanged).sort(), ['notifyAfter', 'snoozeMin']);
      assert.equal(settingsChanged.notifyAfter, 5);
      assert.equal(await popup.$eval('#notifyAfter', (input) => input.value), '07:45');
    });

    test('switches the sync off and on, and tells when it does not work', async () => {
      await control.evaluate(() => chrome.storage.local.remove('syncEnabled'));
      let popup = await openPopup();
      const isOn = () => popup.$eval('#syncEnabled', (box) => box.checked);
      const errorShown = () =>
        popup.$eval('#syncError', (line) => (line.hidden ? null : line.textContent));
      assert.equal(await isOn(), true, 'on unless switched off');
      assert.equal(await errorShown(), null);
      assert.match(await text(popup, '#syncHint'), /Google.*Microsoft.*Zugangsdaten/);

      await popup.click('#syncEnabled');
      assert.match(await status(popup), /Abgleich ausgeschaltet/);
      assert.equal((await storage()).syncEnabled, false);

      await control.evaluate(() => chrome.storage.local.set({ syncError: 'quota exceeded' }));
      popup = await openPopup();
      assert.equal(await isOn(), false);
      assert.equal(await errorShown(), null, 'nobody cares while it is off');

      // A newer version in another browser stops the sync for real.
      await control.evaluate(() => chrome.storage.sync.set({ format: 99 }));
      await popup.click('#syncEnabled');
      await popup.waitForFunction(() =>
        document.getElementById('status').textContent.includes('eingeschaltet'),
      );
      await sleep(300);
      popup = await openPopup();
      assert.match(await errorShown(), /^Der Abgleich ruht: .*neuere Version/);

      await control.evaluate(() => chrome.storage.sync.clear());
      await sleep(300);
      await control.evaluate(() => chrome.storage.local.set({ syncError: 'quota exceeded' }));
      popup = await openPopup();
      assert.equal(await errorShown(), 'Der letzte Abgleich ist fehlgeschlagen: quota exceeded');
      await control.evaluate(async () => {
        await chrome.storage.local.set({ syncEnabled: false });
        await chrome.storage.sync.clear();
      });
      assert.deepEqual(problems, []);
    });

    test('has the answers to a reminder if its notification cannot have buttons', async () => {
      await signIn();
      const popup = await openPopup();
      const shown = await popup.$eval('#skip', (button) => button.offsetParent !== null);
      assert.equal(shown, IS_FIREFOX);
      if (!shown) return;

      await popup.click('#snooze');
      assert.equal(await status(popup), 'Erinnerung pausiert (Snooze).');
      assert.equal((await checkNow()).result, 'snoozed');
      const minutes = ((await storage()).snoozeUntil - Date.now()) / 60_000;
      assert.ok(minutes > 29 && minutes <= 30, `${minutes}`);

      await popup.click('#skip');
      await popup.waitForFunction(
        () => document.getElementById('status').textContent === 'Für heute übersprungen.',
      );
      assert.equal((await checkNow()).result, 'skipped');
      assert.equal((await storage()).skipDate, ymd(new Date()));
      assert.deepEqual(problems, []);
    });

    test('"Jetzt prüfen" says what the check found', async () => {
      const popup = await openPopup();
      await popup.click('#check');
      await popup.waitForFunction(() =>
        document.getElementById('status').textContent.includes('Nicht angemeldet'),
      );

      await signIn();
      await popup.click('#check');
      await popup.waitForFunction(() =>
        document.getElementById('status').textContent.includes('Erinnerung angezeigt'),
      );
    });

    test('the test notification reports back', async () => {
      const popup = await openPopup();
      await popup.click('#test');
      assert.match(await status(popup), /Benachrichtigung gesendet/);
    });

    test('shows stored credentials and deletes them on request', async () => {
      const page = await open('/de_DE/login');
      await page.type('#j_username', ACCOUNT.user);
      await page.type('#j_password', ACCOUNT.pass);
      await page.click('#loginForm button[type="submit"]');
      await page.waitForSelector('dialog.bhml-dialog[open]');
      await Promise.all([
        page.waitForNavigation(),
        page.click('.bhml-dialog__actions button:nth-child(2)'),
      ]);

      const popup = await openPopup();
      assert.equal(await text(popup, '#credentialsState'), 'gespeichert (verschlüsselt)');
      await popup.click('#forget');
      await popup.waitForFunction(
        () => document.getElementById('credentialsState').textContent === 'nicht gespeichert',
      );
      assert.equal((await storage()).credsEnc, undefined);
    });
  });

  // ---- export and import --------------------------------------------------------------------------------------

  describe('export and import', () => {
    const DAL_RATED = { [dal.code]: [1, 1798801996] };

    /** Runs in an extension page: closes the tab with another one, if there is such a tab. */
    const closeTab = async (url) => {
      const views = chrome.extension.getViews({ type: 'tab' });
      const view = views.find(({ location }) => location.href === url);
      if (!view) return false;
      const { id } = await view.chrome.tabs.getCurrent();
      await chrome.tabs.remove(id);
      return true;
    };
    /** Opens the page the way a user does, from the popup. */
    const openBackup = async () => {
      const popup = await newTab();
      await popup.goto(ext.popupUrl);
      await popup.waitForFunction(() => document.getElementById('notifyAfter').value !== '');
      await popup.click('#backup');
      // Firefox keeps the tests out of a tab that the extension has opened. They need one of their own.
      const url = new URL('/backup/backup.html', ext.popupUrl).href;
      for (let attempt = 0; !(await control.evaluate(closeTab, url)); attempt++) {
        assert.ok(attempt < 50, 'the page did not open');
        await sleep(100);
      }
      const page = await newTab();
      await page.goto(url);
      await page.waitForFunction(() => document.getElementById('count').textContent !== '');
      return page;
    };
    const exportTo = async (page) => {
      await page.click('#export');
      for (let attempt = 0; attempt < 50; attempt++) {
        const [name] = readdirSync(ext.downloads).filter((file) => file.endsWith('.json'));
        if (name) return join(ext.downloads, name);
        await sleep(100);
      }
      throw new Error('no file arrived');
    };
    /** Imports a file; resolves with the lines of the result. */
    const importFrom = async (page, path) => {
      await page.evaluate(() => document.getElementById('result').replaceChildren());
      if (IS_FIREFOX) {
        // It does not let the tests choose a file on an extension's page.
        await page.evaluate(
          (content) => {
            const chosen = new DataTransfer();
            chosen.items.add(new File([content], 'chosen.json'));
            const input = document.getElementById('file');
            input.files = chosen.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          },
          readFileSync(path, 'utf8'),
        );
      } else {
        const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('#import')]);
        await chooser.accept([path]);
      }
      await page.waitForSelector('#result p');
      return page.$$eval('#result p', (lines) => lines.map((line) => line.textContent));
    };

    test('a file takes everything but the login to another browser', async () => {
      await control.evaluate((ratings) => {
        const settings = { snoozeMin: 15, settingsChanged: { snoozeMin: 1798801000 } };
        const login = { credsEnc: { v: 1, iv: 'aXY=', data: 'geheim' }, credsConsent: 'granted' };
        return chrome.storage.local.set({ ratings, ...settings, ...login });
      }, DAL_RATED);
      let page = await openBackup();
      assert.equal(await text(page, '#count'), 'Bewertungen in diesem Browser: 1');
      const path = await exportTo(page);
      assert.match(path, /better-hofmann-menuelounge-\d{4}-\d{2}-\d{2}\.json$/);
      assert.equal(await text(page, '#result'), `Gespeichert als ${basename(path)}.`);
      const file = readFileSync(path, 'utf8');
      assert.doesNotMatch(file, /geheim|creds/);
      assert.deepEqual(JSON.parse(file).ratings, [
        { product: dal.code, rating: 1, changed: '2027-01-01T11:13:16.000Z' },
      ]);

      await page.close();
      await control.evaluate(() =>
        chrome.storage.local.remove(['ratings', 'snoozeMin', 'settingsChanged']),
      );
      page = await openBackup();
      assert.equal(await text(page, '#count'), 'Bewertungen in diesem Browser: 0');
      assert.deepEqual(await importFrom(page, path), [
        'Hinzugefügte Bewertungen: 1',
        'Geänderte Bewertungen: 0',
        'Unveränderte Bewertungen: 0',
        'Erinnerungseinstellungen: übernommen',
      ]);
      await page.waitForFunction(() =>
        document.getElementById('count').textContent.endsWith(': 1'),
      );
      const stored = await storage();
      assert.deepEqual(stored.ratings, DAL_RATED);
      assert.equal(stored.snoozeMin, 15);

      assert.deepEqual(
        await importFrom(page, path),
        [
          'Hinzugefügte Bewertungen: 0',
          'Geänderte Bewertungen: 0',
          'Unveränderte Bewertungen: 1',
          'Erinnerungseinstellungen: unverändert',
        ],
        'doing it again changes nothing',
      );
      assert.deepEqual(problems, []);
    });

    test('any other file is turned down without changing anything', async () => {
      await control.evaluate((ratings) => chrome.storage.local.set({ ratings }), DAL_RATED);
      const untouched = await storage();
      const page = await openBackup();
      const other = join(ext.downloads, 'other.json');
      for (const [content, expected] of [
        ['{"name": "something else"}', /keine Datei, die diese Erweiterung exportiert hat/],
        ['not JSON', /keine Datei, die diese Erweiterung exportiert hat/],
        ['x'.repeat(5_000_001), /keine Datei, die diese Erweiterung exportiert hat/],
        ['{"app":"better Hofmann MenueLounge","format":2,"ratings":[]}', /neueren Version/],
      ]) {
        writeFileSync(other, content);
        const [line] = await importFrom(page, other);
        assert.match(line, expected);
        assert.equal(await page.$eval('#result', (box) => box.className), 'error');
      }
      assert.deepEqual(await storage(), untouched);
    });
  });
});
