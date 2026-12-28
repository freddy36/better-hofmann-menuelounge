# Datenschutzerklärung / Privacy Policy

**better Hofmann MenueLounge** (Browser-Erweiterung) · Stand / last updated: 2026-12-28

_[English version below](#privacy-policy-english)_

## Kurzfassung

Die Erweiterung arbeitet ausschließlich in deinem Browser. Sie spricht nur mit
`menuelounge.com`, und zwar mit deiner eigenen Anmeldung. Es gibt keinen Server des
Entwicklers, keine Analyse- oder Werbedienste und keinen nachgeladenen Code. Der Entwickler
erhält keinerlei Daten von dir.

Die Erweiterung ist ein inoffizielles Hilfsmittel und steht in keiner Verbindung zu den
Betreibern von MenueLounge / Hofmann Menü-Manufaktur GmbH. Für die Website selbst gilt
deren Datenschutzerklärung.

## Welche Daten verarbeitet die Erweiterung?

| Daten                                                                                                                                                                                           | Zweck                                                                                                           | Wo                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Zugangsdaten** für menuelounge.com (E-Mail und Kennwort), _nur wenn du im Dialog „Speichern“ wählst_                                                                                          | automatische Anmeldung auf menuelounge.com                                                                      | verschlüsselt (AES-GCM) im Speicher der Erweiterung auf deinem Gerät; der Schlüssel liegt nicht exportierbar im selben Browserprofil |
| **Eigene Bewertungen** (Produktnummer, Produktname, gut/neutral/nicht nochmal) und eine Zuordnung Produktname → Produktnummer                                                                   | Anzeige deiner Bewertungen                                                                                      | Speicher der Erweiterung auf deinem Gerät                                                                                            |
| **Einstellungen und Zustand der Erinnerung** (Wochentage, Uhrzeiten, Snooze, „heute übersprungen“, Zähler, Tag der zuletzt gesehenen Bestellung) sowie die zuletzt genutzte Sprache der Website | Bestell-Erinnerung                                                                                              | Speicher der Erweiterung auf deinem Gerät                                                                                            |
| **Inhalte von menuelounge.com**: deine Bestellhistorie des laufenden Monats, die Warenkorb-Seite, Bestelldetails                                                                                | feststellen, ob für heute bestellt ist und wann Bestellschluss ist; Produktnummern für die Bewertungen zuordnen | werden im Browser gelesen und ausgewertet, aber nicht gespeichert (außer der oben genannten Zuordnung)                               |

Die Erweiterung erfasst keine Browser-Chronik und liest keine anderen Websites.

## Wohin werden Daten übertragen?

Nur an `https://menuelounge.com`, also an die Website, die du ohnehin benutzt:

- Abrufe deiner Bestellhistorie und des Warenkorbs (wie beim normalen Aufruf der Seiten),
- beim Klick auf „Bestellen“: das Produkt in den Warenkorb legen, die heutige Ausgabezeit
  auswählen und den Warenkorb absenden; wenn du „Nur dieses bestellen“ wählst, vorher die
  anderen Produkte aus dem Warenkorb entfernen,
- bei aktivierter automatischer Anmeldung: Absenden des Anmeldeformulars der Website.

An den Entwickler oder an Dritte wird nichts übertragen. Es findet kein Verkauf, keine
Weitergabe und keine Nutzung für Werbung, Profilbildung oder Kreditwürdigkeitsprüfung statt.

Die Verwendung der Daten entspricht der
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
einschließlich der Anforderungen zur eingeschränkten Nutzung („Limited Use“).

## Speicherdauer und Löschung

- **Zugangsdaten:** jederzeit im Popup der Erweiterung über „Zugangsdaten löschen / neu
  fragen“. Sie werden außerdem automatisch gelöscht, wenn die Website die automatische
  Anmeldung ablehnt.
- **Bewertungen:** durch erneutes Anklicken der gewählten Bewertung.
- **Alles:** durch Entfernen der Erweiterung; der Browser löscht dabei ihren gesamten Speicher.

## Berechtigungen

- `storage`: Einstellungen, Bewertungen und (verschlüsselt) Zugangsdaten lokal speichern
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

The extension works entirely inside your browser. It communicates with `menuelounge.com`
only, using your own session. There is no developer server, no analytics or advertising
service and no remotely loaded code. The developer receives no data from you.

The extension is an unofficial tool and is not affiliated with the operators of MenueLounge /
Hofmann Menü-Manufaktur GmbH. The website itself is covered by its own privacy policy.

### What data does the extension handle?

| Data                                                                                                                                                   | Purpose                                                                                                       | Where                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Login credentials** for menuelounge.com (e-mail and password), _only if you choose "Save and sign in automatically" in the dialog_                   | signing you in to menuelounge.com automatically                                                               | encrypted (AES-GCM) in the extension's storage on your device; the key is kept non-extractable in the same browser profile |
| **Your ratings** (product number, product name, good/neutral/not again) and a product name → product number lookup                                     | showing your ratings                                                                                          | the extension's storage on your device                                                                                     |
| **Reminder settings and state** (weekdays, times, snooze, "skipped today", counter, day of the last order seen) and the language last used on the site | order reminder                                                                                                | the extension's storage on your device                                                                                     |
| **Content of menuelounge.com**: your order history of the current month, the cart page, order details                                                  | finding out whether you have ordered for today and when ordering closes; matching product numbers for ratings | read and evaluated in the browser, not stored (except the lookup above)                                                    |

The extension does not collect your browsing history and does not read any other website.

### Where is data sent?

Only to `https://menuelounge.com`, the site you are using anyway:

- requests for your order history and cart (as when you open those pages),
- when you click "Order now": adding the product to the cart, selecting today's pickup time
  and submitting the cart; if you choose "Order only this", removing the other products from
  the cart before that,
- with automatic sign-in enabled: submitting the site's login form.

Nothing is sent to the developer or to third parties. Data is not sold, not shared and not
used for advertising, profiling or creditworthiness purposes.

The use of data complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements.

### Retention and deletion

- **Credentials:** at any time in the extension's popup ("Delete login data / ask
  again"). They are also deleted automatically when the site rejects an automatic sign-in.
- **Ratings:** by clicking the selected rating again.
- **Everything:** by removing the extension; the browser then deletes all of its storage.

### Permissions

- `storage`: keep settings, ratings and (encrypted) credentials locally
- `alarms`: periodic background check
- `notifications`: show reminders
- access to `https://menuelounge.com/*`: add features to the site and request the pages
  listed above

### Contact

Please open an issue in the project's GitHub repository:
`https://github.com/freddy36/better-hofmann-menuelounge/issues`
