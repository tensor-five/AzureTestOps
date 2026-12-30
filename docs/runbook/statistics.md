# Statistik

Der Tab „Statistik“ zeigt für das aktive Set, wie sich die Testergebnisse einer frei wählbaren Suite entwickelt haben. Er orientiert sich am „Outcome trend“ der Azure-DevOps-Test-Plans und ergänzt ihn um weitere Kennzahlen.

## Bedienung

- **Suite:** jede Suite unterhalb der Wurzel-Suite des Sets. „Unter-Suites einschließen“ zählt deren Nachfahren mit.
- **Zeitraum:** letzte 7, 14, 30 oder 90 Tage, jeweils zuzüglich heute, wie bei Azure.
- **Konfiguration:** alle oder genau eine Test-Konfiguration.
- Die Auswahl wird pro Set in `~/.azure-testops/user-preferences.json` unter `setStatistics` gespeichert. Fällt eine gespeicherte Suite aus dem Set heraus, wird die Wurzel-Suite angezeigt; die gespeicherte Auswahl bleibt erhalten, bis eine neue gewählt wird.
- Beim Wechsel aus einer anderen Ansicht verwendet die Statistik deren [bereits geladene Daten](shared-data-load.md).
- „Refresh“ im Header lädt die Daten des Sets neu. Suite-, Zeitraum- und Konfigurationswechsel rechnen ohne neuen Azure-Read im Browser.

## Widgets anpassen

Das Dashboard ist ein Raster mit 12 Spalten. „Widgets anpassen“ öffnet ein Seitenmenü mit allen 17 Widgets:

- **Anzeigen/Ausblenden** per Checkbox.
- **Breite**: ¼, ⅓, ½, ⅔ oder volle Breite. In schmalen Fenstern (unter etwa 760 px Rasterbreite) nimmt jedes Widget die volle Breite ein.
- **Reihenfolge** über ↑/↓ im Menü (auch per Tastatur) oder durch Ziehen am Griff ⠿, im Menü wie direkt im Raster.
- **Standard wiederherstellen** setzt Auswahl, Breiten und Reihenfolge zurück; der gewählte Tester der persönlichen Bilanz bleibt.

Das Layout ist persönlich und gilt für alle Sets. Es liegt in `~/.azure-testops/user-preferences.json` unter `statisticsLayout`. Suite, Zeitraum, Konfiguration und der Burndown-Stichtag bleiben pro Set unter `setStatistics`. Widgets, die in späteren Versionen hinzukommen, werden mit ihrer Standardeinstellung hinten angehängt.

## Widgets

| Widget | Gruppe | Inhalt |
| --- | --- | --- |
| Kennzahlen | Überblick | Kacheln wie unten beschrieben |
| Outcome-Trend | Überblick | Gestapelte Fläche je Tagesende |
| Persönliche Bilanz | Personen | Für einen gewählten Tester: Results, Passed-Quote (Passed ÷ Passed + Failed), Testfälle, aktive Tage, aktuelle Serie (aufeinanderfolgende Tage bis heute oder gestern), neue Failures, bestätigte Fixes, Median-Dauer, Aktivität pro Tag und Platz in der Rangliste. Vorgewählt ist der aktivste Tester, bis eine Auswahl gespeichert ist. |
| Tester-Rangliste | Personen | Ausgeführte Results je Person (`runBy`), mit Passed/Failed-Anteil |
| Zugewiesen vs. erledigt | Personen | Aktueller Stand der Points je zugewiesenem Tester, sortiert nach offenen Points |
| Bug-Finder | Personen | Results, die einen Point neu auf Failed gesetzt haben, je Person |
| Aktivitäts-Heatmap | Personen | Results je Tester und Tag (die acht aktivsten Personen) |
| Burndown Not run | Verlauf | Offene Points je Tag; mit Stichtag zusätzlich eine Planlinie vom ersten Tag auf 0 am Stichtag und die Abweichung heute |
| Testaktivität | Verlauf | Ausgeführte Results pro Tag |
| Regressionen und Fixes | Qualität | Wechsel Passed→Failed und Failed→Passed im Zeitraum, neueste zuerst |
| Failed ohne Bug-Verknüpfung | Qualität | siehe unten |
| Flaky Tests | Qualität | siehe unten |
| Outcome nach Priorität | Qualität | Aktueller Stand je Priorität des Testfalls |
| Outcome je Konfiguration | Qualität | Aktueller Stand je Test-Konfiguration |
| Unter-Suites im Vergleich | Struktur | siehe unten |
| Liegengeblieben | Struktur | Nie bzw. seit 7+ Tagen nicht ausgeführte Points |
| Ausführungsdauer | Struktur | Median und Summe von `durationInMs` der Results im Zeitraum, langsamste Testfälle nach Median |

