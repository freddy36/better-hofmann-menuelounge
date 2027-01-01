/*
 * A local HTTPS server that plays menuelounge.com for the end-to-end tests:
 * login with a session cookie, catalog, cart, order placement and order
 * history, all in memory. Chrome is pointed at it with --host-rules, so the
 * extension sees the real origin https://menuelounge.com.
 *
 * Page markup comes from test/helpers/site.js (see the notes there on what was
 * modelled on the live site and what was not).
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ORDER_LOCALES,
  PRODUCTS,
  CSRF,
  cartPage,
  catalogPage,
  confirmationPage,
  errorPage,
  homePage,
  inEnglish,
  isoDate,
  loginPage,
  orderDetailsPopup,
  orderEntry,
  ordersPage,
  productPage,
} from '../helpers/site.js';

export const ACCOUNT = { user: 'test.nutzer@example.com', pass: 'geheim-123' };

const SESSION_COOKIE = 'JSESSIONID';
const SITE_SCRIPT = readFileSync(new URL('./site-scripts.js', import.meta.url), 'utf8');
const CART_SCRIPT = readFileSync(new URL('./cart-scripts.js', import.meta.url), 'utf8');
const ORDERS_PAGE_SCRIPTS =
  '<script src="/_ui/site.js"></script><script src="/_ui/slow.js"></script>';

/** A throw-away self-signed certificate for the mock host. */
const createCertificate = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bhml-cert-'));
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
        ...['-subj', '/CN=menuelounge.com', '-addext', 'subjectAltName=DNS:menuelounge.com'],
        ...['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')],
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const readBody = async (request) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  return new URLSearchParams(body);
};

/**
 * @returns {Promise<{port: number, state: object, reset: () => void, close: () => Promise<void>}>}
 */
