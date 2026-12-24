/*
 * better Hofmann MenueLounge — one-click "Bestellen" (content script).
 *
 * Adds a "Bestellen" button next to the site's "Warenkorb" button. One click
 * puts the product into the cart and submits the cart, without a further
 * prompt, then opens the order history as confirmation.
 *
 * Safety net: nothing is ordered unless the order history could be read and
 * shows no order for today yet. The cart itself is submitted by pressing the
 * site's own order button, so the site's checks (CSRF token, double-click
 * guard) stay in force.
 */

BHML.order = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { t } = BHML;
  const { el, isShown, toast } = BHML.ui;

  const ADD_TO_CART_FORM = 'form.add_to_cart_form';
  const CART_ORDER_BUTTON_ID = 'preventDoubleClick'; // the site's "order now" button
  const OUTCOME_FLAG = 'bhml:order-outcome'; // sessionStorage: result to show on the history page
  const FALLBACK_BUTTON_HEIGHT_PX = 48;

  const CART_POLL_MS = 150;
  const CART_POLL_TRIES = 50; // then the cart counts as empty
  const CART_LOAD_TIMEOUT_MS = 12000;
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

  /** Adds one piece of the product to the cart, like the site's own form would. */
  const addToCart = async (code, form) => {
    try {
      const response = await fetch(BHML.ui.sitePaths().cartAdd, {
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

  /**
   * Loads the cart in a hidden same-origin frame and waits for the site's order button.
   * @returns {Promise<{frame: HTMLIFrameElement, state: 'ready'|'empty'|'loggedout'|'error',
   *                    button?: HTMLElement}>}
   */
  const openCart = () =>
    new Promise((resolve) => {
      const frame = el('iframe', { className: 'bhml-hidden-frame', tabIndex: -1 });
      frame.setAttribute('aria-hidden', 'true');

      let poll = null;
      let timeout = null;
      const finish = (state, button) => {
        clearInterval(poll);
        clearTimeout(timeout);
        resolve({ frame, state, button });
      };
      timeout = setTimeout(() => finish('error'), CART_LOAD_TIMEOUT_MS);

      frame.addEventListener(
        'load',
        () => {
          let tries = 0;
          poll = setInterval(() => {
            let doc;
            try {
              doc = frame.contentDocument;
            } catch {
              return finish('error');
            }
            if (!doc) return undefined;
            if (doc.getElementById('loginForm')) return finish('loggedout');
            const button = doc.getElementById(CART_ORDER_BUTTON_ID);
            if (button) return finish('ready', button);
            if (++tries > CART_POLL_TRIES) return finish('empty');
            return undefined;
          }, CART_POLL_MS);
        },
        { once: true }, // the frame loads again after the order is sent; never press twice
      );

      frame.src = BHML.ui.sitePaths().cart;
      document.body.append(frame);
    });

  /**
   * Submits the cart and checks the order history for the new order.
   * @returns {Promise<'ok'|'unconfirmed'|'empty'|'loggedout'|'error'>}
   */
  const submitCart = async () => {
    const { frame, state, button } = await openCart();
    try {
      if (state !== 'ready') return state;
      button.click();
      await sleep(ORDER_SETTLE_MS);
      for (let attempt = 1; attempt <= VERIFY_TRIES; attempt++) {
        if ((await todaysOrder()) === 'ordered') return 'ok';
        if (attempt < VERIFY_TRIES) await sleep(VERIFY_PAUSE_MS);
      }
      return 'unconfirmed';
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
    empty: 'orderCartEmpty',
    loggedout: 'orderLoggedOut',
    error: 'orderCartFailed',
  });

  /** Opens the order history, where the outcome is shown as a toast. */
  const showOutcomeOnHistoryPage = (outcome) => {
    sessionStorage.setItem(OUTCOME_FLAG, outcome);
    BHML.ui.navigate(BHML.ui.sitePaths().orders);
  };

  let orderInProgress = false;

  /** Orders one product for today: check, add to cart, submit, verify. */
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

      progress('orderAdding');
      if (!(await addToCart(code, form))) {
        toast(t('orderAddFailed'), 'error');
        return;
      }

      progress('orderPlacing');
      const outcome = await submitCart();
      if (outcome === 'ok') {
        // Tell the reminder right away; its next check sees the order for itself.
        await BHML.set({ [K.ignoredCount]: 0, [K.orderedDate]: BHML.ymd() });
        showOutcomeOnHistoryPage('ok');
      } else if (outcome === 'unconfirmed') {
        showOutcomeOnHistoryPage('unconfirmed');
      } else {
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
    sessionStorage.removeItem(OUTCOME_FLAG);
    setTimeout(() => {
      if (outcome === 'ok') toast(t('orderPlaced'), 'ok');
      else toast(t('orderUnconfirmed'), 'error');
    }, OUTCOME_TOAST_DELAY_MS);
  };

  return { addProductButtons, showPendingOutcome };
})();
