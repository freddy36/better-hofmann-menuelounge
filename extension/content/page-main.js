/*
 * better Hofmann MenueLounge — order-history grid helper (MAIN world).
 *
 * UNOFFICIAL extension. NOT developed by or affiliated with the operators of
 * MenueLounge / Hofmann Menü-Manufaktur GmbH.
 *
 * Runs in the page's own JavaScript world (at document_start) because it has
 * to talk to the page's jQuery / Kendo UI grid. The grid (#orderHistoryListGrid)
 * pages by 10, so a month with more orders hides the rest. This makes it show
 * ALL orders of the selected month:
 *
 *   1. the first paint already contains every row (no flash of only ten), and
 *   2. it stays that way when the month is switched, which makes the page swap
 *      in a fresh 10-per-page data source,
 *
 * until the user picks a page size in the pager themselves. That choice is then
 * respected; picking "Alle" switches the behaviour back on.
 */

(() => {
  'use strict';

  const GRID_ID = 'orderHistoryListGrid';
  const SHOW_EVERYTHING = 100000; // used when the row count is not known up front
  const PATCH_POLL_MS = 5;
  const PATCH_GIVE_UP_MS = 15000;
  const GRID_POLL_MS = 80;
  const GRID_GIVE_UP_MS = 20000;

  /** Repeats `attempt` until it returns true or `giveUpMs` have passed. */
  const pollUntil = (attempt, everyMs, giveUpMs) => {
    if (attempt()) return;
    const timer = setInterval(() => {
      if (attempt()) clearInterval(timer);
    }, everyMs);
    setTimeout(() => clearInterval(timer), giveUpMs);
  };

  // 1) Once the grid exists, keep "all rows" in force across data-source swaps.
  let watching = false;
  const keepShowingAllRows = () => {
    if (watching) return true;
    const $ = window.jQuery;
    const element = document.getElementById(GRID_ID);
    const grid = element && $?.(element).data('kendoGrid');
    if (!grid) return false;
    watching = true;

    let showAll = true; // until the user chooses a page size
    let seenDataSource = null;

    const showAllRows = () => {
      const dataSource = grid.dataSource;
      if (dataSource === seenDataSource) return; // only act once per data source
      seenDataSource = dataSource;
      const total = dataSource.total();
      // With pageSize === total the pager itself displays "Alle".
      if (showAll && total > 0 && dataSource.pageSize() !== total) dataSource.pageSize(total);
    };

    grid.bind('dataBound', showAllRows);
    // The pager's size dropdown reports the user's choice as a jQuery event.
    $(element).on('change', '.k-pager-sizes select', (event) => {
      showAll = String(event.target.value).toLowerCase() === 'all';
    });
    showAllRows();
    return true;
  };

  // 2) Wrap $.fn.kendoGrid before the page builds the grid, so that the very
  //    first render already uses a page size that fits every row.
  const patchGridFactory = () => {
    const $ = window.jQuery;
    const original = $?.fn?.kendoGrid;
    if (!original) return false;

    const patched = function (options) {
      const isOrderGrid = this.attr?.('id') === GRID_ID;
      try {
        const dataSource = options?.dataSource;
        if (isOrderGrid && dataSource && !Array.isArray(dataSource)) {
          const rows = dataSource.data?.JSONData ?? dataSource.data;
          dataSource.pageSize =
            Array.isArray(rows) && rows.length > 0 ? rows.length : SHOW_EVERYTHING;
        }
      } catch {
        // Leave the options untouched; keepShowingAllRows() corrects the page size.
      }
      const result = original.apply(this, arguments);
      try {
        if (isOrderGrid) keepShowingAllRows();
      } catch {
        // Never let this helper break the page's own grid set-up.
      }
      return result;
    };
    Object.assign(patched, original); // keep Kendo's static members (e.g. .widget)
    $.fn.kendoGrid = patched;
    return true;
  };

  pollUntil(patchGridFactory, PATCH_POLL_MS, PATCH_GIVE_UP_MS);
  // Safety net in case the grid was built before the factory could be wrapped.
  pollUntil(keepShowingAllRows, GRID_POLL_MS, GRID_GIVE_UP_MS);
})();
