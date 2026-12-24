/*
 * A stand-in for menuelounge.com, used by the unit tests (as HTML strings) and
 * by the end-to-end tests (served by test/e2e/mock-site.js).
 *
 * The markup of the tiles, the order history, the "Bestelldetails" popup, the
 * header and the login form is modelled on the structure of the live site as
 * captured on 2026-12-23. All products, orders and accounts are invented.
 *
 * NOT captured from the live site (the extension's own expectations, see
 * README "What is and isn't verified"): the cart page with its "Bestellende"
 * line and order button.
 */

export const PRODUCTS = [
  { code: '000000000000040001', name: 'Linsen-Dal mit Reis', slug: 'Linsen-Dal', available: true },
  // The catalog quotes part of the name; the order history drops the quotes.
  {
    code: '000000000000040002',
    name: "Nudelpfanne 'Gartenart' - mit Kräutern",
    historyName: 'Nudelpfanne Gartenart - mit Kräutern',
    slug: 'Nudelpfanne',
    available: true,
  },
  { code: '000000000000040003', name: 'Kartoffelsuppe', slug: 'Kartoffelsuppe', available: false },
  {
    code: '000000000000040004',
    name: 'Mehrkorn-Gemüsetaler',
    slug: 'Gemuesetaler',
    available: true,
  },
  {
    code: '000000000000040005',
    name: 'Käse & Lauch Suppe',
    slug: 'Kaese-Lauch-Suppe',
    available: true,
  },
];

export const CSRF = 'test-csrf-token';

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );

const pad2 = (n) => String(n).padStart(2, '0');

