# Turnierverwaltung

Webanwendung für Tischtennis-Doppelturniere und Schachturniere im Seniorenclub Lübars. Sie bietet Spielpläne, Ergebniserfassung, Tabellen und eine öffentliche Zuschaueransicht. Änderungen sind durch eine PIN für die Turnierleitung geschützt.

Die Anwendung verwendet HTML, CSS, Vanilla JavaScript und PHP. Sie benötigt weder einen Build-Schritt noch eine Datenbank oder zusätzliche Softwarepakete. Die Turnierdaten werden serverseitig als JSON gespeichert.

## Kurzanleitungen

- [Bedienungsanleitung für Turnierleiter](docs/turnierleitung.md)
- [Bedienungsanleitung für die Gesamtverwaltung](docs/gesamtverwaltung.md)

## Funktionen

| | Tischtennis | Schach |
| --- | --- | --- |
| Teilnehmer | 5 bis 32 feste Doppelpaare | 2 bis 32 Einzelspieler |
| Turniermodus | Jeder gegen jeden oder K.-o.-System | Jeder gegen jeden |
| Spielwertung | Zwei oder drei Gewinnsätze; Satzergebnis oder einzelne Sätze | Sieg: 1 Punkt, Remis: ½ Punkt, Niederlage: 0 Punkte |
| Spielplan | Runden, Freilose und automatische Fortschreibung der K.-o.-Sieger | Eine Partie pro Paarung oder Hin- und Rückspiel mit Farbenwechsel |
| Tabelle | Siege, Satzdifferenz und direkter Vergleich | Punkte, direkter Vergleich und Kreuztabelle mit Farben und Ergebnissen |

Gemeinsame Funktionen:

- Verwaltung mehrerer Turniere mit eigenen PINs für die jeweilige Turnierleitung
- Optionale Tisch- bzw. Brettanzahl mit Zuordnung zu Spielblöcken und Tischen/Brettern
- Öffentliche Zuschauer- und Beameransicht mit automatischer Aktualisierung
- Direkte Links zu einzelnen Turnieren
- Druck bzw. PDF-Export von Tabelle und Kreuztabelle, jeweils vollständig auf einer Seite
- Urkunden für die Plätze 1 bis 3; beim Doppel für beide Spieler
- JSON-Export und -Import einzelner Turniere
- Automatische Sicherungen mit Vorschau und Wiederherstellung, auch für gelöschte Turniere
- Versionsprüfung zum Schutz vor dem Überschreiben paralleler Änderungen

Für Schach gibt es außerdem eine Anwesenheitsauswahl und Tagesauslosungen mit gespeicherter Spieltagshistorie.

## Voraussetzungen

- **PHP ab 8.1**, lokal als Kommandozeilenprogramm `php` verfügbar. Der Code verwendet unter anderem `readonly`, `never` und `array_is_list`.
- **Ein moderner Browser** mit JavaScript, ES-Modulen und Cookies für die Anmeldung.
- **Schreibrechte im Datenverzeichnis** für den Benutzer, unter dem PHP ausgeführt wird. Standardmäßig ist dies `data/`; das Verzeichnis wird bei Bedarf angelegt.
- **Für Tests zusätzlich Node.js und npm.** Die Browsertests verwenden Playwright und Chromium; die übrigen Tests den integrierten Node-Test-Runner und `fetch`.
- **Für das Deployment per Skript zusätzlich PowerShell, SSH und SCP.** Auf dem Zielserver wird Apache mit PHP, `mod_rewrite` und aktivierter Verarbeitung der `.htaccess` benötigt.

## Lokal starten

Alle Befehle im Projektverzeichnis ausführen.

### 1. PIN der Gesamtverwaltung einrichten

```powershell
php server/pin-einrichten.php
```

Das Skript erzeugt eine zufällige achtstellige PIN und zeigt sie einmal im Terminal an. Die PIN für die spätere Anmeldung aufbewahren. Gespeichert wird ausschließlich ihr Passwort-Hash.

