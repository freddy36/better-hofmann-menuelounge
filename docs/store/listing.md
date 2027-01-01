# Chrome Web Store: texts to paste

Drafts for the developer dashboard. Adjust the wording to taste; keep the facts in step
with `PRIVACY.md` and the code.

## Store listing tab

### Name (from the manifest)

`better Hofmann MenueLounge`

### Short description (from the manifest, max. 132 characters)

- de: `Inoffiziell für menuelounge.com: Bestell-Erinnerung, Bestellen mit einem Klick, eigene Menü-Bewertungen, optionaler Auto-Login.`
- en: `Unofficial helper for menuelounge.com: order reminder, one-click ordering, personal menu ratings, optional auto-login.`

### Detailed description (German)

```
INOFFIZIELLE Erweiterung für menuelounge.com. Sie stammt nicht von den Betreibern von
MenueLounge bzw. der Hofmann Menü-Manufaktur GmbH und steht in keiner Verbindung zu ihnen.

Deutsch und Englisch: Die Erweiterung richtet sich nach der Sprache, die du auf der
Website nutzt.

Was sie kann:

• Bestell-Erinnerung
  Prüft im Hintergrund, ob für heute schon bestellt ist, und erinnert per
  System-Benachrichtigung – mit „Snooze“ und „Heute überspringen“, an den Wochentagen
  deiner Wahl. Kurz vor Bestellschluss bleibt die Erinnerung stehen, bis du dich
  entschieden hast. Bist du abgemeldet, bittet sie dich stattdessen, dich anzumelden.

• Bestellen mit einem Klick
  Neben jedem „Warenkorb“-Knopf erscheint „Bestellen“: legt das Produkt in den Warenkorb,
  wählt die heutige Ausgabezeit und sendet die Bestellung ab – ohne weitere Rückfrage, außer
  es liegt schon etwas im Warenkorb. Achtung: Das löst eine kostenpflichtige Bestellung aus.
  Für denselben Tag wird nie ein zweites Mal bestellt.

• Eigene Bewertungen
  Daumen hoch / neutral / „nicht nochmal“ an jedem Menü, in den Produktlisten und in der
  Bestellhistorie. Menüs mit „nicht nochmal“ werden in den Listen rot umrahmt. Die
  Bewertungen sind deine privaten Notizen.

• In all deinen Browsern dasselbe
  Bewertungen und Erinnerungseinstellungen werden über dein Browser-Konto mit deinen anderen
  Browsern abgeglichen (Chrome: Google-Konto, Edge: Microsoft-Konto), wenn der Abgleich für
  Erweiterungen dort eingeschaltet ist. Im Popup lässt sich das ausschalten. Zugangsdaten
  werden nie abgeglichen. Außerdem kannst du Bewertungen und Einstellungen als Datei sichern
  und wieder importieren.

• Kleine Helfer
  Schaltfläche „verfügbare Artikel“ in der Kopfzeile; die Bestellhistorie zeigt alle
  Bestellungen des Monats statt nur zehn.

• Angemeldet bleiben (optional)
  Auf Wunsch – und erst nach deiner ausdrücklichen Zustimmung – werden deine Zugangsdaten
  verschlüsselt auf deinem Gerät gespeichert und für die automatische Anmeldung auf
  menuelounge.com verwendet. Im Popup jederzeit löschbar. Ohne Zustimmung funktionieren
  alle anderen Funktionen weiterhin.

Datenschutz: Die Erweiterung spricht ausschließlich mit menuelounge.com. Es gibt keinen
Server des Entwicklers, keine Analyse- oder Werbedienste und keine Übertragung an den
Entwickler. Deine Daten bleiben in deinem Browser; nur Bewertungen und
Erinnerungseinstellungen gleicht dein Browser über dein eigenes Konto ab, solange du das nicht
ausschaltest.

Quelltext (MIT-Lizenz) und Fehlermeldungen: https://github.com/freddy36/better-hofmann-menuelounge
```

### Detailed description (English)

