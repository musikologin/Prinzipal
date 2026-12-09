#!/usr/bin/env bash
# Prinzipal direkt veröffentlichen – ersetzt seit dem 09.12.2026 den automatischen Lauf bei GitHub
# (spart Actions-Minuten; GitHub bewahrt nur noch den Code auf).
#
#   bash veroeffentlichen.sh                 Seite bauen, prüfen, auf https://prinzipal.web.app veröffentlichen
#   bash veroeffentlichen.sh --probe         alles bis auf das Veröffentlichen (Probelauf)
#   … --serverteil          zusätzlich die Schnittstelle für Claude (functions:prinzipal) veröffentlichen
#   … --ohne-git-pruefung   Notfall: nicht prüfen, ob der Stand main bei GitHub entspricht
#
# Reihenfolge: einchecken → pushen → dieses Skript.
# Es macht dasselbe wie vorher die Aktion „Auf Firebase veröffentlichen“: build.py, die aktuelle App-Datei für den
# Download-Link aus dem Speicher holen, Seite veröffentlichen. Zusätzlich lädt es die Seite vorher einmal im Browser.
#
# Schlüssel: In diesem Repository liegt keiner (und es kommt keiner hinein). Das Skript nimmt den Dienstschlüssel aus dem
# privaten Repository musikologin/Journal, das neben diesem liegen muss (../journal/.secrets/firebase-sa.json),
# oder den Pfad aus GOOGLE_APPLICATION_CREDENTIALS.
set -euo pipefail
cd "$(dirname "$0")"

PROJEKT=journal-70fbc
BUCKET=journal-70fbc.firebasestorage.app
FIREBASE_TOOLS=15.37.0          # dieselbe Version wie in journal/klaudde
JOURNAL="${JOURNAL_REPO:-../journal}"

PROBE=0; OHNE_GIT=0; SERVERTEIL=0
for a in "$@"; do
  case "$a" in
    --probe) PROBE=1 ;;
    --serverteil) SERVERTEIL=1 ;;
    --ohne-git-pruefung) OHNE_GIT=1 ;;
    *) echo "Unbekannte Angabe: $a"; exit 2 ;;
  esac
done

