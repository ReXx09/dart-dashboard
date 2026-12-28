# Audit des Löwen-Dart-Dashboards

Stand 28.12.2026 · Version 1.2.4 · Windows · Node.js 26.12.1

**Höchste Priorität hat die SQLite-Wiederherstellung.** Eine Sicherung kann bestätigte Würfe verlieren. Beim Einspielen kann zusätzlich die aktive Datenbank beschädigt werden.

## Hoch

### 1. Wiederherstellung überschreibt die offene SQLite-Datei

Der Server öffnet SQLite im WAL-Modus (`db.js:211–216`). Die Restore-Route kopiert die Sicherung direkt über die aktive Datei (`server.js:3470–3493`). Die Verbindung, ihr Cache und die WAL-Datei können noch zum vorherigen Stand gehören. Der Neustarthinweis kommt erst nach dem Überschreiben. Außerdem überspringt der Server fehlende Dateien und kann einen Teilstand als Erfolg melden.

**Abhilfe.** Vor dem ersten Schreibzugriff alle Manifestdateien prüfen, die Datenbank separat öffnen und mit `PRAGMA integrity_check` prüfen. Schreibzugriffe sperren, Warteschlangen leeren und eine Rückfallkopie anlegen. Die Wiederherstellung über die SQLite-Backup-API oder bei geschlossenen Verbindungen mit sauber behandeltem WAL durchführen. Bei Fehlern den vorherigen Gesamtstand wiederherstellen.

**Abnahmetest.** Zwei verschiedene Spielstände mit offenen WAL-Daten verwenden. Nach Restore und erneutem Start muss ausschließlich der gewählte Stand sichtbar sein. Fehlt eine Manifestdatei, muss der ursprüngliche Stand vollständig erhalten bleiben.

### 2. SQLite-Backup lässt bestätigte Änderungen aus

`server.js:618–622` kopiert nur die Hauptdatei. Bei aktivem WAL können bereits bestätigte Transaktionen noch ausschließlich im Journal liegen. Das betrifft auch weitergeleitete Kopien auf USB und in Nextcloud.

**Reproduziert** mit Python und SQLite in einem temporären Verzeichnis. Nach dem Anlegen einer Tabelle und einem Checkpoint wurde eine Zeile eingefügt und bestätigt. Bei offener Verbindung ergab die Zählung im Original **1**, in der separat geöffneten Kopie der Hauptdatei **0**. Der Versuch prüft das Kopierverfahren isoliert.

**Abhilfe und Test.** Über die SQLite-Backup-API einen konsistenten Snapshot erzeugen. Einen unmittelbar vor der Sicherung bestätigten Wurf in der unabhängig geöffneten Sicherung nachweisen.

### 3. Lokale Zugangsdaten können im Docker-Image landen

Der Installationsassistent speichert die Konfiguration in `.env` (README, Abschnitt Installation). Die Datei fehlt in `.dockerignore`. Bei einem lokalen Build mit vorhandener Datei übernimmt `COPY . .` sie nach `/app` (`Dockerfile:20`). Wer das Image erhält, kann damit auch konfigurierte Nextcloud-Zugangsdaten erhalten. Eine tatsächliche Weitergabe wurde nicht festgestellt.

**Abhilfe und Test.** `.env` und `.env.*` vom Build ausschließen. Mit einer harmlosen Testdatei bauen und im Image prüfen, dass `/app/.env` fehlt.

## Mittel

### 4. Fire-TV-Port erlaubt Änderungen am Spiel

Der Proxy übernimmt HTTP-Methode und Anfrageinhalt für sämtliche API-Pfade (`server.js:5488–5539`). Beide Ports lauschen auf allen Schnittstellen. Wer nur den TV-Port erreicht, kann über den dort ebenfalls erreichbaren Reset ohne Admin-Prüfung eine aktive Begegnung abbrechen (`server.js:4136–4147`). Der Browser-Port erlaubt diesen Reset ebenfalls. Die Priorität setzt voraus, dass Zuschauer nur lesen sollen.

**Abhilfe und Test.** Am TV-Port die von den Panels benötigten Lesepfade explizit freigeben. Für den Browser-Port die Berechtigung zum Spielabbruch festlegen. Prüfen, dass ein TV-Reset abgewiesen wird, die Begegnung aktiv bleibt und die Anzeige weiterhin aktualisiert wird.

### 5. Wiederhergestellte Matrix und Admin-Einstellung bleiben im Speicher veraltet

Die Matrix wird beim Start geladen und beim regulären Speichern aktualisiert (`server.js:439, 696–697`). Auch der Admin-Schutz übernimmt seinen gespeicherten Wert beim Start (`server.js:5461–5462`). Beide Restore-Wege ersetzen nur Dateien (`server.js:3440–3493`). Die Oberfläche empfiehlt bei JSON-Daten ein Neuladen der Seite (`public/admin.html:514`). Der Prozess verwendet weiter die bisherigen Werte.

**Abhilfe und Test.** Nach erfolgreichem Restore die betroffenen Laufzeitwerte neu einlesen oder einen Serverneustart verlangen. Mit abweichender Matrix und aktiviertem PIN-Schutz prüfen, wann sich Trefferzuordnung und Zugriff tatsächlich ändern.

### 6. Zwei Sicherungen in derselben Sekunde teilen sich ein Verzeichnis

`server.js:605–607` entfernt Millisekunden und verwendet vorhandene Verzeichnisse erneut. Die zweite Sicherung kann Dateien und das Manifest der ersten überschreiben. Bei unterschiedlicher Bereichsauswahl können ältere Dateien im Verzeichnis zurückbleiben.

**Abhilfe und Test.** Verzeichnis exklusiv anlegen und bei Kollision eine neue ID vergeben. Das bestehende ID-Format der Restore-Routen berücksichtigen. Bei eingefrorener Uhr zwei verschiedene Sicherungen erstellen und beide unabhängig wiederherstellen.

## Niedrig

### 7. Nextcloud und USB erhalten die Nutzdaten zweimal

`server.js:628–640` kopiert das Verzeichnis zweimal auf USB oder lädt alle Dateien zweimal hoch. Zwischen den Durchläufen ändert sich nur das Manifest. Ein Fehler im zweiten Durchlauf kann trotz übertragener Daten zu einer Fehlermeldung führen.

**Abhilfe und Test.** Zielinformationen vorab bestimmen, Nutzdaten einmal übertragen und das endgültige Manifest zuletzt schreiben. Mit einem simulierten Ziel genau einen Transfer pro Nutzdatei zählen.

## Prüfrahmen

Im Git-Projekt `dart-dashboard` lief `node --test --test-reporter=dot test/*.test.js` erfolgreich mit 39 Tests aus 13 Dateien. Zusätzlich wurden Serverrouten, Datenhaltung, Admin-Oberfläche und Docker-Konfiguration gezielt gelesen. Außer dem isolierten WAL-Versuch beruhen die Befunde auf Codeprüfung. Die Tests decken die genannten Betriebsfälle nur teilweise ab.

Ausstehend sind ein vollständiger Restore auf einer Testinstallation, Docker-Build, externe Datenbanken, echte USB- und Nextcloud-Ziele sowie ein Hardwarelauf mit Arduino und Fire TV. Die benachbarten Sketch-Varianten und privaten Datenbestände waren außerhalb des geprüften Git-Projekts.
