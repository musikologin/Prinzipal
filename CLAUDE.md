# Prinzipal

Assistenz-App für Sebastian (Kirchenmusik Meiningen). Web-App auf Firebase Hosting
(https://prinzipal.web.app) plus Android-Hülle mit Widget. Sprache der App und aller
Texte für den Nutzer: Deutsch, Anrede „du“.

## Aufbau

- `src/app.html` – die ganze App in einer Datei (Markup, CSS, JavaScript). Hier wird fast alles geändert.
- `src/shim-head.html` – wird beim Bauen in den Kopf eingefügt und lädt die Zwischenschicht.
- `build.py` – baut `public/index.html` aus den beiden Dateien. `public/index.html` wird nicht eingecheckt.
- `public/pz-*.js` – Zwischenschicht: stellt `window.claude.use(...)` bereit und verbindet die App mit
  Firebase (Anmeldung, Firestore, Storage), Google Kalender und Drive, Todoist.
- `app-android/` – Capacitor-Hülle, lädt die Live-Seite. Eigener Java-Code in
  `android/app/src/main/java/de/musikologin/prinzipal/` (Anmeldung, Widget `PzWidget`, Stift).

In `src/app.html`: ein Klick-Verteiler mit `REG`-Einträgen `(b,id,ev)=>({aktion:()=>…})`, Ansichten in `VIEWS`,
Einstellungen in `SET` (`saveSet(key,patch)`), Daten über `save(col,id,data)` und `remove(col,id)`.
Zwei Optiken: „Seriös“ (hell) und „Konsole“ (dunkel, Klasse `k` am body). Jede Änderung in beiden prüfen,
am Handy (390 px) und am Tablet (ab 900 px).

## Daten

Firebase-Projekt `journal-70fbc` (gehört Melanie, enthält auch ihre eigenen Apps).
Sebastians Daten: Firestore `users/<uid>/pz_<sammlung>/<id>` als `{j: JSON-Text, t}`,
Dateien in Storage `users/<uid>/pz_a/<id>`. Die Zugriffsregeln liegen nicht in diesem Repository.

Wunschbox: Sebastians Wünsche liegen in der Sammlung `wuensche` (`{text, ts, status: offen|arbeit|erledigt, antwort, wo, gemeldet, dateien}`).
Anhänge eines Wunsches: `dateien: [{name, type, size, asset}]`, die Datei selbst liegt in Storage `users/<uid>/pz_a/<asset>`
(immer in der App, nie in Google Drive; höchstens 5 je Wunsch, je 20 MB). „Zurückziehen“ löscht die Dateien mit.
Die Wunschbox liest und bearbeitet Melanie mit ihrem Claude, nicht Sebastians Claude. Hier nichts daran ändern oder abhaken.
Knopf „Bescheid geben“ (Einstellungen, nur Android-App): startet Melanies geplanten Auftrag „Prinzipal: Wunschbox prüfen“.
Adresse und Schlüssel dafür stehen nur in Sebastians Einstellungen (`settings/wunsch`), nie im Code und nicht in der Sicherung.

Liedanzeige: LED-Tafel in der Stadtkirche mit eigenem WLAN ohne Internet; die App erreicht sie nicht. Der Knopf „Liedanzeige“ (an jedem
Gottesdienst, `tafel(e)`) liefert eine Zeile zum Kopieren: je Lied „Nummer Strophen“, getrennt mit „; “, davor die Farbe der Liednummern
(„violett: …“). An der Tafel trägt Sebastians eigenes Lesezeichen „Lieder“ die Zeile ein. Die Farbregeln (`tafelFarbe`) müssen zu diesem Lesezeichen passen.
Sebastian plant die Lieder weiter in Word (Ablaufplan in Google Drive), nicht im Liedplan der App: „Aus dem Ablaufplan holen“ (`tafelDoc`, `tafelPick`)
liest das gewählte Dokument (.docx oder Google-Dokument) und übernimmt jede Angabe „EG Nummer, Strophen“ in der Reihenfolge des Dokuments (`tafelAusText`).
Nichts ergänzen: keine fest hinterlegten liturgischen Stücke (Gloria Patri, Kyrie …), nur was im Dokument steht. Die Lieder werden dabei nicht gespeichert;
welches Dokument zu welchem Gottesdienst gehört, merkt sich nur das Gerät. Die Erkennung ist ohne ein echtes Dokument von Sebastian gebaut (Stand 07.12.2026).

## Konnektor für Claude

`functions/index.js` ist die MCP-Schnittstelle `prinzipalMcp` (Cloud Function, europe-west1), über die Sebastians Claude in jedem Chat
Prinzipal lesen und ergänzen kann. Zugang über eine geheime Adresse `…/prinzipalMcp/<Schlüssel>`; der Schlüssel liegt nur als
SHA-256 in Firestore `pz_mcp/<hash>` (`{uid, name}`), nie im Code. Gesperrt sind `settings`, `sys`, `handschrift`;
`fahrten`, `zeiten`, `auslagen`, `wuensche` und `listen` (Abhaklisten mit Kinderdaten, Auswertung über `abhakliste_lesen`;
Elternkontakte nur auf ausdrücklichen Wunsch) sind nur lesbar. Neue Bereiche der App hier in `BEREICHE` nachtragen.
Die Funktion wird nicht vom GitHub-Workflow veröffentlicht (dessen Konto darf nur Hosting); das macht Melanies Claude mit
`firebase deploy --only functions:prinzipal` bzw. `bash veroeffentlichen.sh --serverteil`.

## Veröffentlichen

Seit dem 09.12.2026 veröffentlicht ein Push die Seite **nicht mehr von selbst** (spart Actions-Minuten bei GitHub).
Reihenfolge: **einchecken → pushen → `bash veroeffentlichen.sh`.**
- `veroeffentlichen.sh` baut die Seite (`build.py`), lädt sie einmal im Browser (Handy und Tablet, `tools/ladeprobe.cjs`),
  holt die aktuelle APK für den Download-Link aus dem Speicher und veröffentlicht auf https://prinzipal.web.app.
  Es bricht ab, wenn etwas nicht eingecheckt ist oder der eigene Stand nicht `main` bei GitHub entspricht.
  `--probe` läuft ohne zu veröffentlichen, `--serverteil` veröffentlicht zusätzlich `functions:prinzipal`.
- Den Schlüssel dafür nimmt das Skript aus dem privaten Repository musikologin/Journal, das daneben liegen muss
  (`../journal/.secrets/firebase-sa.json`). In dieses Repository kommt kein Schlüssel.
- `.github/workflows/deploy.yml` gibt es als Reserve weiter, aber nur noch auf Knopfdruck.
- `.github/workflows/apk.yml` läuft weiter von selbst: baut bei Änderungen unter `app-android/` eine neue signierte APK und
  aktualisiert den Download https://prinzipal.web.app/Prinzipal.apk.

Die Aktionen bei GitHub melden sich bei Google ohne gespeicherten Schlüssel an (Workload Identity, nur für dieses Repository).
Ihr Konto darf nur Hosting veröffentlichen und die Prinzipal-APK ablegen. Keine Schlüssel einchecken.

## Regeln

- Vor dem Push: `python3 build.py` muss durchlaufen; die Seite einmal im Browser laden und auf Konsolenfehler prüfen
  (`bash veroeffentlichen.sh --probe --ohne-git-pruefung` macht beides, ohne etwas zu veröffentlichen).
- Daten von Kindern (Kinderchöre): nur mit Datenschutzhinweis, nach Projektende löschen, keine pauschale Fotoerlaubnis.
- Private Bereiche (Gremiennotizen, Fahrtenbuch, Orgelunterricht, Kasualien, Geburtstage, Leihnoten, Plakate)
  dürfen bei späteren Freigaben für Mitarbeitende nicht sichtbar werden.
- Fahrtenbuch: Kilometerstände bleiben nach dem Speichern unveränderlich, Korrekturen als neuer Eintrag.
- Abhaklisten (Sammlung `listen`, z. B. Projekt „Klänge im Advent“): enthalten Namen und Elternkontakte von Kindern. Nicht in die Sicherung aufnehmen;
  die Liste verschwindet am Löschtag von selbst, sobald die Excel-Tabelle gespeichert wurde. Bild/Ton gilt je Kind, nie pauschal.
- Personalnotizen (Kreiskantorat) gehen nur auf ausdrücklichen Klick an eine KI.
- Keine geschützten Texte oder Grafiken einbauen (Bibelübersetzungen, Losungen, Gesangbuch-Cover, Star-Trek-Material).
- Vertragsvorlage und Steuerangaben sind ungeprüfte Hilfen, keine Rechts- oder Steuerberatung.

## Offene Wünsche

Siehe `WUENSCHE.md`.