# ---- Schlüssel
if [ -z "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then
  for k in .secrets/firebase-sa.json "$JOURNAL/.secrets/firebase-sa.json"; do
    if [ -s "$k" ]; then GOOGLE_APPLICATION_CREDENTIALS="$(cd "$(dirname "$k")" && pwd)/$(basename "$k")"; break; fi
  done
fi
if [ ! -s "${GOOGLE_APPLICATION_CREDENTIALS:-/nichts}" ]; then
  echo "FEHLER: Kein Dienstschlüssel gefunden. Das Repository musikologin/Journal neben dieses legen (../journal)"
  echo "oder GOOGLE_APPLICATION_CREDENTIALS auf die Schlüsseldatei setzen."
  exit 1
fi
export GOOGLE_APPLICATION_CREDENTIALS

# ---- Stand: nur veröffentlichen, was eingecheckt und main bei GitHub ist
# (sonst könnte eine Sitzung mit älterem Stand die Arbeit einer anderen überschreiben)
if [ "$OHNE_GIT" = 1 ]; then
  echo "ACHTUNG: ohne Prüfung gegen GitHub."
else
  offen="$(git status --porcelain)"
  if [ -n "$offen" ]; then echo "FEHLER: Hier liegen Änderungen, die noch nicht eingecheckt sind:"; echo "$offen"; echo "Erst einchecken und pushen, dann veröffentlichen."; exit 1; fi
  git fetch -q origin main || { echo "FEHLER: GitHub ist nicht erreichbar, der Stand lässt sich nicht vergleichen (Notfall: --ohne-git-pruefung)."; exit 1; }
  hier="$(git rev-parse HEAD)"; da="$(git rev-parse FETCH_HEAD)"
  if [ "$hier" != "$da" ]; then echo "FEHLER: Dein Stand (${hier:0:7}) ist nicht der Stand von main bei GitHub (${da:0:7}). Erst holen bzw. pushen, dann veröffentlichen."; exit 1; fi
  echo "Stand ${hier:0:7} = main bei GitHub, alles eingecheckt."
fi

echo "== Seite bauen"
python3 build.py

echo "== Seite einmal im Browser laden"
set +e; node tools/ladeprobe.cjs public; probe=$?; set -e
if [ "$probe" = 1 ]; then echo "FEHLER: Die Seite startet nicht fehlerfrei – nichts veröffentlicht."; exit 1; fi
if [ "$probe" != 0 ]; then echo "Hinweis: Die Seite konnte hier nicht im Browser geprüft werden. Bitte von Hand prüfen (Regel in CLAUDE.md)."; fi

echo "== Aktuelle App-Datei für den Download-Link holen"
# Zugriffstoken aus dem Dienstschlüssel (nur Lesen im Speicher); ohne zusätzliche Pakete: node unterschreibt, curl holt
JWT="$(node -e '
  const fs=require("fs"),c=require("crypto");const k=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
  const n=Math.floor(Date.now()/1000),b=(o)=>Buffer.from(JSON.stringify(o)).toString("base64url");
  const u=b({alg:"RS256",typ:"JWT"})+"."+b({iss:k.client_email,scope:"https://www.googleapis.com/auth/devstorage.read_only",aud:"https://oauth2.googleapis.com/token",iat:n,exp:n+600});
  process.stdout.write(u+"."+c.sign("RSA-SHA256",Buffer.from(u),k.private_key).toString("base64url"));
' "$GOOGLE_APPLICATION_CREDENTIALS")"
TOKEN="$(curl -sSf --max-time 60 -d grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer --data-urlencode "assertion=$JWT" https://oauth2.googleapis.com/token \
  | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).access_token')"
curl -sSf --max-time 300 -H @- -o public/Prinzipal.apk \
  "https://storage.googleapis.com/storage/v1/b/$BUCKET/o/sys%2Fandroid%2FPrinzipal-aktuell.apk?alt=media" <<<"Authorization: Bearer $TOKEN" \
  || { echo "FEHLER: Die App-Datei ließ sich nicht holen – nichts veröffentlicht (sonst wäre der Download-Link weg)."; exit 1; }
unset TOKEN JWT
GROESSE="$(wc -c < public/Prinzipal.apk)"
if [ "$GROESSE" -lt 1000000 ] || [ "$(head -c 2 public/Prinzipal.apk)" != "PK" ]; then
  echo "FEHLER: Die geholte App-Datei sieht nicht richtig aus ($GROESSE Bytes) – nichts veröffentlicht."; exit 1
fi
echo "App-Datei: $GROESSE Bytes"

# ---- Firebase-Werkzeug: das aus journal/klaudde, sonst dieselbe Version frisch holen
if [ -x "$JOURNAL/klaudde/node_modules/.bin/firebase" ]; then FB=("$JOURNAL/klaudde/node_modules/.bin/firebase")
else FB=(npx -y "firebase-tools@$FIREBASE_TOOLS"); fi

ZIEL="hosting"
if [ "$SERVERTEIL" = 1 ]; then
  ZIEL="hosting,functions:prinzipal"
  ( cd functions && npm ci --no-audit --no-fund > /dev/null 2>&1 ) || { echo "FEHLER: Die Pakete für den Serverteil ließen sich nicht einrichten."; exit 1; }
fi
ZUSATZ=(); [ "$PROBE" = 1 ] && ZUSATZ=(--dry-run)

echo "== $([ "$PROBE" = 1 ] && echo Probelauf || echo Veröffentlichen) ($ZIEL)"
LOG="$(mktemp)"
"${FB[@]}" deploy --only "$ZIEL" --project "$PROJEKT" --non-interactive "${ZUSATZ[@]}" > "$LOG" 2>&1 \
  || { tail -n 30 "$LOG"; rm -f "$LOG"; echo "FEHLER: Das hat nicht geklappt."; exit 1; }
grep -E 'functions\[|release complete|Deploy complete|Dry run complete' "$LOG" | tail -n 12 || true
rm -f "$LOG"

if [ "$PROBE" = 1 ]; then echo "Probelauf in Ordnung. Veröffentlicht wurde nichts."; exit 0; fi

hier="$(sha256sum public/index.html | cut -d' ' -f1)"
live="$(curl -sSf --max-time 60 https://prinzipal.web.app/ | sha256sum | cut -d' ' -f1)"
apk="$(curl -sSfI --max-time 60 https://prinzipal.web.app/Prinzipal.apk | tr -d '\r' | awk 'tolower($1)=="content-length:"{print $2}' | tail -n 1)"
if [ "$hier" = "$live" ] && [ "$apk" = "$GROESSE" ]; then echo "Fertig: Prinzipal ist veröffentlicht (Seite entspricht dem Bau, Download-Link stimmt)."
else echo "ACHTUNG: Hochgeladen, aber im Netz steht nicht genau dieser Stand (Seite gleich: $([ "$hier" = "$live" ] && echo ja || echo nein), App-Datei $apk statt $GROESSE Bytes). Bitte nachsehen."; exit 1; fi
