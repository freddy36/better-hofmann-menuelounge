# Datenschutzerklärung / Privacy Policy

**better Hofmann MenueLounge** (Browser-Erweiterung) · Stand / last updated: 2027-01-01

_[English version below](#privacy-policy-english)_

## Kurzfassung

Die Erweiterung arbeitet in deinem Browser. Sie spricht nur mit `menuelounge.com`, und zwar
mit deiner eigenen Anmeldung. Es gibt keinen Server des Entwicklers, keine Analyse- oder
Werbedienste und keinen nachgeladenen Code. Der Entwickler erhält keinerlei Daten von dir.

Damit deine Bewertungen und Erinnerungseinstellungen in all deinen Browsern dieselben sind, gleicht
dein Browser sie über dein eigenes Browser-Konto ab, sofern du dort angemeldet bist. Im Popup der
Erweiterung kannst du das ausschalten. Zugangsdaten werden nie abgeglichen.

Die Erweiterung ist ein inoffizielles Hilfsmittel und steht in keiner Verbindung zu den
Betreibern von MenueLounge / Hofmann Menü-Manufaktur GmbH. Für die Website selbst gilt
deren Datenschutzerklärung.

## Welche Daten verarbeitet die Erweiterung?

| Daten                                                                                                                                                                                                 | Zweck                                                                                                           | Wo                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Zugangsdaten** für menuelounge.com (E-Mail und Kennwort), _nur wenn du im Dialog „Speichern“ wählst_                                                                                                | automatische Anmeldung auf menuelounge.com                                                                      | verschlüsselt (AES-GCM) im Speicher der Erweiterung auf deinem Gerät; der Schlüssel liegt nicht exportierbar im selben Browserprofil |
| **Eigene Bewertungen** (Produktnummer, gut/neutral/nicht nochmal, Zeitpunkt der letzten Änderung)                                                                                                     | Anzeige deiner Bewertungen                                                                                      | Speicher der Erweiterung auf deinem Gerät; mit Abgleich auch dein Browser-Konto                                                      |
| **Einstellungen der Erinnerung** (ein/aus, Wochentage, Uhrzeiten, Snooze, Zeitpunkt der letzten Änderung)                                                                                             | Bestell-Erinnerung                                                                                              | Speicher der Erweiterung auf deinem Gerät; mit Abgleich auch dein Browser-Konto                                                      |
| **Zustand der Erinnerung** („heute übersprungen“, Zähler, Tag der zuletzt gesehenen Bestellung), die zuletzt genutzte Sprache der Website und eine Zuordnung Produktname → Produktnummer (je Sprache) | Bestell-Erinnerung und Anzeige der Bewertungen                                                                  | Speicher der Erweiterung auf deinem Gerät                                                                                            |
| **Inhalte von menuelounge.com**: deine Bestellhistorie des laufenden Monats, die Warenkorb-Seite, Bestelldetails                                                                                      | feststellen, ob für heute bestellt ist und wann Bestellschluss ist; Produktnummern für die Bewertungen zuordnen | werden im Browser gelesen und ausgewertet, aber nicht gespeichert (außer der oben genannten Zuordnung)                               |

Die Erweiterung erfasst keine Browser-Chronik und liest keine anderen Websites.

## Wohin werden Daten übertragen?

**An `https://menuelounge.com`**, also an die Website, die du ohnehin benutzt:

- Abrufe deiner Bestellhistorie und des Warenkorbs (wie beim normalen Aufruf der Seiten),
- beim Klick auf „Bestellen“: das Produkt in den Warenkorb legen, die heutige Ausgabezeit
  auswählen und den Warenkorb absenden; wenn du „Nur dieses bestellen“ wählst, vorher die
  anderen Produkte aus dem Warenkorb entfernen,
- bei aktivierter automatischer Anmeldung: Absenden des Anmeldeformulars der Website.

**An dein Browser-Konto** (bei Chrome ein Google-, bei Edge ein Microsoft-, bei Firefox ein
Mozilla-Konto), aber nur, wenn du im Browser angemeldet bist, der Abgleich von Erweiterungen dort
eingeschaltet ist und du ihn im Popup der Erweiterung nicht ausgeschaltet hast: deine Bewertungen
und die Einstellungen der Erinnerung. Das übernimmt die Synchronisierung deines Browsers; dafür gelten die
Datenschutzbestimmungen seines Anbieters. [Ein Beispiel](docs/sync-example.json) zeigt alles,
was dabei übertragen wird. Zugangsdaten gehören nicht dazu.

An den Entwickler und an andere Dritte wird nichts übertragen. Es findet kein Verkauf, keine
Weitergabe und keine Nutzung für Werbung, Profilbildung oder Kreditwürdigkeitsprüfung statt.

Exportierst du deine Daten, entsteht eine Datei auf deinem Gerät. Was mit ihr geschieht,
entscheidest allein du.

Die Verwendung der Daten entspricht der
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
einschließlich der Anforderungen zur eingeschränkten Nutzung („Limited Use“).

## Speicherdauer und Löschung

- **Zugangsdaten:** jederzeit im Popup der Erweiterung über „Zugangsdaten löschen / neu
  fragen“. Sie werden außerdem automatisch gelöscht, wenn die Website die automatische
  Anmeldung ablehnt.
- **Bewertungen:** durch erneutes Anklicken der gewählten Bewertung. Gespeichert bleiben nur die
  Produktnummer und der Zeitpunkt, damit die Bewertung auch in deinen anderen Browsern
  verschwindet.
- **Abgleich:** jederzeit im Popup ausschaltbar; dieser Browser sendet und übernimmt dann nichts
  mehr. Was schon in deinem Browser-Konto liegt, löschst du dort (für Chrome unter
  `https://chrome.google.com/sync`).
- **Alles:** durch Entfernen der Erweiterung; der Browser löscht dabei ihren gesamten Speicher,
  Chrome auch die abgeglichenen Daten im Konto. Ist die Erweiterung noch in einem anderen deiner
  Browser installiert, behält dieser seine Daten und gleicht sie wieder ab.

## Berechtigungen

- `storage`: Einstellungen, Bewertungen und (verschlüsselt) Zugangsdaten speichern; Einstellungen
  und Bewertungen über den Browser abgleichen
- `alarms`: regelmäßige Prüfung im Hintergrund
- `notifications`: Erinnerungen anzeigen
- Zugriff auf `https://menuelounge.com/*`: Funktionen auf der Website einblenden und die
  oben genannten Seiten abrufen

## Kontakt

Fragen und Hinweise bitte als Issue im GitHub-Repository des Projekts:
`https://github.com/freddy36/better-hofmann-menuelounge/issues`

---

## Privacy Policy (English)

### Summary

The extension works inside your browser. It communicates with `menuelounge.com` only, using
your own session. There is no developer server, no analytics or advertising service and no
remotely loaded code. The developer receives no data from you.

To keep your ratings and reminder settings the same in all your browsers, your browser syncs them
through your own browser account, provided that you are signed in there. You can switch that off in
the extension's popup. Login credentials are never synced.

The extension is an unofficial tool and is not affiliated with the operators of MenueLounge /
Hofmann Menü-Manufaktur GmbH. The website itself is covered by its own privacy policy.

### What data does the extension handle?

| Data                                                                                                                                                                    | Purpose                                                                                                       | Where                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Login credentials** for menuelounge.com (e-mail and password), _only if you choose "Save and sign in automatically" in the dialog_                                    | signing you in to menuelounge.com automatically                                                               | encrypted (AES-GCM) in the extension's storage on your device; the key is kept non-extractable in the same browser profile |
| **Your ratings** (product number, good/neutral/not again, time of the last change)                                                                                      | showing your ratings                                                                                          | the extension's storage on your device; with sync also your browser account                                                |
| **Reminder settings** (on/off, weekdays, times, snooze, time of the last change)                                                                                        | order reminder                                                                                                | the extension's storage on your device; with sync also your browser account                                                |
| **Reminder state** ("skipped today", counter, day of the last order seen), the language last used on the site and a product name → product number lookup (per language) | order reminder and showing ratings                                                                            | the extension's storage on your device                                                                                     |
| **Content of menuelounge.com**: your order history of the current month, the cart page, order details                                                                   | finding out whether you have ordered for today and when ordering closes; matching product numbers for ratings | read and evaluated in the browser, not stored (except the lookup above)                                                    |

The extension does not collect your browsing history and does not read any other website.

### Where is data sent?

**To `https://menuelounge.com`**, the site you are using anyway:

- requests for your order history and cart (as when you open those pages),
- when you click "Order now": adding the product to the cart, selecting today's pickup time
  and submitting the cart; if you choose "Order only this", removing the other products from
  the cart before that,
- with automatic sign-in enabled: submitting the site's login form.

**To your browser account** (a Google account in Chrome, a Microsoft account in Edge, a Mozilla
account in Firefox), but only if you are signed in to the browser, sync for extensions is on there
and you have not switched it off in the extension's popup: your ratings and reminder settings. Your browser's own sync does
this, under the privacy policy of its provider. [An example](docs/sync-example.json) shows
everything that is transferred. Login credentials are not part of it.

Nothing is sent to the developer or to other third parties. Data is not sold, not shared and not
used for advertising, profiling or creditworthiness purposes.

If you export your data, a file is saved on your device. What happens to it is up to you.

The use of data complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements.

### Retention and deletion

- **Credentials:** at any time in the extension's popup ("Delete login data / ask
  again"). They are also deleted automatically when the site rejects an automatic sign-in.
- **Ratings:** by clicking the selected rating again. Only the product number and the time remain
  stored, so that the rating disappears from your other browsers, too.
- **Sync:** can be switched off in the popup at any time; this browser then neither sends nor takes
  over anything. What is in your browser account already can be deleted there (for Chrome at
  `https://chrome.google.com/sync`).
- **Everything:** by removing the extension; the browser then deletes all of its storage, and
  Chrome also the synced data in the account. If the extension is still installed in another of
  your browsers, that one keeps its data and syncs them again.

### Permissions

- `storage`: keep settings, ratings and (encrypted) credentials; sync settings and ratings through
  the browser
- `alarms`: periodic background check
- `notifications`: show reminders
- access to `https://menuelounge.com/*`: add features to the site and request the pages
  listed above

### Contact

Please open an issue in the project's GitHub repository:
`https://github.com/freddy36/better-hofmann-menuelounge/issues`
