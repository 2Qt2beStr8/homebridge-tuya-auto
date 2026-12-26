# Roadmap

🇬🇧 [English version](../../ROADMAP.md) · [Zurück zur deutschen Anleitung](../README.de.md)

Hier steht, wohin sich Tuya Auto entwickeln soll. Die Reihenfolge kann sich ändern, je nachdem, welche Rückmeldungen kommen.

## Woran gearbeitet wird

| Thema | Stand | Worum es geht |
| --- | --- | --- |
| **Diagnosebericht** | Fertig | Bericht für ein einzelnes Gerät, direkt in den Einstellungen. Ohne Zugangsdaten, IDs, Messwerte, Schlüssel und Netzwerkdaten. |
| **Zuverlässigkeit** | Läuft | Geräte ohne Verbindung sollen sich vorhersehbar verhalten, und das Log soll klar sagen, ob ein Wert aktuell, veraltet oder unbekannt ist. |
| **Wartbarkeit** | Läuft | Große Programmteile in kleinen Schritten aufteilen, immer mit automatischen Tests. |
| **Anmeldung per QR-Code** | Idee | Tuya bietet eine Anmeldung ohne eigenes Cloud-Projekt an. Das ist ein anderer Zugang mit eigenen Regeln und muss erst gebaut und getestet werden. Er braucht außerdem eine eigene Kennung von Tuya. Wie man sie bekommt, ist [offen](https://github.com/tuya/tuya-device-sharing-sdk/issues/4). |
| **Mehr getestete Geräte** | Läuft | Die Liste bestätigter Geräte soll durch Rückmeldungen wachsen. |

## So kannst du helfen

Die [Gerätetabelle](../README.de.md#welche-geräte-werden-unterstützt) zeigt, was wirklich getestet ist. Ein erfolgreicher Test mit einem Modell heißt nicht, dass jedes ähnliche Gerät funktioniert. Deshalb hilft jede Rückmeldung, **gerne auf Deutsch**: [Gerät funktioniert](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=device-works.yml).

Nenne bitte die Art des Geräts, das Modell, die Versionen von Plugin, Homebridge und Node.js und was du ausprobiert hast. Veröffentliche niemals Access Secret, Passwörter, Tokens, lokale Schlüssel, Kontodaten oder Angaben zu deinem Netzwerk.

## Wie Versionen erscheinen

- **Betas** sind zum Ausprobieren da und sammeln Rückmeldungen.
- Eine Beta wird erst zur **stabilen Version**, wenn ihre Änderungen getestet und die Rückmeldungen ausgewertet sind.
- **Experimentelle** Funktionen bleiben ausgeschaltet, bis genug echte Geräte getestet sind.