Alternativ lässt sich eine eigene PIN mit 6 bis 12 Ziffern über die Standardeingabe setzen:

```powershell
$neueLeitungsPin = Read-Host 'Neue PIN der Gesamtverwaltung'
$neueLeitungsPin | php server/pin-einrichten.php --stdin
Remove-Variable neueLeitungsPin
```

Eine vorhandene PIN wird bei einem erneuten Aufruf nicht überschrieben. Zum bewussten Zurücksetzen der PIN der Gesamtverwaltung:

```powershell
php server/pin-einrichten.php --zuruecksetzen
```

Die PINs der einzelnen Turnierleitungen bleiben dabei erhalten. `--zuruecksetzen` lässt sich mit `--stdin` kombinieren. Das Einrichtungsskript ist ausschließlich über die PHP-Kommandozeile ausführbar.

### 2. Webserver starten

```powershell
php -S localhost:8001 -t client server/router.php
```

Alternativ `npm start`. Anschließend <http://localhost:8001> öffnen. Der lokale Router liefert die Oberfläche aus `client/` und die API aus `server/` aus und sperrt den direkten Webzugriff auf `data/` und `server/`. Zum Beenden des Servers im Terminal `Strg+C` drücken.

### 3. Erstes Turnier anlegen

1. **Anmelden** wählen und die PIN der Gesamtverwaltung eingeben.
2. In der **Gesamtverwaltung** **Neues Turnier** öffnen, Sportart und Modus wählen und die Teilnehmer eintragen.
3. Bei Bedarf auf der Karte des Turniers über **PIN festlegen** eine eigene PIN für dieses Turnier vergeben.
4. Ergebnisse im Spielplan erfassen; bei Schach zunächst die Anwesenden auswählen und Paarungen auslosen.

## Anmeldung und Berechtigungen

Ohne Anmeldung startet die Anwendung in der Zuschaueransicht.

| Rolle | Anmeldung | Berechtigungen |
| --- | --- | --- |
| Zuschauer | Keine PIN | Turniere, Spielpläne, Tabellen und Ergebnisse ansehen; Beameransicht öffnen |
| Turnierleitung | PIN des ausgewählten Turniers | Dieses Turnier bearbeiten, Ergebnisse erfassen, Spieltage auslosen und beenden, drucken, Urkunden ausgeben, exportieren und dessen Sicherungen nutzen |
| Gesamtverwaltung | PIN aus `pin-einrichten.php` | Alle Turniere verwalten, anlegen, löschen und importieren sowie Turnier-PINs vergeben, ersetzen oder entfernen |

Ein Turnier ohne eigene PIN kann nur die Gesamtverwaltung bearbeiten. Eine Sitzung kann für mehrere Turniere angemeldet sein; für die übrigen Turniere bleibt sie in der Zuschaueransicht. Die Turnierleitung kann ihre eigene PIN ändern. Beim Löschen eines Turniers wird dessen PIN entfernt.

Die Berechtigungen werden bei jeder Aktion serverseitig geprüft. Beameransichten bleiben schreibgeschützt. Nach acht Stunden ohne Aktivität läuft die Anmeldung ab. Eine PIN-Änderung macht andere Sitzungen mit dieser PIN ungültig.

Die Funktionen stehen in der linken Seitenleiste. Am Desktop lässt sie sich zu einer Symbolleiste verkleinern; der Browser merkt sich diesen Zustand. Auf schmalen Bildschirmen öffnet die Menütaste die Navigation. In der Beameransicht wird die Seitenleiste ausgeblendet.

„Tabellen drucken / PDF“ öffnet ein Druckfenster mit der Tabelle und bei Schach zusätzlich der Kreuztabelle, jede auf einer eigenen A4-Seite. Jede Tabelle wird so skaliert, dass sie ohne Umbruch vollständig auf ihre Seite passt; Hoch- oder Querformat wird je Seite automatisch gewählt. Im Druckdialog des Browsers lässt sich als Ziel „Als PDF speichern“ wählen. Bei K.-o.-Turnieren wird wie bisher die Seite gedruckt.

