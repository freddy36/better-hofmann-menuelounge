/*
 * Browser-side script of the mock site's cart page (served as /_ui/cart.js by
 * mock-site.js; NOT part of the extension).
 *
 * It does what the live site's scripts were seen doing on 2026-12-28:
 *
 *   - Only shortly AFTER the page has loaded, they attach their handlers, make
 *     the pickup times visible and unlock the order buttons, provided that the
 *     server has marked a pickup time as selected.
 *   - A pickup time that the hidden fields remember, but the server has not
 *     marked, gets selected as well. That comes too late to unlock the buttons.
 *   - Selecting a pickup time submits the form twice: from the click handler,
 *     with the old date still in the hidden field, and from the change handler
 *     with the new one. The browser drops the first request for the second.
 *   - An order button opens its data-ordernow-url.
 */

(() => {
  'use strict';

  const READY_DELAY_MS = 40;

  const setUp = () => {
    const form = document.getElementById('updateCartCycleForm');
    const table = form.querySelector('.shift-cycle-table');
    const radios = [...form.querySelectorAll('input[type="radio"]')];
    const buttons = [...document.querySelectorAll('[id="preventDoubleClick"]')];
    const field = (id) => document.getElementById(id);
    const unlock = (unlocked) => {
      for (const button of buttons) button.disabled = !unlocked;
    };
    const labelOf = (radio) =>
      form.querySelectorAll('th')[radio.closest('td').cellIndex].dataset.label;

    for (const button of buttons) {
      button.addEventListener('click', () => {
        window.location = button.dataset.ordernowUrl;
      });
    }
    unlock(radios.length === 0 || radios.some((radio) => radio.checked));

    for (const radio of radios) {
      radio.addEventListener('click', () => {
        unlock(false);
        form.submit();
      });
      radio.addEventListener('change', () => {
        field('shiftDateIso').value = radio.dataset.date;
        field('shiftCycleCode').value = radio.value;
        field('shiftDateLabel').value = labelOf(radio);
        form.submit();
      });
      const remembered =
        radio.value === field('shiftCycleCode').value &&
        labelOf(radio) === field('shiftDateLabel').value;
      if (remembered) radio.checked = true;
    }
    if (table) table.style.visibility = '';
  };

  window.addEventListener('load', () => setTimeout(setUp, READY_DELAY_MS));
})();
