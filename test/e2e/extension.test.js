/*
 * End-to-end tests: the real, unpacked extension in a real Chrome, against the
 * mock site. Run with `npm run test:e2e`.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { PRODUCTS } from '../helpers/site.js';
import { SITE, findChrome, launchWithExtension } from './browser.js';
import { ACCOUNT, startMockSite } from './mock-site.js';

const [dal, nudeln, suppe] = PRODUCTS;
const CATALOG = '/de_DE/Betriebsverpflegung/c/10000';
const ORDERS = '/de_DE/my-account/orders';
const RED = 'rgb(200, 16, 46)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const daysAgo = (days) => new Date(Date.now() - days * 24 * 3600 * 1000);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const ymd = (date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

const skip = findChrome() ? false : 'no Chrome found (set CHROME_PATH)';

describe('extension in Chrome', { skip }, () => {
  let site;
  let ext;
  /** An extension page, used to look at storage and talk to the service worker. */
  let control;
  /** Errors and warnings logged by pages opened in the current test. */
  let problems;

  before(async () => {
    site = await startMockSite();
    ext = await launchWithExtension(site.port);
    control = await ext.browser.newPage();
    await control.goto(ext.popupUrl);
  });

  after(async () => {
    await ext?.close();
    await site?.close();
  });

  beforeEach(async () => {
    for (const page of await ext.browser.pages()) if (page !== control) await page.close();
    await ext.browser.deleteCookie(...(await ext.browser.cookies()));
    site.reset();
    problems = [];
    await control.evaluate(async () => {
      await chrome.runtime.sendMessage({ type: 'credentials:clear' });
      await chrome.storage.local.clear();
      // Remind on any day and at any time of day, whenever the tests happen to run.
      await chrome.storage.local.set({
        enabled: true,
        reminderDays: [0, 1, 2, 3, 4, 5, 6],
        notifyAfter: '00:00',
        snoozeMin: 30,
        fallbackDeadline: '23:59',
      });
      for (const id of Object.keys(await chrome.notifications.getAll())) {
        await chrome.notifications.clear(id);
      }
    });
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
    test('has a localized name and description within the store limits', async () => {
      const manifest = await control.evaluate(() => chrome.runtime.getManifest());
      assert.equal(manifest.name, 'better Hofmann MenueLounge');
      assert.ok(manifest.description.length > 20 && manifest.description.length <= 132);
      assert.match(manifest.description, /menuelounge\.com/);
    });

    test('Chrome fills the placeholders of the German messages', async () => {
      // The test browser is German (see browser.js).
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

    test("the extension's own placeholders match what Chrome fills in", async () => {
      const differences = await control.evaluate(async () => {
        const table = await BHML.readMessages('de');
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
      const down = `.bhml-rate[data-code="${dal.code}"] [data-value="bad"]`;
      await page.click(down);
      await page.waitForSelector(`${down}[aria-pressed="true"]`);
      await sleep(100);
      assert.deepEqual((await storage()).ratings, { [dal.code]: { r: 'bad', name: dal.name } });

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

      await page.click(`.bhml-rate[data-code="${nudeln.code}"] [data-value="bad"]`);
      await page.waitForSelector('.carousel__item.bhml-tile--disliked');
      const framed = await tileHeight();
      assert.ok(framed.frame > 100, `frame is ${framed.frame}px high`);
      assert.equal(framed.slot, collapsed.slot, 'the carousel layout does not move');
    });

    test('ratings can be given with the keyboard', async () => {
      await signIn();
      const page = await open(CATALOG);
      await page.focus(`.bhml-rate[data-code="${suppe.code}"] [data-value="good"]`);
      await page.keyboard.press('Enter');
      await page.waitForSelector(
        `.bhml-rate[data-code="${suppe.code}"] [data-value="good"][aria-pressed="true"]`,
      );
    });

    test('a rating made in one tab shows up in another that is already open', async () => {
      await signIn();
      const first = await open(CATALOG);
      const second = await open('/de_DE/');
      await first.bringToFront(); // background tabs are not rendered
      await first.click(`.bhml-rate[data-code="${dal.code}"] [data-value="good"]`);
      await second.bringToFront();
      await second.waitForSelector(
        `.bhml-rate[data-code="${dal.code}"] [data-value="good"][aria-pressed="true"]`,
      );
      await second.click(`.bhml-rate[data-code="${nudeln.code}"] [data-value="neutral"]`);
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
      await page.click(`${rated} [data-value="good"]`);
      await sleep(200);

      const catalog = await open(CATALOG);
      await catalog.waitForSelector(
        `.bhml-rate[data-code="${nudeln.code}"] [data-value="good"][aria-pressed="true"]`,
      );
    });
  });

  // ---- one-click order ----------------------------------------------------------------------------

  describe('one-click order', () => {
    const orderButton = `.product__item:has(.bhml-rate[data-code="${dal.code}"]) .bhml-order-btn`;
    const posts = (path) => site.state.requests.filter((request) => request === `POST ${path}`);

    test('orders the product and confirms it on the order history', async () => {
      await signIn();
      const page = await open(CATALOG);
      await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click(orderButton)]);

      assert.equal(new URL(page.url()).pathname, ORDERS);
      assert.match(await toastText(page), /Bestellung aufgegeben/);
      assert.equal(site.state.placedOrders, 1);
      assert.equal(site.state.orders[0].product, dal.name);
      assert.equal(posts('/de_DE/cart/placeOrder').length, 1, 'the cart is submitted exactly once');
      assert.deepEqual(site.state.cart, []);
      assert.deepEqual(problems, []);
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
      assert.deepEqual(posts('/de_DE/cart/placeOrder'), []);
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

    test('plain-text credentials of earlier versions still work and get encrypted', async () => {
      await control.evaluate(
        (account) =>
          chrome.storage.local.set({
            user: account.user,
            pass: account.pass,
            credsConsent: 'granted',
          }),
        ACCOUNT,
      );
      const page = await newTab();
      await page.goto(`${SITE}/de_DE/`);
      await page.waitForFunction((path) => location.pathname === path, {}, CATALOG);
      const stored = await storage();
      assert.equal(stored.pass, undefined);
      assert.equal(stored.user, undefined);
      assert.ok(stored.credsEnc);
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
      assert.equal(await text(popup, 'h2'), 'Bestell-Reminder');
      assert.equal(await text(popup, '#save'), 'Einstellungen speichern');
      assert.match(await text(popup, '#version'), /^v\d+\.\d+\.\d+$/);
      assert.equal(await text(popup, '#credentialsState'), 'nicht gespeichert');

      await popup.$eval('#notifyAfter', (input) => (input.value = '10:15'));
      await popup.$eval('#snoozeMin', (input) => (input.value = '999'));
      await popup.click('#enabled');
      await popup.click('#save');
      assert.equal(await status(popup), 'Gespeichert.');
      const stored = await storage();
      assert.equal(stored.notifyAfter, '10:15');
      assert.equal(stored.snoozeMin, 240, 'out-of-range values are clamped');
      assert.equal(stored.enabled, false);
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
      await popup.keyboard.press('Space');
      await popup.click('#save');
      await popup.waitForFunction(
        () => document.getElementById('status').textContent === 'Gespeichert.',
      );
      assert.deepEqual((await storage()).reminderDays, [0]);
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
});