## Turnierbetrieb

### Tischtennis

Die Anwendung verwaltet feste Doppelpaare. Bei **Jeder gegen jeden** spielt jedes Paar einmal gegen jedes andere Paar. Die Tabelle wertet Siege, Satzdifferenz und anschließend den direkten Vergleich; bei vollständigem Gleichstand werden Ränge geteilt. Im **K.-o.-System** werden Freilose berücksichtigt und Sieger automatisch in die nächste Runde übernommen.

Es können zwei oder drei Gewinnsätze eingestellt werden. Ergebnisse lassen sich als Satzergebnis, beispielsweise `2:1`, oder mit den Punkten jedes einzelnen Satzes erfassen. Die aktuelle Runde ist hervorgehoben, weitere Runden lassen sich einklappen.

### Schach: Wertung und Spielplan

Neue Schachturniere bieten standardmäßig Hin- und Rückspiel mit Farbenwechsel an. Alternativ ist eine Partie pro Paarung möglich. Bestehende Turniere behalten ihren bisherigen Modus. Der interne Spielplan verteilt Weiß und Schwarz mit höchstens einer Partie Unterschied pro Spieler; bei ungerader Spielerzahl enthält jeder Durchgang eine Pause pro Spieler. Pausen bringen keine Punkte.

| Spieler | Runden bei einer Partie pro Paarung | Partien bei einer Partie pro Paarung | Partien mit Hin- und Rückspiel |
| --- | --- | --- | --- |
| 10 | 9 | 45 | 90 |
| 11 | 11 | 55 | 110 |
| 12 | 11 | 66 | 132 |

Ergebnisse sind `1:0`, `½:½` oder `0:1`. Die Rangfolge richtet sich nach Punkten und danach nach dem direkten Vergleich innerhalb der punktgleichen Gruppe, wobei bereits die bisher gespielten Begegnungen zählen, und anschließend nach der geringeren Zahl gespielter Partien. Verbleibender Gleichstand ergibt geteilte Ränge. Die Kreuztabelle zeigt Ergebnisse, offene Partien und Farben aus Sicht jedes Spielers; Hin- und Rückspiel werden getrennt dargestellt.

### Schach: Anwesenheit und Tagesauslosung

1. Als Turnierleitung die anwesenden Spieler über die Namenschips markieren.
2. **Paarungen auslosen** wählen.
3. Ergebnisse direkt bei den ausgelosten Paarungen erfassen.
4. **Spieltag beenden** wählen. Der Tag erscheint anschließend unter **Bisherige Spieltage**.

Solange ein laufender Spieltag noch keine Ergebnisse enthält, entfernt **Auslosung zurücknehmen** ihn vollständig, etwa nach einer versehentlichen Auslosung.

Die Auslosung verwendet offene Turnierpartien und teilt nur Anwesende ein. Bei ungerader Anwesenheit entsteht eine Dreiergruppe: Die zuerst genannte Person spielt nacheinander je eine Partie gegen die beiden anderen. Diese zentrale Rolle wechselt nach Möglichkeit.

Bei Hin- und Rückspiel merkt sich die Auslosung, wer an früheren Spieltagen nur eine Partie hatte, also als Gegner in der Dreiergruppe oder in einem Paar mit nur noch einer offenen Partie. Diese Spieler bekommen nur dann wieder nur eine Partie, wenn sich die Anwesenden sonst nicht vollständig einteilen lassen. Wer bisher am häufigsten nur eine Partie hatte, wird zuerst berücksichtigt. Die händische Einteilung mit **Selbst einteilen** bleibt davon unberührt.

Alternativ kann die Turnierleitung mit **Selbst einteilen** die Paarungen per Drag & Drop (oder Antippen) festlegen. Die Brettreihenfolge bleibt erhalten; leere Bretter entfallen. Der Server akzeptiert nur Paarungen mit offenen Turnierpartien und höchstens eine Dreiergruppe. Nicht eingeteilte Anwesende pausieren.

