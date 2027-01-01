/*
 * Browser-side script of the mock site's order-history page (served as
 * /_ui/site.js by mock-site.js; NOT part of the extension).
 *
 * It imitates, in a few lines each, the pieces of the real page that the
 * extension's MAIN-world helper (content/page-main.js) talks to:
 *
 *   - `jQuery` with `$.fn.kendoGrid`, `.data('kendoGrid')` and delegated `.on()`
 *   - a grid whose data source pages by 10 and offers "Alle / 5 / 10 / 20"
 *   - the month dropdown, which swaps in a fresh 10-per-page data source
 *
 * The behaviour mirrors what was observed on the live site (Kendo UI
 * 2021.2.511): with pageSize === total the pager shows "Alle"; the pager's own
 * change handler runs before handlers delegated on the grid element.
 */

(() => {
  'use strict';

  const LANGUAGE = document.documentElement.lang; // "de_DE" or "en_DE", as in the paths

  // ---- a jQuery lookalike ---------------------------------------------------------------

  class Wrapped {
    constructor(element) {
      this.element = element;
      this.length = element ? 1 : 0;
    }
    attr(name, value) {
      if (value === undefined) return this.element?.getAttribute(name) ?? undefined;
      this.element.setAttribute(name, value);
      return this;
    }
    data(key) {
      if (!this.element) return undefined;
      if (key === 'kendoGrid') return this.element.kendoGrid;
      const raw = this.element.getAttribute(`data-${key}`);
      if (raw === null) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    on(type, selector, handler) {
      (this.element.delegated ??= []).push({ type, selector, handler });
      return this;
    }
  }

  const $ = (target) =>
    new Wrapped(typeof target === 'string' ? document.querySelector(target) : target);
  $.fn = Wrapped.prototype;

  /** Runs delegated handlers like jQuery: innermost element first. */
  const triggerDelegated = (type, target) => {
    for (let node = target.parentElement; node; node = node.parentElement) {
      for (const entry of node.delegated ?? []) {
        if (entry.type === type && target.matches(entry.selector)) entry.handler({ type, target });
      }
    }
  };

  // ---- a Kendo-like data source and grid ----------------------------------------------------

  class DataSource {
    constructor({ data, pageSize }) {
      this.rows = data?.JSONData ?? data ?? [];
      this.size = pageSize;
      this.listeners = [];
    }
    total() {
      return this.rows.length;
    }
    pageSize(value) {
      if (value === undefined) return this.size;
      this.size = value;
      this.read();
      return undefined;
    }
    view() {
      return this.rows.slice(0, this.size);
    }
    read() {
      for (const listener of this.listeners) listener();
    }
  }

  const COLUMNS = ['datePlaced', 'dateAndShift', 'canteen', 'product', 'total', 'action'];
  const PAGE_SIZES = ['all', '5', '10', '20'];
  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

  class Grid {
    constructor(element, options) {
      this.element = element;
      this.locales = options.locales;
      this.handlers = { dataBound: [] };
      this.renders = 0;
      window.orderGridRenders = []; // row count of every render, for the tests
      this.setDataSource(new DataSource(options.dataSource));
    }
    bind(eventName, handler) {
      this.handlers[eventName].push(handler);
    }
    setDataSource(dataSource) {
      this.dataSource = dataSource;
      dataSource.listeners.push(() => this.render());
      this.render();
    }
    render() {
      const { dataSource } = this;
      const rows = dataSource.view();
      const cell = (order, field) =>
        field === 'product'
          ? `<div class='row'><div class='col-xs-1' style='display: inline-block;'><a href='#' data-link='/${LANGUAGE}/my-account/orders/searchOrderPopup/${order.orderNumber}' class='js-display-details-order' data-cbox-title='Bestelldetails anzeigen'><span class='glyphicon glyphicon-zoom-in'></span></a></div> <div class='col-xs-9' style='display: inline-block;'>${escapeHtml(order.product)}</div></div>`
          : field === 'action'
            ? ''
            : escapeHtml(order[field]);
      const selected =
        dataSource.pageSize() === dataSource.total() ? 'all' : String(dataSource.pageSize());
      this.element.innerHTML = `
        <table role="grid">
          <thead><tr>${COLUMNS.map((field) => `<th data-field="${field}">${escapeHtml(this.locales[field])}</th>`).join('')}</tr></thead>
          <tbody>${rows.map((order) => `<tr>${COLUMNS.map((field) => `<td>${cell(order, field)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
        <div class="k-pager-wrap">
          <span class="k-pager-sizes"><select>${PAGE_SIZES.map((size) => `<option value="${size}"${size === selected ? ' selected' : ''}>${size === 'all' ? 'Alle' : size}</option>`).join('')}</select> Elemente pro Seite</span>
          <span class="k-pager-info">Einträge 1 - ${rows.length} von ${dataSource.total()}</span>
        </div>`;
      if (!PAGE_SIZES.includes(selected)) this.element.querySelector('select').value = '';

      // The pager reacts to its dropdown first, then delegated handlers run.
      const select = this.element.querySelector('.k-pager-sizes select');
      select.addEventListener('change', () => {
        const chosen = select.value;
        dataSource.pageSize(chosen === 'all' ? dataSource.total() : Number(chosen));
        triggerDelegated('change', {
          matches: (s) => select.matches(s),
          parentElement: this.element,
          value: chosen,
        });
      });

      window.orderGridRenders.push(rows.length);
      for (const handler of this.handlers.dataBound) handler();
    }
  }

  $.fn.kendoGrid = function (options) {
    this.element.kendoGrid = new Grid(this.element, options);
    return this;
  };
  window.jQuery = window.$ = $;

  // ---- what the page does with them --------------------------------------------------------------

  const showGrid = (show) => {
    document.getElementById('orderHistoryListGrid').style.display = show ? '' : 'none';
    document.getElementById('orderHistoryListGridEmpty').style.display = show ? 'none' : '';
  };

  document.addEventListener('DOMContentLoaded', () => {
    const $grid = window.jQuery('#orderHistoryListGrid');
    const jsonData = $grid.data('json-data');
    if (jsonData) {
      showGrid(true);
      $grid.kendoGrid({
        locales: jsonData.locales,
        dataSource: { data: { JSONData: jsonData.orders }, pageSize: 10 },
      });
    } else {
      showGrid(false);
    }

    document.getElementById('hmmMonthAndYearDate').addEventListener('change', async (event) => {
      const response = await fetch(`/${LANGUAGE}/my-account/orders/${event.target.value}`, {
        method: 'POST',
      });
      const text = await response.text();
      const grid = $grid.data('kendoGrid');
      if (text.trim() === '') {
        if (grid) showGrid(false);
        return;
      }
      const data = JSON.parse(text);
      showGrid(true);
      const dataSource = new DataSource({ data: data.orders, pageSize: 10 });
      if (grid) {
        grid.setDataSource(dataSource);
        grid.dataSource.read();
      } else {
        $grid.kendoGrid({
          locales: data.locales,
          dataSource: { data: { JSONData: data.orders }, pageSize: 10 },
        });
      }
    });
  });
})();
