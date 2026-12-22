# Statistik

Der Tab „Statistik“ zeigt für das aktive Set, wie sich die Testergebnisse einer frei wählbaren Suite entwickelt haben. Er orientiert sich am „Outcome trend“ der Azure-DevOps-Test-Plans und ergänzt ihn um weitere Kennzahlen.

## Bedienung

- **Suite:** jede Suite unterhalb der Wurzel-Suite des Sets. „Unter-Suites einschließen“ zählt deren Nachfahren mit.
- **Zeitraum:** letzte 7, 14, 30 oder 90 Tage, jeweils zuzüglich heute, wie bei Azure.
- **Konfiguration:** alle oder genau eine Test-Konfiguration.
- Die Auswahl wird pro Set in `~/.azure-testops/user-preferences.json` unter `setStatistics` gespeichert. Fällt eine gespeicherte Suite aus dem Set heraus, wird die Wurzel-Suite angezeigt; die gespeicherte Auswahl bleibt erhalten, bis eine neue gewählt wird.
- „Refresh“ im Header lädt die Daten des Sets neu. Suite-, Zeitraum- und Konfigurationswechsel rechnen ohne neuen Azure-Read im Browser.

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

Die Statistik verwendet ausschließlich bestehende Lesewege: Suite-Baum, Points je Suite, die gemeinsame [Ergebnishistorie](shared-history-cache.md), die Set-Query und die Testfall-Hydration. Results werden über ihre Point-ID zugeordnet; fehlt sie, nur bei genau einem Point mit gleicher Suite und gleichem Testfall. Results eines inzwischen gelöschten Points werden nie einem anderen Point zugeschlagen. Nicht zuordenbare Results der letzten 91 Tage aus Suites des Sets werden gezählt und unter dem Dashboard ausgewiesen, statt geraten zu werden.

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