Ist für die ausgewählten Anwesenden keine vollständige Einteilung mit offenen Turnierpartien möglich, teilt die automatische Auslosung möglichst viele Spieler ein. Die übrigen bleiben als anwesend gespeichert und werden im Spieltag und im Verlauf als pausierend angezeigt. Gibt es mehrere Möglichkeiten, pausiert zuerst, wer bisher seltener pausiert hat; für die Spielenden gelten danach die üblichen Regeln für Dreiergruppe und Einzeltage. Dabei kann auch bei gerader Anwesenheit eine Dreiergruppe entstehen. Nur wenn zwischen den Anwesenden gar keine Partie mehr offen ist, wird kein Spieltag angelegt.

Solange der laufende Spieltag keine erfassten Ergebnisse enthält, kann neu ausgelost werden. Nach dem ersten Ergebnis muss der Spieltag zuerst beendet werden. Offene Partien bleiben für spätere Spieltage verfügbar. Ergebnisse eines beendeten Spieltags können unter **Bisherige Spieltage** nachgetragen werden, bis die betreffende Partie an einem späteren Spieltag neu ausgelost wird.

Anwesenheit, Einteilung und Abschluss werden gespeichert, automatisch gesichert und bei Export und Import erhalten. Schach- und Beameransicht zeigen die tatsächlichen Tagespaarungen; die interne Rundeneinteilung bleibt ausgeblendet. Tischtennisturniere behalten ihre Rundenansicht.

### Turnierlinks und Beameransicht

**Link zu diesem Turnier** kopiert einen Link mit der Turnier-ID, zum Beispiel:

```text
http://localhost:8001/?turnier=4
http://localhost:8001/?turnier=4&beamer=1
```

Mit `?turnier=4` lädt und zeigt die Anwendung ausschließlich dieses Turnier. Turnierauswahl, Neuanlage, Import und turnierübergreifender Sicherungsverlauf sind ausgeblendet. Anmeldung, Ergebniserfassung, Tagesauslosung, Export und Beameransicht bleiben entsprechend den Berechtigungen verfügbar. Ohne den Parameter erscheint die normale Turnierauswahl.

Bei Schachturnieren zeigt die Beameransicht Tabelle und Kreuztabelle nebeneinander und verkleinert beide, bis sie in die Bildschirmbreite passen; auf schmalen Bildschirmen stehen sie untereinander. Sichtbare Zuschauer- und Beameransichten aktualisieren sich alle 15 Sekunden automatisch. Ein vorab ausgeloster Schachspieltag erscheint dort erst ab seinem Datum; die Turnierleitung sieht ihn sofort.

## Datenhaltung und Sicherungen

| Pfad | Inhalt |
| --- | --- |
| `data/turniere/<Nr>/turnier.json` | Aktueller Stand genau eines Turniers |
| `data/turniere/<Nr>/verlauf.json` | Liste der Änderungen an diesem Turnier |
| `data/turniere/<Nr>/sicherungen/` | Automatische Sicherung je Änderung mit dem neuen Turnierstand (der vorherige steht in der Sicherung davor) |
| `data/leitung.json` | Passwort-Hashes und Kennungen für Gesamtverwaltung und Turnierleitungen |
| `data/sitzungen/` | PHP-Anmeldesitzungen |
| `data/anmeldeversuche.json` | Daten zur Begrenzung fehlgeschlagener Anmeldeversuche |

Bei jeder Änderung an Turnierdaten wird zuerst eine Sicherung mit Datum und Beschreibung geschrieben. Erst danach ersetzt die Anwendung den aktuellen Stand atomar. Schlägt eine Sicherung fehl, bleiben die aktuellen Daten erhalten. Jedes Turnier hat seine eigene Dateisperre, Änderungen an verschiedenen Turnieren behindern sich also nicht. Nur Anlegen, Importieren und Wiederherstellen sperren kurz alle Turniere. Versionsprüfungen schützen zusätzlich vor veralteten Änderungen.

