/*
 * better Hofmann MenueLounge — one-click "Bestellen" (content script).
 *
 * Adds a "Bestellen" button next to the site's "Warenkorb" button. One click
 * puts the product into the cart, selects today's pickup time and submits the
 * cart, then opens the order history as confirmation. If there is something in
 * the cart already, the user chooses first: order all of it, or a single
 * product and have the others removed.
 *
 * Safety net: nothing is ordered unless
 *   - the order history could be read and shows no order for today yet,
 *   - the cart holds this product only, or the user has seen and confirmed all of it, and
 *   - a pickup time of today is selected.
 * All of this goes through the site's own controls, and its order button is
 * only pressed while the site has it unlocked, so the site's checks stay in force.
 */

BHML.order = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { t } = BHML;
  const { el, isShown, toast } = BHML.ui;

  const ADD_TO_CART_FORM = 'form.add_to_cart_form';
  const TILE = '.product__item, .carousel__item';
  const TILE_NAME = '.product__item--name, .carousel__item--name';
  const OUTCOME_FLAG = 'bhml:order-outcome'; // sessionStorage: result to show on the history page
  const OUTCOME_REASON = 'bhml:order-reason'; // sessionStorage: what the site said about it
  const FALLBACK_BUTTON_HEIGHT_PX = 48;

  /** Selectors on the cart page. */
  const CART = Object.freeze({
    entryForm: 'form[id^="updateCartForm"]', // one per product
    orderButton: '#preventDoubleClick', // the site's "order now" button
    slotPanel: '#shiftCycles', // the panel with the pickup times
    slot: 'input[type="radio"][name="shiftCycleCode"]', // one of them; data-date is its day
    slotTable: '.shift-cycle-table', // invisible until the site's scripts have taken over
    alert: '.global-alerts .alert',
  });

  const CART_POLL_MS = 150;
  const CART_GIVE_UP_MS = 30000;
  const CART_PATIENCE_MS = 7500; // what a loaded cart page does not offer by then is not coming
  const SITE_SETTLE_MS = 2000; // by then the site's scripts have done what they do by themselves
  const SLOT_RELOAD_MS = 6000; // by then the site has reloaded the cart with the new pickup time
  const SLOT_ATTEMPTS = 2;
  const ORDER_SETTLE_MS = 2500; // give the site time to book the order
  const VERIFY_TRIES = 6;
  const VERIFY_PAUSE_MS = 1500;
  const OUTCOME_TOAST_DELAY_MS = 1500;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---- building blocks ---------------------------------------------------------------------

  /**
   * Is there already an order for today? Anything short of a reliable "no"
   * counts as "unknown", so that a parsing problem can never cause a double order.
   * @returns {Promise<'ordered'|'none'|'loggedout'|'unknown'>}
   */
  const todaysOrder = async () => {
    const result = await BHML.fetchOrderStatus();
    return result.status === 'none' && !result.confident ? 'unknown' : result.status;
  };

  /** The name of the product a "Warenkorb" form belongs to: from its tile, else its own page. */
  const productName = (form) => {
    const tile = form.closest(TILE);
    const heading = tile ? tile.querySelector(TILE_NAME) : document.querySelector('h1');
    return heading?.textContent.trim() ?? '';
  };

  /** Adds one piece of the product to the cart, like the site's own form would. */
  const addToCart = async (code, form) => {
    try {
      const response = await fetch(BHML.ui.siteUrls().cartAdd, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({
          productCodePost: code,
          qty: '1',
          CSRFToken: form.querySelector('[name="CSRFToken"]')?.value ?? '',
        }),
      });
      return response.ok;
    } catch {
      return false;
    }
  };

  // ---- the cart ------------------------------------------------------------------------------

  const parsePage = (html) => new DOMParser().parseFromString(html, 'text/html');

  /** The cart page; null if it cannot be read, as for an empty cart, which the site has no page for. */
  const loadCart = async () => {
    const html = await BHML.fetchHtml(BHML.ui.siteUrls().cart);
    return html === null ? null : parsePage(html);
  };

  /** The products on a cart page: [{ number, code, name, quantity }]; `number` is the site's. */
  const cartEntries = (doc) =>
    [...doc.querySelectorAll(CART.entryForm)].flatMap((form) => {
      const field = (name) => form.querySelector(`[name="${name}"]`)?.value;
      const code = field('productCode');
      if (!code) return [];
      const item = form.closest('.item__list--item');
      return [
        {
          number: field('entryNumber'),
          code,
          name: item?.querySelector('.item__name')?.textContent.trim() ?? '',
          quantity: Number(field('quantity')),
        },
      ];
    });

  /** The pickup times a cart page offers for today; null if the canteen has none at all. */
  const todaysSlots = (doc) => {
    const slots = [...doc.querySelectorAll(CART.slot)];
    if (slots.length === 0 && !doc.querySelector(CART.slotPanel)) return null;
    const today = BHML.ymd();
    return slots.filter((slot) => slot.dataset.date === today && !slot.disabled);
  };

  /** Removes one product like the site's own button would; resolves with the cart as it is then. */
  const removeEntry = async (doc, number) => {
    try {
      const response = await fetch(BHML.ui.siteUrls().cartRemove, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          CSRFToken: doc.querySelector('[name="CSRFToken"]')?.value ?? '',
          entryNumbers: number,
        }),
      });
      return response.ok ? await loadCart() : null;
    } catch {
      return null;
    }
  };

  /**
   * Removes these products from the cart, and no others.
   *
   * One at a time: the site may number what is left anew each time, so every
   * number has to come from the cart as the last removal has left it.
   * @returns {Promise<boolean>} whether they are gone and everything else is still there
   */
  const removeFromCart = async (unwanted) => {
    if (unwanted.length === 0) return true;
    let doc = await loadCart();
    for (const { code, quantity } of unwanted) {
      const entries = doc ? cartEntries(doc) : [];
      const entry = entries.find((other) => other.code === code && other.quantity === quantity);
      if (!entry) return false;
      doc = await removeEntry(doc, entry.number);
      const expected = entries.filter((other) => other !== entry);
      if (!doc || !sameEntries(cartEntries(doc), expected)) return false;
    }
    return true;
  };

  const sameEntries = (entries, expected) => {
    const summary = (list) =>
      list
        .map(({ code, quantity }) => `${quantity}x${code}`)
        .sort()
        .join();
    return summary(entries) === summary(expected);
  };

  /**
   * The site always orders the whole cart. Shows what is in it, one product per
   * line, and asks: all of it, or a single one, which means removing the others?
   * @param {object[]} entries as from cartEntries()
   * @param {string} [added] code of the product that comes on top of what is in the cart
   * @returns {Promise<object[]|null>} the entries to be ordered; null for none
   */
  const chooseEntries = async (entries, added) => {
    const several = entries.length > 1;
    const line = ({ code, name, quantity }, index) =>
      el('li', { className: 'bhml-items__item' }, [
        el('span', { className: 'bhml-items__quantity', text: `${quantity} ×` }),
        el('span', { className: 'bhml-items__name', text: name || code }, [
          ...(code === added
            ? [' ', el('span', { className: 'bhml-items__new', text: t('orderChoiceNew') })]
            : []),
        ]),
        ...(several
          ? [
              el('button', {
                className: 'bhml-dialog__btn bhml-items__only',
                type: 'button',
                value: `only-${index}`,
                text: t('orderChoiceOnly'),
                aria: { label: `${t('orderChoiceOnly')}: ${name || code}` },
              }),
            ]
          : []),
      ]);
    const answer = await BHML.ui.confirm({
      title: t('orderChoiceTitle'),
      content: [
        several ? t('orderChoiceSeveral') : t('orderChoiceSingle'),
        el('ul', { className: 'bhml-items' }, entries.map(line)),
      ],
      confirmLabel: several ? t('orderChoiceAll') : t('orderButton'),
      cancelLabel: t('orderChoiceCancel'),
    });
    if (answer === 'confirm') return entries;
    const [, only] = /^only-(\d+)$/.exec(answer) ?? [];
    return only ? [entries[Number(only)]] : null;
  };

  /** The page in the frame once it has loaded; null before that or when it is another site's. */
  const loadedPage = (frame) => {
    const doc = frame.contentDocument;
    return doc?.readyState === 'complete' && doc.URL !== 'about:blank' ? doc : null;
  };

  /**
   * Gets the cart in the frame ready to be ordered for today.
   *
   * The site keeps its order button locked until a pickup time is selected, and
   * the cart remembers the one of the previous order, which is over. Selecting
   * one makes the site reload the cart, after which its scripts unlock the button.
   *
   * @param {HTMLIFrameElement} frame
   * @param {{code: string, quantity: number}[]} expected what may be ordered
   * @returns {Promise<{state: 'ready'|'empty'|'changed'|'loggedout'|'noslot'|'chooseslot'|'locked'|'error',
   *                    button?: HTMLElement, entries?: object[]}>} `entries` with 'changed': what
   *   is in the cart instead
   */
  const prepareCart = async (frame, expected) => {
    const giveUpAt = Date.now() + CART_GIVE_UP_MS;
    let page = null; // the cart page being looked at …
    let since = 0; // … and since when nothing has happened to it
    let reloading = false; // a pickup time was selected on it
    let attempts = 0;

    const look = () => {
      const doc = loadedPage(frame);
      if (!doc) return null;
      if (doc !== page) {
        page = doc;
        since = Date.now();
        reloading = false;
        return null; // the site's scripts get ready just after the page has loaded
      }
      const quietFor = Date.now() - since;
      if (reloading && quietFor < SLOT_RELOAD_MS) return null;

      if (doc.getElementById('loginForm')) return { state: 'loggedout' };
      const button = doc.querySelector(CART.orderButton);
      if (!button) return quietFor > CART_PATIENCE_MS ? { state: 'empty' } : null;
      const entries = cartEntries(doc);
      if (!sameEntries(entries, expected)) return { state: 'changed', entries };

      const todays = todaysSlots(doc);
      if (todays) {
        if (todays.length === 0) return { state: 'noslot' };
        const selected = todays.find((slot) => slot.checked);
        if (!selected || button.disabled) {
          const settled = quietFor > SITE_SETTLE_MS;
          if (!selected && todays.length > 1) return settled ? { state: 'chooseslot' } : null;
          const siteReady = doc.querySelector(CART.slotTable)?.style.visibility !== 'hidden';
          if (!settled && (selected || !siteReady)) return null;
          if (attempts === SLOT_ATTEMPTS) return settled ? { state: 'locked' } : null;
          const slot = selected ?? todays[0];
          attempts++;
          reloading = true;
          since = Date.now();
          if (BHML.isFirefox()) {
            // The site submits its form on "click", still with the old day, and again on "change".
            // Chrome sends the last of these requests, Firefox the first.
            slot.checked = true;
            slot.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            slot.checked = false; // so that selecting it counts as a change
            slot.click();
          }
          return null;
        }
      }
      if (button.disabled) return quietFor > CART_PATIENCE_MS ? { state: 'locked' } : null;
      return { state: 'ready', button };
    };

    while (Date.now() < giveUpAt) {
      const result = look();
      if (result) return result;
      await sleep(CART_POLL_MS);
    }
    return { state: 'error' };
  };

  /** What the site has to say on the page in the frame, e.g. why it refused an order. */
  const siteMessage = (frame) =>
    [...(loadedPage(frame)?.querySelectorAll(CART.alert) ?? [])]
      .map((alert) => alert.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' ');

  /** Opens the cart in a hidden frame. */
  const openCart = () => {
    const frame = el('iframe', {
      className: 'bhml-hidden-frame',
      tabIndex: -1,
      aria: { hidden: 'true' },
      src: BHML.ui.sitePaths().cart,
    });
    document.body.append(frame);
    return frame;
  };

  /**
   * Submits the cart and checks the order history for the new order.
   * @param {string} code the product this is about
   * @param {object[]} wanted what is to be ordered, as from chooseEntries()
   * @returns {Promise<{outcome: string, reason?: string}>} 'ok', 'unconfirmed' (then with the
   *   site's reason, if it gave one) or, when nothing was submitted, 'notadded', 'notremoved',
   *   'declined' or a state of prepareCart()
   */
  const submitCart = async (code, wanted) => {
    let frame = openCart();
    try {
      let cart = await prepareCart(frame, wanted);
      if (cart.state === 'changed') {
        // The cart could not be read before, or something has happened to it since.
        const { entries } = cart;
        if (!entries.some((entry) => entry.code === code)) return { outcome: 'notadded' };
        const chosen = await chooseEntries(entries);
        if (!chosen) return { outcome: 'declined' };
        const others = entries.filter((entry) => !chosen.includes(entry));
        if (!(await removeFromCart(others))) return { outcome: 'notremoved' };
        frame.remove();
        frame = openCart();
        cart = await prepareCart(frame, chosen);
      }
      if (cart.state !== 'ready') return { outcome: cart.state };
      cart.button.click();
      await sleep(ORDER_SETTLE_MS);
      for (let attempt = 1; attempt <= VERIFY_TRIES; attempt++) {
        if ((await todaysOrder()) === 'ordered') return { outcome: 'ok' };
        if (attempt < VERIFY_TRIES) await sleep(VERIFY_PAUSE_MS);
      }
      return { outcome: 'unconfirmed', reason: siteMessage(frame) };
    } finally {
      frame.remove();
    }
  };

  // ---- the order itself ---------------------------------------------------------------------------

  const BLOCKED_MESSAGE = Object.freeze({
    ordered: 'orderAlreadyOrdered',
    loggedout: 'orderLoggedOut',
    unknown: 'orderStatusUnknown',
  });
  const FAILED_MESSAGE = Object.freeze({
    notadded: 'orderAddFailed',
    notremoved: 'orderRemoveFailed',
    empty: 'orderCartEmpty',
    changed: 'orderCartChanged',
    loggedout: 'orderLoggedOut',
    noslot: 'orderNoSlot',
    chooseslot: 'orderChooseSlot',
    locked: 'orderLocked',
    error: 'orderCartFailed',
  });

  /** Opens the order history, where the outcome is shown as a toast. */
  const showOutcomeOnHistoryPage = (outcome, reason = '') => {
    sessionStorage.setItem(OUTCOME_FLAG, outcome);
    sessionStorage.setItem(OUTCOME_REASON, reason);
    BHML.ui.navigate(BHML.ui.sitePaths().orders);
  };

  let orderInProgress = false;

  /** Orders for today: check, let choose if there is more than this product, submit, verify. */
  const orderProduct = async (code, form, button) => {
    if (orderInProgress) return; // one order at a time, whichever button was pressed
    orderInProgress = true;
    const idleLabel = button.textContent;
    const progress = (messageKey) => {
      button.textContent = t(messageKey);
    };
    button.disabled = true;
    try {
      progress('orderChecking');
      const status = await todaysOrder();
      if (status !== 'none') {
        toast(t(BLOCKED_MESSAGE[status]), 'error');
        return;
      }

      const cart = await loadCart();
      const inCart = cart ? cartEntries(cart) : [];
      if (inCart.length > 0 && todaysSlots(cart)?.length === 0) {
        toast(t('orderNoSlot'), 'error'); // before anything in the cart is touched
        return;
      }

      // It is there already after an attempt that got no further than the cart.
      const isInCart = inCart.some((entry) => entry.code === code);
      const all = isInCart ? inCart : [...inCart, { code, name: productName(form), quantity: 1 }];
      const wanted =
        inCart.length > 0 ? await chooseEntries(all, isInCart ? undefined : code) : all;
      if (!wanted) return;

      // First add, then remove: if the site does not have it any more, nothing else is lost.
      if (!isInCart && wanted.some((entry) => entry.code === code)) {
        progress('orderAdding');
        if (!(await addToCart(code, form))) {
          toast(t('orderAddFailed'), 'error');
          return;
        }
      }
      const others = inCart.filter((entry) => !wanted.includes(entry));
      if (others.length > 0) {
        progress('orderRemoving');
        if (!(await removeFromCart(others))) {
          toast(t('orderRemoveFailed'), 'error');
          return;
        }
      }

      progress('orderPlacing');
      const { outcome, reason } = await submitCart(
        wanted.length === 1 ? wanted[0].code : code,
        wanted,
      );
      if (outcome === 'ok') {
        // Tell the reminder right away; its next check sees the order for itself.
        await BHML.set({ [K.ignoredCount]: 0, [K.orderedDate]: BHML.ymd() });
        showOutcomeOnHistoryPage('ok');
      } else if (outcome === 'unconfirmed') {
        showOutcomeOnHistoryPage('unconfirmed', reason);
      } else if (outcome !== 'declined') {
        toast(t(FAILED_MESSAGE[outcome]), 'error');
      }
    } catch (error) {
      console.warn('[bHML] order failed', error);
      toast(t('orderCartFailed'), 'error');
    } finally {
      orderInProgress = false;
      button.disabled = false;
      button.textContent = idleLabel;
    }
  };

  // ---- page integration ------------------------------------------------------------------------------

  /**
   * Puts a "Bestellen" button beside every "Warenkorb" button.
   *
   * Only for products the site itself lets you order: for an unavailable
   * product the site drops the submit button (leaving a wishlist button), so a
   * missing or hidden submit button means "no order button".
   */
  const addProductButtons = () => {
    for (const form of document.querySelectorAll(ADD_TO_CART_FORM)) {
      const actions = form.parentElement;
      if (!actions || actions.querySelector('.bhml-order-btn')) continue;
      const code = form.querySelector('[name="productCodePost"]')?.value;
      const cartButton = form.querySelector('button[type="submit"], input[type="submit"]');
      if (!code || !cartButton || !isShown(cartButton)) continue;

      const button = el('button', {
        className: 'bhml-order-btn',
        type: 'button',
        text: t('orderButton'),
        title: t('orderButtonTitle'),
      });
      // Same height and vertical margins as "Warenkorb", so the two line up on
      // tiles and on the detail page alike.
      const cartStyle = getComputedStyle(cartButton);
      const cartHeight = cartButton.getBoundingClientRect().height;
      button.style.height = `${cartHeight > 0 ? cartHeight : FALLBACK_BUTTON_HEIGHT_PX}px`;
      button.style.marginTop = cartStyle.marginTop;
      button.style.marginBottom = cartStyle.marginBottom;
      button.addEventListener('click', () => orderProduct(code, form, button));

      actions.classList.add('bhml-actions');
      actions.append(button);
    }
  };

  /** On the order history: reports how a one-click order just went. */
  const showPendingOutcome = () => {
    if (!BHML.PAGE.isOrders(location.pathname)) return;
    const outcome = sessionStorage.getItem(OUTCOME_FLAG);
    if (!outcome) return;
    const reason = sessionStorage.getItem(OUTCOME_REASON);
    sessionStorage.removeItem(OUTCOME_FLAG);
    sessionStorage.removeItem(OUTCOME_REASON);
    setTimeout(() => {
      if (outcome === 'ok') toast(t('orderPlaced'), 'ok');
      else if (reason) toast(t('orderUnconfirmedReason', reason), 'error');
      else toast(t('orderUnconfirmed'), 'error');
    }, OUTCOME_TOAST_DELAY_MS);
  };

  return { addProductButtons, showPendingOutcome };
})();
