# Eine Datenladung für alle Ansichten

Zuordnung, Release-Matrix und Statistik lesen dieselben Azure-Daten. Der lokale Server hält sie deshalb einmal im Arbeitsspeicher und bedient daraus alle Ansichten.

## Verhalten

| Auslöser | Wirkung |
| --- | --- |
| Seite laden oder neu laden | Vorhandener Stand sofort, danach Aktualisierung aus Azure im Hintergrund |
| „Refresh“ | Daten der Ansicht neu aus Azure |
| Ansicht oder Set wechseln, andere Matrix-Version wählen | Seit der letzten Aktualisierung gelesene Daten werden verwendet, nur Fehlendes kommt aus Azure |

Jeder Seitenaufruf und jeder „Refresh“ erzeugt im Browser eine neue `refreshId`, die alle Ansichten mitsenden. Der Server akzeptiert dafür nur Daten, deren Abruf nach dem ersten Auftreten dieser ID begonnen hat, gleich in welcher Ansicht.

- Läuft noch eine Ladung, hängt sich eine zweite Ansicht an die laufenden Abfragen an. Verlässt man eine Ansicht während der Aktualisierung, setzt die nächste sie mit derselben ID fort; bereits Gelesenes bleibt erhalten.
- Älteres zeigt der Server nur als Vorschau: Zuordnung und Matrix über den [Snapshot-Cache](reload-snapshot-preview.md), die Statistik über `preview=1`. Enthält die Vorschau Daten von vor der Aktualisierung (`freshness.outdated`), folgt automatisch der aktuelle Read.
- Geladene Daten laufen nicht ab. Ihr Alter steht im Header („Gespeicherter Stand“, „Datenstand vor …“). Maßgeblich ist der älteste verwendete Abruf.
- Die im Hintergrund erhaltene Zuordnung holt eine Aktualisierung aus Statistik oder Matrix nach, sobald sie wieder geöffnet wird.
- Wurden in Azure inzwischen Suites, Runs oder Work Items angelegt oder gelöscht, kann das Nachlesen des Fehlenden scheitern (HTTP 404 oder unvollständiger Suite-Baum). Der Server verwirft dann Suite-Baum, Katalog, Testfall-Listen, Test Points und Run-Liste des Plans sowie das Query-Ergebnis und lädt die Ansicht einmal neu; bereits gelesene Ergebnisse bleiben erhalten. Andere Fehler, etwa eine abgelaufene Anmeldung oder Drosselung, verwerfen nichts. Scheitert eine Vorschau der Statistik, folgt direkt der aktuelle Read.
- Ansichten teilen Daten nur bei gleichem Azure-Kontext (Organisation und Projekt).

## Schreibzugriffe

Statusänderungen und Resets verwerfen vor dem Schreiben, nach jedem Schreibaufruf und nach der abschließenden Bestätigung Test Points, Run-Liste und die Ergebnisse des betroffenen Runs. Ergebnisse anderer Runs bleiben gültig. Relationsänderungen verwerfen die beiden beteiligten Work Items. Reads, die vor dem Schreiben begonnen haben, können ihre Daten danach nicht mehr einstellen. Solange unbestätigte Writes gesperrt sind, liest die Matrix immer neu aus Azure.

## Grenzen

- Nur Arbeitsspeicher, höchstens 400.000 Datensätze über alle Kontexte. Darüber hinaus entfallen zuerst Daten von vor der letzten Aktualisierung. Reicht das nicht, werden weitere Daten nicht aufgehoben und je Ansicht erneut gelesen.
- Änderungen, die direkt in Azure erfolgen, erscheinen erst nach „Refresh“ oder Neuladen der Seite.
- Der [Historiencache](shared-history-cache.md) mit seiner 60-Sekunden-Grenze gilt weiterhin für aktuelle Reads. Ein zweiter „Refresh“ innerhalb dieser Frist verwendet unveränderte Ergebnisse mit ihrem ursprünglichen Alter.

## Parallele Abfragen

Azure bietet keine Sammelabfrage für Ergebnisse mehrerer Runs; jeder Run kostet mindestens eine Anfrage. Die Ergebnisse werden mit 24 statt bisher 8 parallelen Abfragen gelesen. Zusätzlich gilt je Server eine Obergrenze von 32 parallelen Lesezugriffen. Sendet Azure `Retry-After`, auch bei erfolgreicher Antwort, pausieren alle weiteren Lesezugriffe für diese Zeit. Schreibaufrufe selbst werden weder verzögert noch wiederholt; die prüfenden Lesezugriffe davor und danach warten mit.

Drosselt Azure das Konto (`httpStatus429` in der [Ladezeitdiagnose](view-load-diagnostics.md)), senkt `ADO_READ_CONCURRENCY=16` die Obergrenze.

## Messung

Echte Adapter und Use-Cases, simulierter Azure-Transport, 965 Runs, 170 ms je Anfrage, ein Durchlauf. Keine Messung gegen eine echte Azure-Organisation.

| Schritt | Vorher | Nachher |
| --- | ---: | ---: |
| Zuordnung, erste Ladung | 21,3 s (1.015 Anfragen) | 7,6 s (1.015 Anfragen) |
| Statistik, eine Minute später | 21,3 s (992 Anfragen) | unter 0,1 s (0 Anfragen) |

## C4: Komponenten

```mermaid
flowchart LR
  UI[Browser: Zuordnung / Matrix / Statistik] -->|refreshId| Routes[Lokale HTTP- und SSE-Routes]
  Routes --> UC[Application: Snapshot-Use-Cases]
  UC --> Ports[Lese-Ports]
  Ports --> Shared[Memory-Adapter: InMemorySharedReadStore]
  Shared -->|nur Fehlendes| Azure[Azure-Adapter]
  Azure --> Limit[Obergrenze und Retry-After] --> ADO[Azure DevOps]
  Writes[Schreibadapter] -->|Invalidierung| Shared
```