Unter **Sicherungen & Verlauf** können berechtigte Nutzer frühere Stände ansehen und wiederherstellen. Dabei entsteht eine neue Version; andere Turniere bleiben erhalten. Beim Löschen entfernt die Anwendung nur `turnier.json`; Verlauf und Sicherungen bleiben im Turnierordner, deshalb lassen sich auch gelöschte Turniere wiederherstellen, und ihre Nummer wird nicht erneut vergeben. Ein Turnier endgültig entfernen oder archivieren heißt, seinen Ordner zu löschen oder zu verschieben. Die Historie beginnt mit der ersten durch diese Funktion gesicherten Änderung. Sicherungen werden dauerhaft aufbewahrt.

**Exportieren** sichert ein einzelnes Turnier als JSON. **Importieren** legt daraus ein zusätzliches Turnier an und ist der Gesamtverwaltung vorbehalten. PINs und Anmeldesitzungen sind nicht Bestandteil eines Turnierexports oder der automatischen Turniersicherungen. Ein einzelnes Turnier samt Verlauf lässt sich auch kopieren, indem man seinen Ordner unter `data/turniere/` mitnimmt. Für einen vollständigen Umzug oder eine zusätzliche Gesamtsicherung das gesamte `data/`-Verzeichnis kopieren.

In gespeicherten Turnierdateien und automatischen Sicherungen wird `saetze` nur bei nichtleeren Satzlisten geschrieben. Beim Laden werden fehlende Satzlisten als `[]` ergänzt; ältere Dateien mit expliziten leeren Listen bleiben lesbar. Bestehende Turnierdateien werden beim nächsten Speichern kompakter.

Das Datenverzeichnis ist nicht versioniert. Apache sperrt den direkten Zugriff über die mitgelieferte `.htaccess`; lokal übernimmt dies `server/router.php`. Bei einem anderen Webserver muss eine entsprechende Zugriffssperre eingerichtet werden.

Die Umgebungsvariable `TURNIER_DATA_FILE` legt fest, in welchem Verzeichnis die Daten liegen (das Verzeichnis dieses Dateipfads; die Datei selbst existiert nur noch als alte Sammeldatei). PIN-Konfiguration, Sitzungen und der Ordner `turniere/` werden dort angelegt. Die API-Tests nutzen dies für ein isoliertes temporäres Datenverzeichnis.

Die frühere Sammeldatei `data/turniere.json` samt `data/sicherungen/` (auch als reine Turnierliste) wird beim ersten Zugriff automatisch in Turnierordner aufgeteilt und danach als `turniere.json.alt` aufbewahrt. Turniere und Sicherungen ohne `sportart` gelten weiterhin als Tischtennis-Doppel.

Anmeldungen verwenden CSRF-Token und Cookies mit `HttpOnly` und `SameSite=Strict`, bei HTTPS zusätzlich `Secure`. PINs werden ausschließlich als Passwort-Hashes gespeichert.

## Projektstruktur

```text
Turnierverwaltung/
├── client/                       # Browser-Oberfläche (statische Dateien)
│   ├── index.html                # Oberfläche und Dialoge
│   ├── styles.css                # Layout, mobile Ansicht und Druckdarstellung
│   ├── app.js                    # Bedienung, Darstellung und API-Anbindung
│   ├── turnier-domain.js         # Tabellen, Fortschritt und Platzierungen
│   ├── schach-domain.js          # Schachwertung und Kreuztabelle
│   ├── schach-spieltag.js        # Oberfläche für Auslosung und Spieltagshistorie
│   └── assets/                   # Wappen und SVG-Motive für Turnieranzeige und Urkunden
├── server/                       # PHP-Backend (nicht direkt per Web abrufbar)
│   ├── api.php                   # HTTP-API und gemeinsame Turnierlogik
│   ├── schach.php                # Schachspielplan, Ergebnisse und Validierung
│   ├── schach-auslosung.php      # Tagesauslosung und Spieltagsverwaltung
│   ├── speicher.php              # JSON-Speicher, Sperren und Sicherungen
│   ├── leitung.php               # PINs, Sitzungen und Berechtigungen
│   ├── pin-einrichten.php        # CLI zur Einrichtung der PIN der Gesamtverwaltung
│   └── router.php                # Router für den lokalen PHP-Webserver
├── data/                         # Laufzeitdaten; wird automatisch angelegt
├── .htaccess                     # Apache: leitet auf client/ bzw. server/api.php um, sperrt data/ und server/
├── deploy.ps1                    # Deployment über eine SSH-Verbindung
├── package.json                  # Befehle für Start, Syntaxprüfung und Tests
├── docs/                         # Kurzanleitungen für Turnierleitung und Gesamtverwaltung
├── scripts/                      # CLI für die bestehende Schachsaison
└── tests/                        # JavaScript-, PHP- und API-Tests
```