```
UNOFFICIAL extension for menuelounge.com. It is not made by, affiliated with or endorsed by
the operators of MenueLounge / Hofmann Menü-Manufaktur GmbH. Available in English and
German, following the language you use on the site.

What it does:

• Order reminder
  Checks in the background whether you have ordered for today and reminds you with a system
  notification, with "Snooze" and "Skip today", on the weekdays you choose. Shortly before
  ordering closes the reminder stays on screen until you decide. If you are signed out, it
  asks you to sign in instead.

• One-click ordering
  An "Order now" button next to every "Add to cart" button puts the product into the cart,
  selects today's pickup time and submits the order, without a further prompt unless there is
  something in the cart already. Note: this places a paid order. It never orders a second time
  for the same day.

• Personal ratings
  Thumbs up / neutral / "not again" on every menu, in the product lists and in the order
  history. Menus marked "not again" get a red frame. Ratings are your private notes.

• The same in all your browsers
  Ratings and reminder settings are synced with your other browsers through your browser
  account (Google in Chrome, Microsoft in Edge) if sync for extensions is on there. You can
  switch that off in the popup. Login data is never synced. You can also save ratings and
  settings to a file and import them again.

• Small helpers
  An "Available items" shortcut in the header; the order history shows all orders of the
  month instead of ten.

• Stay signed in (optional)
  Only after you explicitly agree, your login is stored encrypted on your device and used
  to sign you in to menuelounge.com automatically. You can delete it in the popup at any
  time. Everything else works without it.

Privacy: the extension talks to menuelounge.com only. There is no developer server, no
analytics or advertising service, and nothing is sent to the developer. Your data stays in
your browser; only ratings and reminder settings are synced by your browser through your own
account, unless you switch that off.

Source code (MIT licence) and bug reports: https://github.com/freddy36/better-hofmann-menuelounge
```

## Privacy practices tab

### Single purpose

```
Makes ordering lunch on menuelounge.com easier: it reminds the user to order for the day,
adds a one-click order button and personal menu ratings to the site's pages, and can keep
the user signed in to that site.
```

### Permission justifications

**alarms**

```
Runs the order reminder: a periodic alarm (every 10 minutes) wakes the service worker to
check whether the user has already ordered for today.
```

**notifications**

```
Shows the order reminder as a system notification with "Snooze" and "Skip today" buttons
(or, when the user is signed out of the site, a request to sign in so that the order status
can be checked), and a test notification the user can trigger from the popup.
```

**storage**

```
Stores the user's reminder settings, their personal menu ratings and, only after explicit
consent, their menuelounge.com login in encrypted form. Settings and ratings (product number,
rating, time) are also kept in chrome.storage.sync so that they are the same in all of the
user's browsers; this can be switched off in the popup. The login always stays on the device.
```

**Host permission: https://menuelounge.com/***

```
The extension only works on this one site. Content scripts add the rating controls, the
one-click order button and a navigation shortcut to its pages. The service worker requests
the user's order history and cart page from the same site (with the user's existing
session) to find out whether an order for today exists and when ordering closes.
```

### Remote code

`No, I am not using remote code.` All JavaScript is part of the package.

### Data usage

Tick:

- **Authentication information**: the user's menuelounge.com e-mail and password, only if
  they agree in the in-page dialog. Stored encrypted on the device, sent only to
  menuelounge.com's own login form.
- **Website content**: the user's order history and product names on menuelounge.com are
  read to detect today's order and to attach ratings. The product numbers of rated dishes are
  synced through the user's own browser account (`chrome.storage.sync`).

Leave everything else unticked. Certify all three statements (no sale or transfer to third
parties outside the approved use cases, no use unrelated to the single purpose, no use for
creditworthiness or lending).

### Privacy policy URL

`https://github.com/freddy36/better-hofmann-menuelounge/blob/main/PRIVACY.md`

## Test instructions (submission page)

```
The extension only acts on https://menuelounge.com, a canteen ordering site that requires a
customer account issued through the user's employer. We cannot provide a test account.

Without an account you can verify:
- the popup (toolbar icon): reminder settings, "Test notification" shows a notification,
  "Check now" reports what the check found (without an account: "Not signed in …"
  together with a notification asking to sign in, or that it is not a reminder day, too
  early or too late in the day to remind);
- on https://menuelounge.com/en_DE/login: the "remember me" box is ticked; submitting
  the form with any e-mail and password shows the extension's consent dialog BEFORE anything
  is stored ("Don't save" stores nothing).

With an account, product tiles additionally show the rating controls and the "Order now"
button, and the order history shows ratings per order.

Ratings and reminder settings are synced through chrome.storage.sync unless the switch "Sync
with my other browsers" in the popup is turned off.

The extension loads no remote code and sends no data anywhere except to menuelounge.com
itself and, as just described, to chrome.storage.sync.
Source: https://github.com/freddy36/better-hofmann-menuelounge
```