/** "23.12.2026" */
export const germanDate = (d) =>
  `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;

const productPath = (product) =>
  `/de_DE/Betriebsverpflegung/Hauptspeisen/${product.slug}/p/${product.code}`;

// ---- page frame ----------------------------------------------------------------------------

/** Just enough of the site's CSS for layout-dependent behaviour to be realistic. */
const SITE_CSS = `
  body { margin: 0; font: 14px/1.4 Arial, sans-serif; background: #eaf3ea; }
  .row::after, .clearfix::after { content: ''; display: table; clear: both; }
  .row { margin: 0 -10px; }
  [class*='col-'] { float: left; box-sizing: border-box; padding: 0 10px; }
  .col-xs-12, .col-md-12 { width: 100%; }
  .col-xs-9 { width: 75%; } .col-xs-6 { width: 50%; } .col-xs-1 { width: 8.3333%; }
  .col-sm-3 { width: 25%; }
  .display-none { display: none; }
  .nav-general { background: #205a4e; height: 40px; margin: 0; }
  .btn { display: inline-block; padding: 12px; border: 0; font-size: 16px; }
  .btn-block { display: block; width: 100%; }
  .btn-hmm-cart { background: #205a4e; color: #fff; height: 48px; }
  .btn-hmm-wish { background: #f9b730; color: #fff; height: 48px; }
  .product__item, .carousel__item { position: relative; }
  .carousel .carousel__item, .carousel__component--carousel .carousel__item { display: block; }
  .product__item { min-height: 300px; }
  .owl-item { float: left; width: 340px; }
  .glyphicon { position: relative; top: 1px; display: inline-block; font-style: normal; line-height: 1; }
  .glyphicon-thumbs-up::before { content: '\\1F44D'; }
  .glyphicon-minus::before { content: '\\2212'; }
  .glyphicon-thumbs-down::before { content: '\\1F44E'; }
  .glyphicon-zoom-in::before { content: '\\1F50D'; }
  .glyphicon-heart-empty::before { content: '\\2661'; }
  button.add-favorite-product { position: absolute; top: 0; right: 0; z-index: 4; width: 40px; background: none; }
  table { border-collapse: collapse; width: 100%; background: #fff; }
  th, td { padding: 8px; border: 1px solid #ddd; text-align: left; }
`;

const header = ({ loggedIn }) => `
  <header>
    <div class="row">
      <a class="js-site-logo" href="/de_DE/"><img alt="Hofmann Menü-Manufaktur" width="140" height="28"></a>
      <a href="/de_DE/cart" class="mini-cart-link js-mini-cart-link">0 Artikel</a>
      ${
        loggedIn
          ? '<a href="/de_DE/my-account">TEST NUTZER</a> <a href="/de_DE/logout">Abmelden</a>'
          : '<a href="/de_DE/login">Anmelden</a>'
      }
    </div>
    <div class="row nav-general"><div class="col-md-12 col-lg-12">
      <a href="/de_DE/Betriebsverpflegung/Hauptspeisen/c/10200">Hauptspeisen</a>
    </div></div>
  </header>`;

/** @param {{title?: string, loggedIn?: boolean, body: string, scripts?: string}} page */
export const page = ({
  title = 'MenueLounge',
  loggedIn = true,
  body,
  scripts = '',
}) => `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>${SITE_CSS}</style></head>
<body class="language-de">${header({ loggedIn })}
<main>${body}</main>
${scripts}
</body></html>`;

// ---- products ---------------------------------------------------------------------------------

const cartForm = (product) => `
      <div id="addToCartTitle" class="display-none">Warenkorb</div>
      <form id="customAddToCartForm" class="add_to_cart_form" action="/de_DE/cart/add" method="post">
        <input type="hidden" name="productCodePost" value="${product.code}">
        <input type="hidden" id="qty" class="qty js-qty-selector-input add-to-cart-qty" name="qty" value="1">
        <button type="submit" class="btn btn-primary btn-block js-add-to-cart js-enable-btn btn-hmm-cart btn-hmm-cart-color addToCart-btn"><span>&gt;&gt; Warenkorb</span></button>
        <div><input type="hidden" name="CSRFToken" value="${CSRF}"></div>
      </form>`;

const wishlistForm = (product) => `
      <form id="addToWishListForm" action="${productPath(product)}" method="post">
        <input type="hidden" name="productCodePost" value="${product.code}">
        <div class="container"><div class="row">
          <button id="addToWishListButton" type="submit" class="btn btn-lg col-xs-12 btn-hmm-wish addToWish-btn"><span class="glyphicon glyphicon-check"></span> Wunschliste</button>
        </div></div>
        <div><input type="hidden" name="CSRFToken" value="${CSRF}"></div>
      </form>`;

/** One product tile; `kind` is "product" (catalog grid) or "carousel" (start page). */
export const tile = (product, kind = 'product') => `
  <div class="${kind}__item">
    <button id="favIcon-${product.code}" class="add-favorite-product btn btn-block glyphicon glyphicon-heart-empty"></button>
    <div class="col-xs-12 ${kind}__item--header">
      <div class="${kind}__item--thumb"><a href="${productPath(product)}"><img alt="" width="160" height="160"></a></div>
    </div>
    <div class="col-xs-12 ${kind}__item--body">
      <div class="${kind}__item--name"><a href="${productPath(product)}">${escapeHtml(product.name)}</a></div>
      <div class="col-xs-12 ${kind}__item--basicinfo">
        <div class="carousel_product-code_order-nr"><span>Best-Nr.</span> <span id="product-code-${product.code}">${Number(product.code)}</span></div>
        <span class="carousel-price">4,57 €</span>
      </div>
    </div>
    <div class="col-xs-12 ${kind}__item--actions">${product.available ? cartForm(product) : wishlistForm(product)}
    </div>
  </div>`;

export const catalogPage = ({ products = PRODUCTS, loggedIn = true } = {}) =>
  page({
    title: 'Betriebsverpflegung',
    loggedIn,
    body: `<div class="row"><div class="col-xs-12 product__listing product__grid">
      ${products.map((product) => `<div class="col-xs-6 col-sm-3">${tile(product)}</div>`).join('')}
    </div></div>`,
  });

export const homePage = ({ products = PRODUCTS, loggedIn = true } = {}) =>
  page({
    title: 'MenueLounge | Startseite',
    loggedIn,
    body: `<div class="carousel__component"><div class="carousel__component--carousel owl-carousel"><div class="owl-stage-outer"><div class="owl-stage">
      ${products.map((product) => `<div class="owl-item">${tile(product, 'carousel')}</div>`).join('')}
    </div></div></div></div>`,
  });

export const productPage = (product, { loggedIn = true } = {}) =>
  page({
    title: product.name,
    loggedIn,
    body: `<h1>${escapeHtml(product.name)}</h1>
      <div class="AddToCart-AddToCartAction">${product.available ? cartForm(product) : wishlistForm(product)}</div>`,
  });

// ---- order history -------------------------------------------------------------------------------

/**
 * One entry of the order list the site embeds in the page.
 * @param {{product: object, pickup: Date, placed?: Date, orderNumber: string}} order
 */
export const orderEntry = ({ product, pickup, placed = pickup, orderNumber }) => ({
  datePlaced: `${germanDate(placed)} 12:25`,
  dateAndShift: `${germanDate(pickup)} 13:00 Uhr`,
  canteen: 'Testkantine im 1.OG',
  product: product.historyName ?? product.name,
  salaryConversion: false,
  total: '4,57 €',
  action: `/my-account/orders/cancelOrderPopup/${orderNumber}`,
  orderNumber,
  showCancelButton: false,
});

export const ORDER_LOCALES = {
  datePlaced: 'Bestelldatum',
  dateAndShift: 'Ausgabedatum und Schicht',
  canteen: 'Kantine',
  product: 'Artikel',
  total: 'Betrag',
  action: 'Aktion',
};

/** The JSON the site puts into data-json-data ('' when the month has no orders). */
export const ordersJson = (orders) =>
  orders.length === 0
    ? ''
    : JSON.stringify({ locales: ORDER_LOCALES, orders, grandTotal: '0,00 €' });

/** A row as the site's grid renders it (see ACC.common.appendIconOnText). */
export const orderRow = (order) => `
        <tr>
          <td>${order.datePlaced}</td><td>${order.dateAndShift}</td><td>${escapeHtml(order.canteen)}</td>
          <td><div class='row'><div class='col-xs-1' style='display: inline-block;'><a href='#' id='hmmOrderHistorySearch' data-link='/de_DE/my-account/orders/searchOrderPopup/${order.orderNumber}' class='js-display-details-order' data-cbox-title='Bestelldetails anzeigen'><span class='glyphicon glyphicon-zoom-in'></span></a></div> <div class='col-xs-9' style='display: inline-block;'>${escapeHtml(order.product)}</div></div></td>
          <td>${order.total}</td><td></td>
        </tr>`;

export const orderTable = (orders) => `
      <table role="grid">
        <thead><tr>${Object.entries(ORDER_LOCALES)
          .map(([field, label]) => `<th data-field="${field}">${label}</th>`)
          .join('')}</tr></thead>
        <tbody>${orders.map(orderRow).join('')}</tbody>
      </table>`;

/**
 * The order-history page. `rendered` adds the table the site's script would
 * build from the embedded JSON (which is all a plain HTTP request ever sees).
 */
export const ordersPage = ({ orders = [], loggedIn = true, rendered = false, scripts = '' } = {}) =>
  page({
    title: 'Meine Bestellungen',
    loggedIn,
    scripts,
    body: `<form id="hmmOrderHistoryDateForm" action="#" method="post">
        <select id="hmmMonthAndYearDate" name="hmmMonthAndYearDate" class="form-control"><option value="2026-12" selected>Dezember 2026</option><option value="2026-11">November 2026</option></select>
      </form>
      <div class="account-section-content content-empty" id="orderHistoryListGridEmpty" style="display:none;"> Keine Bestellungen gefunden</div>
      <div class="account-section-content"><div class="account-orderhistory" style="margin-right: 10px">
        <div class="account-overview-table " id="orderHistoryListGrid" ${rendered ? '' : 'style="display:none;"'} data-json-data='${escapeHtml(ordersJson(orders)).replace(/&quot;/g, '"')}' data-remove-title='Bestellung stornieren' data-order-details-display-title='Bestelldetails anzeigen' data-grand-total-name="Gesamtsumme:">${rendered ? orderTable(orders) : ''}</div>
      </div></div>`,
  });

/** The fragment behind the magnifier ("Bestelldetails") of one order. */
export const orderDetailsPopup = (product) => `
  <div id="hmmAccountPopup" class="col-xs-12"><div class="account-orderdetail account-consignment"><ul class="item__list">
    <li class="item__list--item">
      <div class="item__image"><a href="${productPath(product)}"><img alt=""></a></div>
      <div class="item__info"><a href="${productPath(product)}"><span class="item__name">${escapeHtml(product.name)}</span></a><div class="item__code">${Number(product.code)}</div></div>
    </li>
  </ul></div></div>`;

// ---- login ------------------------------------------------------------------------------------------

export const loginPage = ({ error = false, loggedIn = false } = {}) =>
  page({
    title: 'Anmelden',
    loggedIn,
    body: `${error ? '<div class="global-alerts"><div class="alert alert-danger alert-dismissable getAccAlert">Ihr Benutzername oder Kennwort war falsch.</div></div>' : ''}
      <form id="loginForm" action="/de_DE/j_spring_security_check" method="post">
        <div class="form-group"><label class="control-label" for="j_username">E-Mail</label><input id="j_username" name="j_username" class="form-control" type="text"></div>
        <div class="form-group"><label class="control-label" for="j_password">Kennwort</label><input id="j_password" name="j_password" class="form-control" type="password" autocomplete="new-password"></div>
        <div class="forgotten-password"><a href="#" class="js-password-forgotten">Neues Kennwort anfordern</a></div>
        <label><input type="checkbox" id="_spring_security_remember_me" name="_spring_security_remember_me" class="checkbox remember-me-checkbox"> Angemeldet bleiben</label>
        <button type="submit" class="btn btn-primary btn-block">Anmelden</button>
        <div><input type="hidden" name="CSRFToken" value="${CSRF}"></div>
      </form>`,
  });

// ---- cart (not captured from the live site; see the note at the top) ----------------------------------------

/**
 * @param {{items: object[], deadline?: string, day?: Date}} cart deadline as "HH:MM"
 */
export const cartPage = ({ items, deadline = '12:30', day = new Date() }) =>
  page({
    title: 'Warenkorb',
    body: `<h1>Warenkorb</h1>
      <div class="cart-slot">Ausgabe am ${pad2(day.getDate())}.${pad2(day.getMonth() + 1)}. &ndash; <strong>Bestellende</strong>: ${deadline} Uhr</div>
      <ul>${items.map((item) => `<li>${escapeHtml(item.name)}</li>`).join('')}</ul>
      <form id="placeOrderForm" action="/de_DE/cart/placeOrder" method="post">
        <input type="hidden" name="CSRFToken" value="${CSRF}">
        <button type="submit" id="preventDoubleClick" class="btn btn-primary">Kostenpflichtig bestellen</button>
      </form>`,
  });

/** What the site answers for the cart while it is empty (HTTP 500). */
export const errorPage = () => `<!DOCTYPE html><html><head><title>Server Error</title></head>
<body><h1>Ohje ...</h1><p>Bitte entschuldigen Sie, da ist wohl etwas schief gelaufen.</p></body></html>`;