Die öffentlichen Adressen sind unabhängig von dieser Aufteilung: Die Oberfläche liegt unter `/`, die API unter `/api.php`.

## Tests

Die vollständige Testsuite unter Windows/PowerShell starten:

```powershell
npm.cmd install
npx.cmd playwright install chromium
npm.cmd test
```

In anderen Shells lautet der Befehl `npm test`. PHP und Node.js müssen im `PATH` verfügbar sein.

`npm install` aktiviert über das `prepare`-Skript den versionierten Pre-Commit-Hook in `.githooks/`. Er führt vor jedem Commit die vollständige Testsuite einschließlich der Browsertests aus. Schlägt eine Prüfung fehl, wird der Commit abgebrochen. Für ein bereits eingerichtetes Projekt lässt sich der Hook auch mit `npm.cmd run hooks:install` aktivieren. Die Tests prüfen den aktuellen Arbeitsstand einschließlich noch nicht gestagter Änderungen.

| Befehl in PowerShell | Prüfung |
| --- | --- |
| `npm.cmd run test:syntax` | JavaScript- und PHP-Syntax |
| `npm.cmd run test:unit` | JavaScript-Tests für Tabellen, Wertung, Fortschritt und Platzierungen |
| `npm.cmd run test:coverage` | Zeilen-, Verzweigungs- und Funktionsabdeckung der JavaScript-Fachmodule durch die Unit-Tests |
| `npm.cmd run test:php` | PHP-Tests für Spielpläne, Farben, K.-o.-Fortschreibung, Auslosung und Ergebnisse |
| `npm.cmd run test:api` | API-Tests für Speicherung, Berechtigungen, PINs, Sicherungen und Spieltage |
| `npm.cmd run test:browser` | Chromium: Anmeldung/Abmeldung, Tischtennis-Ergebnisse auf Desktop und Mobilgerät sowie Schachspieltag mit Korrektur und Abschluss |

Die Installation von Abhängigkeiten und Chromium ist einmalig erforderlich (erneut nach entsprechenden Updates). Unter Linux kann für die Browser-Systembibliotheken `npx playwright install --with-deps chromium` nötig sein.

Die Coverage-Ausgabe bezieht sich auf die von den Unit-Tests geladenen Module (`turnier-domain.js` und `schach-domain.js`) und enthält auch die Testdateien. Sie ist keine Gesamtabdeckung der Anwendung; Browseroberfläche und PHP werden damit nicht gemessen. Die Unit-Tests prüfen unter anderem leere und unvollständige Turniere, vollständige und unvollständige direkte Vergleiche, historische Schachergebnisse und unveränderte Eingangsdaten bei wiederholten Auswertungen.

API- und Browsertests starten selbst einen lokalen PHP-Testserver auf einem freien Port. Sie verwenden jeweils ein temporäres Datenverzeichnis und verändern die regulären Turnierdaten nicht. Die Browsertests verwenden frische Browsersitzungen und prüfen auch das erneute Laden gespeicherter Ergebnisse und die schreibgeschützte Zuschaueransicht. Bei Fehlern liegen Screenshot und Seiten-HTML unter `test-results/`; der Ordner ist von Git ausgeschlossen. Browserprüfungen laufen ohne sichtbares Fenster.

