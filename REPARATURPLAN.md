# Reparaturplan für das Löwen-Dart-Dashboard

Grundlage ist das [Audit der Version 1.2.4](AUDIT.md). Die Nummern verweisen auf die dort beschriebenen Befunde. Die Checkboxen bleiben bis zur jeweiligen erfolgreichen Prüfung offen.

## 1. Sofortmaßnahmen vor dem nächsten Einsatz

- [ ] **Befund 1 – riskanten Restore sperren.** In `server.js` die Wiederherstellung von Manifesten mit Datenbank vor dem ersten Dateizugriff auf Schreibziele abweisen. In `public/admin.html` den Grund anzeigen. Die Sperre gilt bis zur Abnahme von Schritt 3.
- [ ] **Befund 3 – vor dem nächsten Docker-Build** in `.dockerignore` die Muster `.env` und `.env.*` ergänzen. In einer isolierten Projektkopie mit einer künstlichen Kennung in beiden Dateitypen bauen. Prüfen, dass die Dateien im Image fehlen und Compose die Konfiguration beim Start weiterhin übergibt.
- [ ] **Vor der Umstellung** das Dashboard kontrolliert stoppen. Den vollständigen Datenordner einschließlich vorhandener SQLite-Begleitdateien separat sichern. Bei abweichendem `DB_SQLITE_FILE` auch diesen Speicherort berücksichtigen. Eine Arbeitskopie öffnen, Integrität und letzten bekannten Spielstand prüfen. Das bisherige Image und die geprüfte Kopie für den Rückweg aufbewahren.

Docker-Ausschluss und Restore-Sperre können unabhängig voneinander umgesetzt werden.

## 2. Zuverlässige Sicherungen herstellen

**Befunde 2 und 6 · db.js, server.js**

- [ ] In `db.js` eine SQLite-Sicherung über `this.sqlite.getDatabaseInstance().backup(...)` implementieren. Der installierte Treiber stellt diese Methode bereit. Kopierschritte und Abschluss abwarten, Fehler weitergeben und unvollständige Sicherungen aus der Backup-Liste fernhalten.
- [ ] In `createAdminBackup` die Verzeichnisse exklusiv anlegen. Bei Kollision eine neue rein numerisch ergänzte ID erzeugen. Bisherige IDs müssen für Liste, Download und Restore gültig bleiben.
- [ ] Für kombinierte Backups aus Live-Zustand und SQLite die laufenden Schreibvorgänge abschließen und während der lokalen Momentaufnahme weitere Änderungen zurückstellen. Eingehende Würfe in Reihenfolge verarbeiten. Die Schreibpause vor dem externen Transfer beenden.

**Abnahme.** Mit aktivem WAL direkt nach einer bestätigten Buchung sichern. Die Sicherung in einem leeren Verzeichnis öffnen, den letzten Wurf mit dem Live-Zustand vergleichen und `PRAGMA integrity_check` ausführen. Zwei gleichzeitige Sicherungen bei identischer Uhrzeit müssen unterschiedliche IDs und unabhängig lesbare Inhalte liefern. Einen Schreibfehler simulieren und prüfen, dass das Spiel anschließend weiterläuft.

## 3. Wiederherstellung mit Rückfallmöglichkeit umsetzen

**Befunde 1 und 5 · server.js, db.js, public/admin.html**

- [ ] Beide Restore-Wege über eine gemeinsame Vorprüfung führen. Alle ausgewählten Dateien auf Vollständigkeit, eindeutige erlaubte Ziele, JSON-Struktur und gegebenenfalls SQLite-Integrität und erwartete Tabellen prüfen. Alte Manifeste mit gültigen Dateien einbeziehen.
- [ ] Die geprüften Dateien separat bereitstellen. Während des Einspielens neue Spieländerungen und konkurrierende Restores sperren, Arduino-Eingaben pausieren und laufende Schreibvorgänge abschließen. Den aktuellen Stand mit Schritt 2 sichern.
- [ ] Für die Datenbank einen kontrollierten Offline-Restore beim Serverstart vor dem Öffnen des Spiels vorsehen. Den Fortschritt dauerhaft vermerken, damit ein Stromausfall zwischen Dateitausch und Abschluss erkannt wird. Bei Fehlern den vollständigen vorherigen Stand zurückspielen. Erst nach erfolgreicher Prüfung den Spielbetrieb freigeben.
- [ ] Für reine JSON-Restores Matrix, Admin-Schutz und betroffene Spielwerte neu laden. Falls ein Neustart erforderlich ist, auf beiden Wegen denselben Status anzeigen. Die Oberfläche muss zwischen vorgemerkt, erfolgreich und fehlgeschlagen unterscheiden.

