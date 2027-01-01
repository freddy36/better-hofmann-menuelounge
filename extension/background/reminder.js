/*
 * better Hofmann MenueLounge — order reminder (service worker only).
 *
 * Decides, on every periodic check, whether the user still has to order for
 * today and shows an OS notification if so. When the user is signed out the
 * order status cannot be read; the notification then asks for a sign-in
 * instead. Everything is read with plain authenticated requests; no tab is
 * ever opened for a check.
 */

BHML.reminder = (() => {
  'use strict';

  const K = BHML.KEYS;
  const CHECK = BHML.CHECK;
  const { t } = BHML;

  const NOTIFICATION = Object.freeze({
    reminder: 'bhml-reminder', // nothing ordered yet
    urgent: 'bhml-reminder-urgent', // the same, staying on screen until answered
    login: 'bhml-login', // signed out: the order status cannot be checked
    loginUrgent: 'bhml-login-urgent',
    test: 'bhml-test',
  });

  /** A notification turns urgent this long before the deadline. */
  const URGENT_WINDOW_MS = 30 * 60_000;
  /** Clicking the body of an urgent notification postpones it by this much. */
  const URGENT_SNOOZE_MIN = 10;

  const ICON_URL = chrome.runtime.getURL('icons/icon128.png');

  // ---- the two things the user can be asked for ---------------------------------------

  /**
   * `texts` gives title, message and the label of the first button; `page` is
   * where on the site the user is taken to act on it.
   */
  const ASK = Object.freeze({
    order: Object.freeze({
      id: NOTIFICATION.reminder,
      urgentId: NOTIFICATION.urgent,
      page: 'catalog',
      texts: (time, urgent, snoozeMin) =>
        urgent
          ? {
              title: t('notifyUrgentTitle', time),
              message: t('notifyUrgentMessage', URGENT_SNOOZE_MIN),
              action: t('notifyButtonOrder'),
            }
          : {
              title: t('notifyTitle'),
              message: t('notifyMessage', time),
              action: t('notifyButtonSnooze', snoozeMin),
            },
    }),
    signIn: Object.freeze({
      id: NOTIFICATION.login,
      urgentId: NOTIFICATION.loginUrgent,
      page: 'login',
      texts: (time, urgent, snoozeMin) =>
        urgent
          ? {
              title: t('notifyLoginUrgentTitle', time),
              message: t('notifyLoginUrgentMessage', URGENT_SNOOZE_MIN),
              action: t('notifyButtonSignIn'),
            }
          : {
              title: t('notifyLoginTitle'),
              message: t('notifyLoginMessage', time),
              action: t('notifyButtonSnooze', snoozeMin),
            },
    }),
  });

  const ASK_IDS = Object.values(ASK).flatMap((ask) => [ask.id, ask.urgentId]);
  const askOf = (id) => Object.values(ASK).find((ask) => ask.id === id || ask.urgentId === id);

  // ---- notifications (callback API wrapped once, so callers can await) ---------------

  /** @returns {Promise<string|null>} error message, or null on success */
  const createNotification = (id, options) =>
    new Promise((resolve) => {
      chrome.notifications.create(id, options, () =>
        resolve(chrome.runtime.lastError?.message ?? null),
      );
    });

  const clearNotification = (id) =>
    new Promise((resolve) => {
      chrome.notifications.clear(id, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });

  const clearAll = (ids) => Promise.all(ids.map(clearNotification));

  /** Notifications speak the language last used on the site, else the browser's. */
  const speakSiteLanguage = async () => {
    const language = await BHML.getOne(K.siteLanguage, null);
    await BHML.useLanguage(language);
    return language;
  };

  /** Takes down whatever the reminder is currently showing. */
  const clearReminders = () => clearAll(ASK_IDS);

  /** Shows one notification of the given kind, replacing any other of the reminder's. */
  const show = async (ask, deadlineMs, urgent, snoozeMin) => {
    await speakSiteLanguage();
    const { title, message, action } = ask.texts(BHML.hhmm(deadlineMs), urgent, snoozeMin);
    await clearReminders();
    return createNotification(urgent ? ask.urgentId : ask.id, {
      type: 'basic',
      iconUrl: ICON_URL,
      title,
      message,
      // Firefox refuses both. There, the buttons are in the popup.
      ...(!BHML.isFirefox() && {
        buttons: [{ title: action }, { title: t('notifyButtonSkip') }],
        requireInteraction: urgent,
      }),
      priority: urgent ? 2 : 1,
    });
  };

  /** @returns {Promise<string|null>} error message, or null when the notification was shown */
  const sendTest = async () => {
    await speakSiteLanguage();
    return createNotification(NOTIFICATION.test, {
      type: 'basic',
      iconUrl: ICON_URL,
      title: t('extName'),
      message: t('notifyTestMessage'),
      priority: 2,
    });
  };

  // ---- user answers ------------------------------------------------------------------

  const snooze = async (minutes) => {
    const duration = minutes ?? ((await BHML.getOne(K.snoozeMin)) || BHML.DEFAULTS[K.snoozeMin]);
    await BHML.set({ [K.snoozeUntil]: Date.now() + duration * 60_000 });
  };

  const skipToday = () => BHML.set({ [K.skipDate]: BHML.ymd() });

  const openPage = async (page) => {
    const language = await BHML.getOne(K.siteLanguage, null);
    await chrome.tabs.create({ url: BHML.siteUrls(language)[page], active: true });
  };

  /**
   * First button: snooze, or on an urgent notification "do it now" (order or
   * sign in). Second button: skip today.
   */
  const onButtonClicked = async (id, buttonIndex) => {
    const ask = askOf(id);
    if (!ask) return;
    await clearNotification(id);
    if (buttonIndex !== 0) await skipToday();
    else if (id === ask.urgentId) await openPage(ask.page);
    else await snooze();
  };

  /** Body click: go and do it, or postpone an urgent notification briefly. */
  const onClicked = async (id) => {
    const ask = askOf(id);
    if (!ask) return;
    await clearNotification(id);
    if (id === ask.urgentId) await snooze(URGENT_SNOOZE_MIN);
    else await openPage(ask.page);
  };

  /** The user has signed in on the site: asking for it is no longer needed. */
  const onSignedIn = () => clearAll([ASK.signIn.id, ASK.signIn.urgentId]);

  // ---- the periodic check ----------------------------------------------------------------

  /** @returns {Promise<{status:'date', time:number} | {status:'noslot'|'loggedout'|'unknown'}>} */
  const fetchDeadline = async (now) => {
    const html = await BHML.fetchHtml(BHML.URLS.cart);
    return html === null ? { status: 'unknown' } : BHML.parseCartDeadline(html, now);
  };

  const SETTINGS_AND_STATE = [
    K.reminderEnabled,
    K.reminderDays,
    K.notifyAfter,
    K.snoozeMin,
    K.fallbackDeadline,
    K.skipDate,
    K.snoozeUntil,
    K.ignoredCount,
    K.ignoredDate,
    K.orderedDate,
  ];

  const runCheck = async (now) => {
    const state = await BHML.get(SETTINGS_AND_STATE);
    const setting = (key) => state[key] || BHML.DEFAULTS[key];
    const today = BHML.ymd(now);

    // Nothing below may show a notification, so nothing needs to be requested either.
    if (state[K.reminderEnabled] === false) return CHECK.disabled;
    if (!BHML.reminderDays(state[K.reminderDays]).includes(now.getDay())) return CHECK.dayOff;
    if (state[K.skipDate] === today) return CHECK.skipped;
    if ((state[K.snoozeUntil] || 0) > now.getTime()) return CHECK.snoozed;
    if (BHML.minutesOfDay(now) < BHML.hmToMinutes(setting(K.notifyAfter))) return CHECK.tooEarly;

    const fallbackDeadlineMs = BHML.atTimeMs(setting(K.fallbackDeadline), now);
    const ignoredToday = state[K.ignoredDate] === today ? state[K.ignoredCount] || 0 : 0;

    /**
     * Shows the notification, and insists once the deadline is near and an
     * earlier one today has gone unanswered (not in Firefox, which cannot).
     * @returns {Promise<boolean>} whether the urgent form was shown
     */
    const notify = async (ask, deadlineMs) => {
      const isNear = now.getTime() >= deadlineMs - URGENT_WINDOW_MS;
      const urgent = isNear && ignoredToday >= 1 && !BHML.isFirefox();
      await show(ask, deadlineMs, urgent, setting(K.snoozeMin));
      if (!urgent) await BHML.set({ [K.ignoredCount]: ignoredToday + 1, [K.ignoredDate]: today });
      return urgent;
    };

    /** Signed out, so the site tells neither the deadline nor the orders: ask for a sign-in. */
    const askToSignIn = async () => {
      if (state[K.orderedDate] === today) {
        await clearReminders();
        return CHECK.ordered; // seen before the session ended
      }
      if (now.getTime() > fallbackDeadlineMs) {
        await clearReminders();
        return CHECK.deadlinePassed;
      }
      await notify(ASK.signIn, fallbackDeadlineMs);
      return CHECK.loggedOut;
    };

    const deadline = await fetchDeadline(now);
    if (deadline.status === 'loggedout') return askToSignIn();
    if (deadline.status === 'noslot') {
      await clearReminders();
      return CHECK.noSlot; // nothing orderable today
    }
    const deadlineMs = deadline.status === 'date' ? deadline.time : fallbackDeadlineMs;
    if (now.getTime() > deadlineMs) {
      await clearReminders();
      return CHECK.deadlinePassed;
    }

    // Re-derived live on every run: no sticky "done" flag that could get stuck.
    const order = await BHML.fetchOrderStatus(now);
    if (order.status === 'loggedout') return askToSignIn();
    if (order.status === 'unknown') return CHECK.unknown; // can't tell: try again next tick
    if (order.status === 'ordered') {
      await clearReminders();
      if (state[K.orderedDate] !== today) await BHML.set({ [K.orderedDate]: today });
      return CHECK.ordered;
    }
    if (state[K.orderedDate] === today) await BHML.remove(K.orderedDate); // cancelled again

    return (await notify(ASK.order, deadlineMs)) ? CHECK.remindedPersistent : CHECK.reminded;
  };

  let running = null;

  /**
   * Runs one check; concurrent callers share the same run.
   * @param {Date} [now]
   * @returns {Promise<string>} one of BHML.CHECK
   */
  const check = (now = new Date()) => {
    running ??= runCheck(now).finally(() => {
      running = null;
    });
    return running;
  };

  return { NOTIFICATION, check, sendTest, onButtonClicked, onClicked, onSignedIn };
})();