## Bestehende Schachsaison 2026/27 übernehmen

Das projektspezifische CLI-Skript legt **Schachturnier 2026/27** mit elf Spielern und zwölf belegten Paarergebnissen aus Rolfs Tabellen an, Stand 16.10.2026:

```powershell
php scripts/schach-2026-27-anlegen.php
```

Dies ist ein gezielter Datenimport. Er schreibt in den konfigurierten Datenspeicher und verwendet die reguläre Importvalidierung und automatische Sicherung. Ein erneuter Aufruf lässt ein bereits vorhandenes gleichnamiges Schachturnier unverändert.

Die historischen Summen aus Hin- und Rückspiel entsprechen 24 von 110 abgeschlossenen Partien. Nach der Bestätigung vom 17.10.2026 gab es keine Paarung mit zwei Remis: Ein historisches `1:1` bedeutet je einen Sieg. Farben und Reihenfolge bleiben unbekannt. Bereits abgeschlossene Paarungen stehen nicht mehr für die Auslosung zur Verfügung; die angezeigten Ränge folgen der Wertung der Anwendung.

Die rekonstruierten Spieltage vom 02., 09. und 16.10.2026 erscheinen unter **Bisherige Spieltage**. Quellen und Rekonstruktionshinweise bleiben in den Daten erhalten. Unbelegte Anwesenheit und nicht dokumentierte Partien werden nicht ergänzt.

Für ältere, bereits angelegte Saisonstände gibt es zwei Ergänzungen:

```powershell
php scripts/schach-2026-27-anlegen.php --spieltage-ergaenzen
php scripts/schach-2026-27-anlegen.php --einzelwertung-ergaenzen
```

Der erste Befehl ergänzt die rekonstruierten Spieltage, der zweite die bestätigte Einzelbilanz der historischen Paarergebnisse. Bestehende Ergebnisse bleiben erhalten; Änderungen werden automatisch gesichert. Export und Wiederimport erhalten diese Angaben.

## Deployment

Das mitgelieferte Skript ist standardmäßig für `https://senioren-luebars.berlin/turnierverwaltung/` konfiguriert.

Zuerst die geplanten Dateien und das Ziel ohne Upload anzeigen:

```powershell
.\deploy.ps1 -WhatIfOnly
```

Für die Übertragung müssen SSH-Zugang und die lokale `data/leitung.json` vorhanden sein. Letztere wird mit `php server/pin-einrichten.php` angelegt.

```powershell
.\deploy.ps1
```

Das Skript überträgt alle Dateien als ein Paket in einer einzigen SSH-Verbindung, sodass das Passwort nur einmal abgefragt wird (Strato nimmt keine Anmeldung per SSH-Schlüssel an). Auf dem Server spiegelt es die lokale Struktur: Es legt zuerst `server/` und `client/`, danach die `.htaccess` ab und entfernt anschließend Dateien der früheren, flachen Struktur. Vorhandene Turniere, Sicherungen und PIN-Konfigurationen auf dem Server bleiben erhalten. Nur wenn dort noch keine `data/leitung.json` existiert, wird die lokale PIN-Konfiguration übernommen. Lokale Turnierdaten werden nicht automatisch übertragen; dafür Export und Import verwenden.

`server/router.php`, Tests und Saison-Skripte werden nicht hochgeladen. Apache verwendet die `.htaccess`. Ein anderes Ziel lässt sich mit den Parametern `-Server`, `-User`, `-Port`, `-Webroot` und `-AppPath` angeben. Mit `-SkriptNach <Datei>` schreibt das Skript das Server-Skript samt Paket nur in eine Datei, ohne Verbindung aufzubauen.

## Bildquelle

Das verwendete Reinickendorfer Bezirkssymbol ohne Mauerkrone stammt aus [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Emblem_of_borough_Reinickendorf.svg) und liegt als `reinickendorf-wappen.svg` im Projekt.