**Abnahme.** Auf einer Testinstallation zwei unterscheidbare Zustände A und B anlegen. A sichern, B spielen, A einspielen und zweimal starten. Würfe, Matrix und PIN-Schutz müssen zu A passen. Mit fehlender Datei, defekter Datenbank, Abbruch nach dem ersten Dateitausch und parallelem Restore wiederholen. In jedem Fehlerfall muss B vollständig wiederherstellbar sein. Erst danach die vorläufige Sperre aus Schritt 1 durch den geprüften Ablauf ersetzen.

## 4. Fire-TV-Zugriff begrenzen

**Befund 4 · server.js, public/panels/**

- [ ] Alle vom TV-Dashboard und seinen eingebetteten Panels verwendeten API-Aufrufe einschließlich Live-Updates erfassen. Im Fire-TV-Proxy nur die benötigten Pfade mit den benötigten Lesemethoden freigeben. Alle übrigen Anfragen vor der Weiterleitung abweisen.
- [ ] **Annahme für die Planung.** Der TV-Port dient der Anzeige. Die Rechte für den Browser-Port gesondert mit dem Bedienablauf am Automaten abgleichen, bevor dort eine PIN-Pflicht für Reset oder Abbruch eingeführt wird.

**Abnahme.** Während einer Testbegegnung über den TV-Port Reset, Abbruch und Wurfeingabe versuchen. Alle müssen abgewiesen werden. Anschließend über den Browser einen Wurf erfassen und die Anzeige auf dem TV sowie den Wechsel aller Panels prüfen.

## 5. USB- und Nextcloud-Übertragung vereinfachen

**Befund 7 · server.js · baut auf Schritt 2 auf**

- [ ] Zielpfad vorab bestimmen, jede Nutzdatei einmal übertragen und das endgültige Manifest zuletzt veröffentlichen. Nach einem Übertragungsfehler die lokale Sicherung erhalten und den Zielstatus eindeutig anzeigen.
- [ ] Mit temporärem USB-Verzeichnis und simuliertem WebDAV-Server die Anzahl der Kopien beziehungsweise PUT-Anfragen zählen. Eine unterbrochene Übertragung wiederholen und den Inhalt mit der lokalen Sicherung vergleichen.

## 6. Cricket nach 25 vollständigen Runden entscheiden

**Beobachtung am HB8.** Nach der 25. Runde gewann der Spieler mit den meisten Punkten, obwohl niemand alle Felder geschlossen hatte. Das Verhalten bei Gleichstand ist noch offen.

- [ ] In `modes/cricket.js` die bisherige vorzeitige Siegprüfung beibehalten. Wenn nach dem letzten Spieler der 25. Runde noch kein regulärer Sieger feststeht, die Cricket-Punkte aller Spieler vergleichen. Bei eindeutiger Führung gewinnt der Punktbeste unabhängig von offenen Feldern.
- [ ] In `server.js` die Rundengrenze mit `isRoundBoundary` vor dem Hochzählen prüfen. Beide Arduino-Wege, manuelle Würfe sowie vorzeitigen Spielerwechsel mit Fehlwürfen berücksichtigen. Korrektur und Rücknahme am Rundenende mitprüfen.
- [ ] Den ermittelten Sieger für Leg, Highscore, Statistik und beide Anzeigen übernehmen. Den Abschluss genau einmal verbuchen und Runde 26 bei eindeutigem Ergebnis verhindern.
- [ ] **Offene Regelentscheidung.** Bei geteilter Führung nach Runde 25 das Verhalten am HB8 klären und als eigenen Test festhalten.

**Abnahme.** A führt mit 120 zu 100 Punkten, beide haben offene Felder. Nach A in Runde 25 muss B noch werfen dürfen. Bleibt B bei 100, gewinnt A. Überholt B mit dem letzten Dart auf 140, gewinnt B. Beide Fälle auch mit wechselndem Startspieler prüfen. Ein regulärer Sieg vor dem Limit muss weiterhin sofort zählen.

## Freigabe und Rückweg

- [ ] Die 39 bisherigen Tests und die neuen Regressionstests über `npm test` ausführen. Für jeden Befund das Ergebnis im Audit vermerken.
- [ ] Vor dem Einsatz eine vollständige Sicherung und Wiederherstellung mit Testdaten auf dem Raspberry Pi durchspielen. Danach Arduino-Treffer, Spielerwechsel, TV-Anzeige und die verwendeten Sicherungsziele prüfen.
- [ ] Bei abweichendem Spielstand den Dienst stoppen, den fehlgeschlagenen Stand separat aufbewahren und die geprüfte Kopie aus Schritt 1 mit der zugehörigen Anwendungsversion einspielen. Vor Wiederaufnahme den letzten bestätigten Wurf prüfen. Später erfasste Würfe müssen separat abgeglichen werden.