export const startMockSite = async () => {
  const state = {};
  const reset = () => {
    Object.assign(state, {
      sessions: new Set(),
      password: ACCOUNT.pass,
      cart: [],
      // The pickup times on offer, and the one the cart remembers: that of an order a week ago.
      slots: [{ day: new Date(), code: '1', deadline: '23:59' }],
      slot: { day: new Date(Date.now() - 7 * 24 * 3600 * 1000), code: '' },
      slotRequests: [], // the date in every request that selects a pickup time
      refusal: '', // the site's reason for not accepting orders
      alert: '', // shown on the next cart page
      orders: [], // orders of the "current month"
      otherMonths: {}, // { 'YYYY-MM': order[] } for the month dropdown
      orderSeq: 100000,
      addToCartFails: false,
      addToCartIgnored: false, // the site says yes, but does not add anything
      cartUnavailable: 0, // that many requests for the cart are answered with an error first
      removalFails: false,
      removalIgnored: false, // the site says yes, but does not remove anything
      requests: [], // "METHOD /path" of every request, for assertions
      placedOrders: 0,
      loginAttempts: 0,
    });
  };
  reset();

  const loggedIn = (request) => {
    const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(request.headers.cookie ?? '');
    return match !== null && state.sessions.has(match[1]);
  };

  const handle = async (request, response) => {
    // The Firefox of the tests comes here with everything, also with its own business.
    if (request.headers.host !== 'menuelounge.com') return response.writeHead(404).end();
    const url = new URL(request.url, 'https://menuelounge.com');
    const method = request.method;
    state.requests.push(`${method} ${url.pathname}`);
    const translate = url.pathname.startsWith('/en_DE') ? inEnglish : (text) => text;
    const path = url.pathname
      .replace(/^\/en_DE(?=\/|$)/, '/de_DE')
      .replace('/Business-Catering/', '/Betriebsverpflegung/');

    const send = (status, body, headers = {}) => {
      response.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        ...headers,
      });
      response.end(translate(body));
    };
    const redirect = (location, headers = {}) =>
      send(302, '', { Location: translate(location), ...headers });
    const signedIn = loggedIn(request);

    // ---- static bits -----------------------------------------------------------------
    if (path === '/_ui/site.js') {
      return send(200, SITE_SCRIPT, { 'Content-Type': 'text/javascript; charset=utf-8' });
    }
    if (path === '/_ui/cart.js') {
      return send(200, CART_SCRIPT, { 'Content-Type': 'text/javascript; charset=utf-8' });
    }
    if (path === '/_ui/slow.js') {
      // Keeps the parser busy for a moment, like the real page's other scripts do.
      await new Promise((resolve) => setTimeout(resolve, 80));
      return send(200, '', { 'Content-Type': 'text/javascript; charset=utf-8' });
    }
    if (path === '/favicon.ico') return send(204, '');

    // ---- session ----------------------------------------------------------------------
    if (path === '/de_DE/login' && method === 'GET') {
      return send(
        200,
        loginPage({ error: url.searchParams.get('error') === 'true', loggedIn: signedIn }),
      );
    }
    if (path === '/de_DE/j_spring_security_check' && method === 'POST') {
      const form = await readBody(request);
      state.loginAttempts++;
      const ok =
        form.get('CSRFToken') === CSRF &&
        form.get('j_username') === ACCOUNT.user &&
        form.get('j_password') === state.password;
      if (!ok) return redirect('/de_DE/login?error=true');
      const session = `s${state.sessions.size + 1}-${Date.now()}`;
      state.sessions.add(session);
      return redirect('/de_DE/', {
        'Set-Cookie': `${SESSION_COOKIE}=${session}; Path=/; Secure; HttpOnly; SameSite=Lax`,
      });
    }
    if (path === '/de_DE/logout') {
      state.sessions.clear();
      return redirect('/de_DE/', { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0` });
    }

    // ---- public pages -------------------------------------------------------------------
    if (path === '/de_DE/' || path === '/de_DE') return send(200, homePage({ loggedIn: signedIn }));
    if (path === '/de_DE/Betriebsverpflegung/c/10000') {
      return send(200, catalogPage({ loggedIn: signedIn }));
    }
    const productMatch = /\/p\/(\d+)$/.exec(path);
    if (productMatch && method === 'GET') {
      const product = PRODUCTS.find(({ code }) => code === productMatch[1]);
      return product
        ? send(200, productPage(product, { loggedIn: signedIn }))
        : send(404, 'not found');
    }

    // ---- everything below needs a session ---------------------------------------------------
    if (!signedIn) return redirect('/de_DE/login');

    if (path === '/de_DE/my-account/orders' && method === 'GET') {
      return send(200, ordersPage({ orders: state.orders, scripts: ORDERS_PAGE_SCRIPTS }));
    }
    const monthMatch = /^\/de_DE\/my-account\/orders\/(\d{4}-\d{2})$/.exec(path);
    if (monthMatch && method === 'POST') {
      const orders = state.otherMonths[monthMatch[1]] ?? state.orders;
      const json = orders.length
        ? JSON.stringify({ locales: ORDER_LOCALES, orders, grandTotal: '0,00 €' })
        : '';
      return send(200, json, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    const popupMatch = /\/searchOrderPopup\/(\d+)$/.exec(path);
    if (popupMatch) {
      const all = [state.orders, ...Object.values(state.otherMonths)].flat();
      const order = all.find(({ orderNumber }) => orderNumber === popupMatch[1]);
      const product = PRODUCTS.find((p) => (p.historyName ?? p.name) === order?.product);
      return product ? send(200, orderDetailsPopup(product)) : send(404, 'not found');
    }

    if (path === '/de_DE/cart' && method === 'GET') {
      // Like the real site: an empty cart is answered with an error page.
      if (state.cart.length === 0) return send(500, errorPage());
      if (state.cartUnavailable > 0) {
        state.cartUnavailable--;
        return send(503, errorPage());
      }
      const html = cartPage({
        items: state.cart,
        slots: state.slots,
        remembered: state.slot,
        alert: state.alert,
        scripts: '<script src="/_ui/cart.js"></script>',
      });
      state.alert = '';
      return send(200, html);
    }
    if (path === '/de_DE/cart/entry/execute/REMOVE' && method === 'POST') {
      const form = await readBody(request);
      if (state.removalFails || form.get('CSRFToken') !== CSRF) return send(500, errorPage());
      for (const number of form.getAll('entryNumbers')) {
        // The products are numbered as they come, so those behind this one move up.
        const product = [...new Set(state.cart)][Number(number)];
        if (!state.removalIgnored) state.cart = state.cart.filter((item) => item !== product);
      }
      return redirect('/de_DE/cart');
    }
    if (path === '/de_DE/cart/updateCartCycle' && method === 'GET') {
      const date = url.searchParams.get('shiftDateIso');
      // The code comes twice: from the hidden field and from the radio button.
      const code = url.searchParams.getAll('shiftCycleCode').at(-1);
      state.slotRequests.push(date);
      state.slot = state.slots.find((slot) => isoDate(slot.day) === date && slot.code === code) ?? {
        ...state.slot,
        code: '',
      };
      return redirect('/de_DE/cart');
    }
    if (path === '/de_DE/cart/add' && method === 'POST') {
      const form = await readBody(request);
      const product = PRODUCTS.find(({ code }) => code === form.get('productCodePost'));
      if (state.addToCartFails || form.get('CSRFToken') !== CSRF || !product?.available) {
        return send(500, errorPage());
      }
      if (!state.addToCartIgnored) state.cart.push(product);
      return send(200, '{"quantity":1}', { 'Content-Type': 'application/json' });
    }
    if (path === '/de_DE/cart/orderNow' && method === 'GET') {
      if (state.refusal || !state.slots.includes(state.slot) || state.cart.length === 0) {
        state.alert = state.refusal;
        return redirect('/de_DE/cart');
      }
      for (const product of state.cart) {
        state.orders.unshift(
          orderEntry({ product, pickup: state.slot.day, orderNumber: String(++state.orderSeq) }),
        );
        state.placedOrders++;
      }
      state.cart = [];
      return redirect('/de_DE/checkout/orderConfirmation');
    }
    if (path === '/de_DE/checkout/orderConfirmation') return send(200, confirmationPage());

    return send(404, 'not found');
  };

  const server = https.createServer(createCertificate(), (request, response) => {
    handle(request, response).catch((error) => {
      response.writeHead(500);
      response.end(String(error));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: server.address().port,
    state,
    reset,
    /** Convenience for tests: an order entry for the mock's order history. */
    order: (product, pickup, extra = {}) =>
      orderEntry({ product, pickup, orderNumber: String(++state.orderSeq), ...extra }),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
};