**Outcomes:** Jedes Outcome, das Azure meldet, ist eine eigene Kategorie mit eigenem Namen und eigener Farbe, wie auf den anderen Screens; einen Sammeltopf „Other“ gibt es nicht. Erfasst werden Not run, Passed, Failed, Not applicable, Blocked, Paused, In progress, Inconclusive, Not executed, Timeout, Aborted, Warning, Error und Not impacted. Unspecified, None und Active zählen wie bei Azure als Not run. Die ersten vier Kategorien stehen immer in der Legende, die übrigen nur, wenn sie im angezeigten Zeitraum vorkommen. Ein Outcome, das Azure künftig neu einführt, erscheint unter seinem Azure-Namen in einer neutralen Farbe.

Ohne Namen gemeldete Results erscheinen als „Ohne Angabe“, Points ohne Tester als „Nicht zugewiesen“. Liefert Azure keine Dauer, sagt das Widget das ausdrücklich, statt 0 anzuzeigen.

## Kennzahlen

| Bereich | Berechnung |
| --- | --- |
| Test Points, Run %, Passed %, Failed %, Not applicable | Aktueller Stand der Test Points in der Auswahl; Prozentwerte beziehen sich auf alle Points. Deltas in Prozentpunkten gegenüber dem ersten Tag des Zeitraums. Die Point-Anzahl selbst hat kein Delta (siehe Grenzen). |
| Prognose 100 % run | Abbau der Not-run-Points im Zeitraum, linear fortgeschrieben. Ohne Abbau: „Offen“; ohne Points in der Auswahl: „—“. |
| Outcome-Trend | Pro Tagesende jeder Point mit dem Outcome seines letzten abgeschlossenen Results bis zu diesem Tag. Heute gilt der aktuelle Point-Outcome aus Azure. |
| Testaktivität | Abgeschlossene Results pro Tag, nach Outcome gestapelt. |
| Unter-Suites im Vergleich | Direkte Unter-Suites der Auswahl mit ihrem eigenen Teilbaum, unabhängig von „Unter-Suites einschließen“; ein Klick wählt die Suite aus. |
| Flaky Tests | Points mit mindestens zwei Wechseln zwischen Passed und Failed im Zeitraum. |
| Failed ohne Bug-Verknüpfung | Aktuell fehlgeschlagene Testfälle ohne Related-Link auf ein Work Item der Set-Query. Ist die Query nicht lesbar, wird der Bereich als nicht verfügbar markiert, nicht als leer. Reicht die Fehlerserie bis vor das 91-Tage-Fenster, steht „failed seit spätestens …“. |
| Nie / länger nicht ausgeführt | Points ohne Result bzw. mit letztem Result vor 7 oder mehr Tagen. |

Tagesgrenzen gelten in der Zeitzone des Browsers. Sortiert wird nach dem absoluten Zeitpunkt von `completedDate`, sodass Sommer-/Winterzeit die Reihenfolge nicht verändert.

## Datenbasis und bekannte Grenzen

Die Statistik verwendet ausschließlich bestehende Lesewege (Results zusätzlich mit `runBy` und `durationInMs`, Points mit dem zugewiesenen Tester, Testfälle mit Priorität): Suite-Baum, Points je Suite, die gemeinsame [Ergebnishistorie](shared-history-cache.md), die Set-Query und die Testfall-Hydration. Results werden über ihre Point-ID zugeordnet; fehlt sie, nur bei genau einem Point mit gleicher Suite und gleichem Testfall. Results eines inzwischen gelöschten Points werden nie einem anderen Point zugeschlagen. Nicht zuordenbare Results der letzten 91 Tage aus Suites des Sets werden gezählt und unter dem Dashboard ausgewiesen, statt geraten zu werden.

- Azure liefert kein Erstellungsdatum für die Suite-Zugehörigkeit eines Points. Der Trend rechnet deshalb mit den heute vorhandenen Points über den gesamten Zeitraum; später hinzugefügte Points erscheinen rückwirkend als „Not run“, entfernte fehlen ganz.
- Von „Reset to active“ ist nur der letzte Zeitpunkt bekannt. Frühere Resets innerhalb des Zeitraums können nicht nachgebildet werden.
- An den Browser werden Results der letzten 91 Tage übertragen, dazu pro Point das letzte ältere Result für den Stand am Anfang des Zeitraums.

## C4: Komponenten

```mermaid
flowchart LR
  UI[Browser: StatisticsPane] -->|GET /phase2/sets/:id/statistics| Route[test-statistics-route]
  UI --> View[Application: computeStatisticsView] --> Domain[Domain: computeTestStatistics]
  Route --> UC[Application: loadTestStatisticsSource]
  UC --> TM[TestManagementReadPort]
  UC --> HP[TestResultHistoryPort]
  UC --> SQ[SavedQueryPort]
  UC --> TH[TestCaseHydrationPort]
  TM & HP & SQ & TH --> Azure[Azure-Adapter]
  UI --> Prefs[lowdb: setStatistics]
```
