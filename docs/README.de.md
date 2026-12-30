<p align="center">
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/logo.png" alt="Logo von Tuya Auto" width="160">
</p>

# Tuya Auto für Homebridge

<p align="center">
    <a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/@2qt2bestr8/homebridge-tuya-auto.json&amp;style=for-the-badge&amp;logo=homebridge&amp;logoColor=white" alt="Certified by Homebridge"></a>
</p>

🇬🇧 [English version](../README.md)

<p align="center">
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/npm/v/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="npm"></a>
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/npm/dt/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="npm downloads"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/2Qt2beStr8/homebridge-tuya-auto/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto"><img src="https://img.shields.io/github/last-commit/2Qt2beStr8/homebridge-tuya-auto.svg?style=flat-square" alt="GitHub last commit"></a>
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/node/v/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="node"></a>
    <a href="https://github.com/homebridge/homebridge"><img src="https://img.shields.io/badge/homebridge-1.8%20%7C%202.x-0E94D2?style=flat-square" alt="Homebridge 1.8 and 2.x"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="license"></a>
</p>

Mit diesem Plugin für [Homebridge](https://homebridge.io) steuerst du deine Geräte aus der App **Smart Life** oder **Tuya Smart** in **Apple Home**: Steckdosen, Schalter, Sensoren, Bewässerungspumpen und mehr. Das Plugin erkennt selbst, was ein Gerät kann. Du musst nichts pro Modell einstellen. Es ist kostenlos und Open Source.

> [!IMPORTANT]
> Du brauchst ein eigenes Cloud-Projekt bei Tuya. Der Entwicklerzugang dafür und dein Zugang zur App sind zwei verschiedene Konten.

> [!NOTE]
> Unter [Teststand](#teststand) steht, was bisher an echten Geräten getestet ist.

<p align="center">
  <img src="how-it-works.de.svg" alt="Tuya Auto tauscht Daten mit der Tuya-Cloud aus und gibt die Geräte an HomeKit weiter. Optional spricht es auch direkt mit Geräten in deinem Netzwerk und zeigt Steckdosen über Matter." width="640">
</p>

**Inhalt:** [Wozu?](#wozu) · [Funktionen](#das-kann-das-plugin) · [Bald verfügbar](#bald-verfügbar) · [Voraussetzungen](#das-brauchst-du) · [Installation](#installation-schritt-für-schritt) · [Geräte](#welche-geräte-werden-unterstützt) · [Verbrauch](#verbrauch-pro-tag-und-monat) · [Steckdosen, die mitdenken](#steckdosen-die-mitdenken) · [Bewässerung](#pumpe-oder-ventil-mit-timer) · [Gut zu wissen](#gut-zu-wissen) · [Einstellungen](#einstellungen) · [Sicherheit](#sicherheit) · [Hilfe](#hilfe-bei-problemen) · [Teststand](#teststand) · [Roadmap](de/Roadmap.md)

## So sieht es aus

<p>
  <img src="images/de/energy.png" alt="Einstellungsseite: Verbrauch und Kosten jeder Steckdose und aller zusammen" width="300">
  <img src="images/home.jpg" alt="Home-App: ein Raum mit Steckdosen, eine zeigt 23 W" width="300">
</p>

## Wozu?

Geräte von Tuya und Smart Life erscheinen nicht von selbst in Apple Home, und viele Plugins brauchen für jedes Modell eine passende Einstellung. Tuya Auto liest stattdessen bei Tuya nach, was ein Gerät kann, und zeigt es passend in der Home-App: mit Automationen, Siri und ohne dass du etwas über dein Modell wissen musst.

## Das kann das Plugin

| Funktion | Was sie macht |
| --- | --- |
| **Automatische Erkennung** | Gerätetyp und Werte liest das Plugin aus den Angaben von Tuya. |
| **Schnelle Aktualisierung** | Änderungen kommen meist sofort an. Zusätzlich fragt das Plugin alle zehn Minuten nach, und alle zwei Minuten, wenn die sofortigen Meldungen ausfallen. |
| **Neue Geräte** | Hinzugefügte, entfernte und umbenannte Geräte werden im laufenden Betrieb übernommen. Das kann bis zu zehn Minuten dauern. |
| **Lokale Verbindung** (optional) | Steckdosen und Schalter lassen sich direkt im Heimnetz schalten, ohne Umweg über die Cloud. |
| **Bewässerung** | Eine Pumpe oder ein Wasserventil bekommt in Apple Home einen Timer. |
| **Verbrauch pro Tag und Monat** (optional) | Zeigt in den Plugin-Einstellungen, welche Steckdose am meisten braucht und was das im Jahr kostet. |
| **Steckdosen, die mitdenken** (optional) | Meldet, wenn die Waschmaschine fertig ist oder die Heizdecke vergessen wurde, sagt dir, was der Lauf gekostet hat, warnt, wenn der Gefrierschrank stehen bleibt, und schaltet auf Wunsch den Standby ab. |
| **Matter** (optional) | Zeigt Leistung, Spannung und Strom von Steckdosen in Apple Home (ab iOS 27). |

## Bald verfügbar

Die bisherigen Ideen stecken schon in dieser Version. Was als Nächstes kommt, ist noch nicht entschieden, und dein Wunsch kann den Ausschlag geben.

**Was fehlt dir?** [Schreib uns deinen Wunsch](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=feature-request.yml), gerne auf Deutsch. Das Formular dauert eine Minute. Gibt es deinen Wunsch [schon](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues?q=is%3Aissue+label%3Aenhancement)? Dann gib ihm einen 👍, damit wir sehen, was am wichtigsten ist.

## Das brauchst du

- ein laufendes **Homebridge**, Version 1.8 oder 2
- **Node.js** 22, 24 oder 26
- ein Konto in der App **Smart Life** oder **Tuya Smart**, in der deine Geräte schon eingerichtet sind
- ein kostenloses **Cloud-Projekt** bei Tuya, die Einrichtung steht in Schritt 1

> [!IMPORTANT]
> Du brauchst **zwei verschiedene Zugänge**: einen für die App (Smart Life oder Tuya Smart) und einen Entwicklerzugang für die Tuya IoT Platform. Beide haben eigene Anmeldedaten. Das wird am häufigsten verwechselt.

## Installation Schritt für Schritt

Die Seiten von Tuya sind auf Englisch. Die Einstellungsseite des Plugins ist deutsch, wenn Homebridge auf Deutsch ist. Die englischen Begriffe stehen hier immer dabei.

**1. Cloud-Projekt bei Tuya anlegen**

1. Melde dich auf der [Tuya IoT Platform](https://iot.tuya.com) mit einem Entwicklerkonto an und lege ein Cloud-Projekt vom Typ **Smart Home** an.
2. Wähle das Rechenzentrum (**Data Center**), bei dem dein App-Konto registriert ist. Für Deutschland, Österreich und die Schweiz ist das normalerweise **Central Europe**.
3. Verknüpfe dein App-Konto mit dem Projekt: **Devices > Link App Account**.
4. Abonniere für das Projekt diese drei Dienste:
   - **IoT Core**
   - **Authorization Token Management**
   - **Device Status Notification**

Das Testabo von **IoT Core** läuft von Zeit zu Zeit ab und muss dann verlängert werden.

**2. Plugin installieren**

1. Öffne die Homebridge-Oberfläche im Browser und gehe zu **Plugins**.
2. Suche nach `@2qt2bestr8/homebridge-tuya-auto`.
3. Installiere das Plugin.

**3. Zugangsdaten eintragen**

Öffne die Einstellungen des Plugins und fülle diese Felder aus:

| Feld | Was eintragen |
| --- | --- |
| Access ID | die *Access ID (Client ID)* aus deinem Cloud-Projekt |
| Access Secret | das *Access Secret (Client Secret)* aus demselben Projekt |
| Data center | dasselbe Rechenzentrum wie beim Projekt, meistens *Central Europe* |
| Country code | die Landesvorwahl deines App-Kontos ohne Nullen: `49` für Deutschland, `43` für Österreich, `41` für die Schweiz |
| App account | E-Mail-Adresse oder Telefonnummer, mit der du dich **in der App** anmeldest |
| App password | das Passwort **der App**, nicht das der Tuya IoT Platform |
| App | *Smart Life* oder *Tuya Smart*, je nachdem, welche App du nutzt |

**4. Speichern und Homebridge neu starten**

Danach erscheinen die Geräte in Apple Home. Empfohlen ist, das Plugin in einer eigenen [Child Bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges) laufen zu lassen, also in einem getrennten Prozess. Dann betrifft ein Neustart nur dieses Plugin.

> [!WARNING]
> Benutze immer nur **ein** Tuya-Plugin mit demselben Cloud-Projekt und App-Konto. Sonst melden sich die Plugins gegenseitig ab.

<details>
<summary>Lieber von Hand? Installation über npm</summary>

```sh
npm install -g @2qt2bestr8/homebridge-tuya-auto
```

Vorabversionen (Betas) installierst du mit `@2qt2bestr8/homebridge-tuya-auto@beta`.

Hast du noch das frühe Testpaket `homebridge-tuya-auto` ohne `@2qt2bestr8/` davor? Deinstalliere es zuerst. Beide dürfen nicht gleichzeitig laufen.

</details>

<details>
<summary>Kein Cloud-Projekt gewünscht?</summary>

Ohne eigenes Cloud-Projekt funktioniert Tuya Auto nicht. Einige andere Plugins melden sich stattdessen per QR-Code mit der App an, zum Beispiel [homebridge-tuya-without-developer-account](https://www.npmjs.com/package/homebridge-tuya-without-developer-account) und [homebridge-tuya-ultimate](https://github.com/tharunpkarun/homebridge-tuya-ultimate). Das sind unabhängige Projekte, die hier nicht getestet wurden. Möglicherweise bieten sie auf diesem Weg weniger Funktionen.

</details>

<img src="images/de/check.png" alt="Einstellungsseite: Verbindungstest und Gerätediagnose" width="300">

## Welche Geräte werden unterstützt?

| Gerät | In Apple Home | An echten Geräten getestet? |
| --- | --- | --- |
| Steckdosen | Steckdose, mit Messwerten in Apps wie Eve | Ja |
| Schalter, auch mehrfach | ein Schalter pro Taste | Ja |
| Temperatur- und Feuchtesensoren | Sensor, mit Batteriestand | Ja |
| Pumpen | Schalter oder Bewässerungsventil mit Timer | Ja, eine Pumpe |
| Wasserventile | Bewässerungsventil mit Timer | Noch nicht |
| Lampen | Helligkeit, Farbtemperatur, Farbe | Noch nicht |
| Rollläden und Vorhänge | Position, öffnen, schließen | Noch nicht |
| Tür-, Bewegungs-, Wasser- und Rauchmelder | passender Sensor | Noch nicht |
| Ventilatoren, Thermostate, Klimageräte, Luftbefeuchter und -entfeuchter, Luftreiniger, Garagentore, Luftqualität | experimentell, siehe [unten](#experimentelle-geräte) | Noch nicht |

„Noch nicht“ heißt: Die Funktion ist nach den Angaben von Tuya eingebaut, aber noch niemand hat sie an einem echten Gerät bestätigt. **Hast du so ein Gerät? Dann freue ich mich sehr über eine [Rückmeldung](#hilfe-bei-problemen), gerne auf Deutsch.**

> [!CAUTION]
> Verlass dich bei Rauch- und Wassermeldern nicht allein auf Apple Home. Die Meldung hängt von Internet, Tuya-Cloud und Homebridge ab.

## Verbrauch pro Tag und Monat

Schalte unter **Energy and cost** die Option **Count the energy of all outlets** ein. Ab dann zählt das Plugin den Verbrauch aller Steckdosen, die ihre Leistung messen. Einzeln eintragen musst du nichts, und in der Home-App ändert sich nichts. In den Plugin-Einstellungen siehst du unter **Energy of the outlets**:

- den Verbrauch von heute, diesem Monat und letztem Monat
- was das im Jahr bedeutet, sobald ein ganzer Tag gezählt ist, und auf wie vielen Tagen das beruht
- die Kosten, wenn du deinen Strompreis eingetragen hast

Die Steckdose mit dem höchsten Verbrauch steht oben. Steckdosen ohne Verbrauch und nicht erreichbare stehen gesammelt am Ende. Neue Werte kommen alle 15 Minuten dazu.

- Das ist kein geeichter Zähler, also nicht zum Abrechnen geeignet. Verbraucher, die deine Steckdose mit 0 Watt anzeigt, werden nicht gezählt.
- **„at least“ (mindestens):** Mehr als 5 % der Zeit fehlen, zum Beispiel weil Homebridge aus war.
- **„about“ (ungefähr):** Messwerte kamen aus der Cloud. Mit lokaler Verbindung ist es genauer.
- Der Jahreswert ist aus den letzten 30 Tagen geschätzt. Bei einer Heizung im Winter stimmt er also nicht. Ist eine Steckdose nicht erreichbar, zum Beispiel weil sie ausgesteckt ist, zählt diese Zeit als kein Verbrauch.
- Die Summen liegen in der Datei `tuya-auto-energy.json` im Homebridge-Ordner und werden nirgendwohin gesendet. Willst du von vorn beginnen, stoppe Homebridge, lösche die Datei und starte Homebridge wieder.
- Diese Funktion ist neu. Die Werte eines Tages sind an echten Steckdosen geprüft, Monate und Hochrechnung aufs Jahr noch nicht über längere Zeit.

## Steckdosen, die mitdenken

Alles hier ist von Haus aus **ausgeschaltet**. Du aktivierst es für einzelne Steckdosen unter **Single devices**. Ohne diese Einstellungen gibt es keine neuen Sensoren, und das Plugin schaltet nie von sich aus etwas ein oder aus.

**Deutsche Sensornamen:** Auf der deutschen Einstellungsseite ist **Deutsch** bereits vorausgewählt (**Names of the sensors for watched outlets**, unter **Single devices**). Nach **Speichern** und Neustart gilt es. Die Sensoren heißen dann zum Beispiel „Fertig Waschmaschine“. Hast du einem Sensor in der Home-App selbst einen Namen gegeben, bleibt der erhalten.

### Läuft das Gerät, oder ist es fertig?

Bei Steckdosen, die den Verbrauch messen, erkennt das Plugin, ob das angeschlossene Gerät läuft, zum Beispiel eine Waschmaschine oder eine Kaffeemaschine. Trage die Steckdose unter **Single devices** ein und schalte **Tell when the appliance is running and when it has finished** ein. In Apple Home erscheinen dann zwei Sensoren: „running“ (läuft) und „finished“ (fertig). Du kannst sie in der Home-App umbenennen, dort die Mitteilungen einschalten und sie für Automationen nutzen.

- **Läuft:** Der Verbrauch lag 10 Sekunden lang über der Grenze.
- **Fertig:** Der Verbrauch lag 5 Minuten lang unter der Grenze. Kurze Pausen zählen also nicht. Schaltest du die Steckdose selbst aus, gilt das Gerät sofort als fertig.
- **Die Grenze lernt das Plugin selbst.** Beim allerersten Lauf kann sie noch zu niedrig sein. Nur wenn das Gerät im Standby mehr als 10 Watt braucht, musst du sie eintragen.
- Sehr kleine Verbraucher melden viele Steckdosen mit 0 Watt. Dann geht es nicht, und das Log sagt es dir.
- Am besten funktioniert es mit lokaler Verbindung.

### Was hat der Lauf verbraucht und gekostet?

<img src="images/de/runs.png" alt="Einstellungsseite: Beginn, Dauer, Verbrauch und Kosten der letzten Läufe" width="300">

Nach jedem Lauf steht im Log, wie lange das Gerät lief und wie viel Strom es gebraucht hat. In den Plugin-Einstellungen findest du unter **Energy of the last runs** die letzten fünf Läufe und den Durchschnitt. Für die Kosten trägst du unter **Energy and cost** deinen Strompreis ein, zum Beispiel 0,35 (in Euro, nicht in Cent). Die Home-App kann diese Werte nicht anzeigen, ihre Mitteilung sagt nur, dass das Gerät fertig ist.

- Das Plugin rechnet mit den Messwerten der Steckdose. Das ist kein geeichter Zähler, also nicht zum Abrechnen geeignet.
- **„about“ (ungefähr):** Messwerte kamen aus der Cloud, und die sind seltener. Mit lokaler Verbindung ist es genauer.
- **„at least“ (mindestens):** Ein Teil der Messwerte fehlt, zum Beispiel weil Homebridge länger als drei Minuten aus war.
- Der allererste Lauf kann falsch sein, weil das Plugin die Grenze noch lernt.
- Die letzten 20 Läufe liegen in der Datei `tuya-auto-runs.json` im Homebridge-Ordner. Sie enthält Geräte-IDs und Namen, aber keine Schlüssel, und wird nirgendwohin gesendet.

### Standby abschalten (Switch off the standby)

Ist das überwachte Gerät fertig, schaltet das Plugin die Steckdose nach der eingestellten Zeit aus. Das geht nur mit lokaler Verbindung: Ohne frischen Messwert bleibt die Steckdose an, damit kein gerade gestarteter Lauf abbricht. Macht dein Gerät lange Pausen, stelle zuerst bei **Finished after** eine längere Zeit ein.

### Vergessen auszuschalten (Left on)

Ist eine Steckdose oder ein einfacher Schalter länger an als eingestellt, meldet das der Sensor „Left on“ (auf Deutsch „Noch an“), zum Beispiel bei Bügeleisen oder Heizdecke. Die Zeit zählt ab dem Einschalten, auch über einen Neustart von Homebridge hinweg. Wählst du **Tell me and switch it off**, schaltet das Plugin auch aus und wiederholt das, bis die Steckdose es bestätigt.

### Muss immer laufen (Should always run)

Das Gegenstück für Geräte, die nie stehen bleiben dürfen, zum Beispiel Gefrierschrank, Aquariumpumpe oder Server. Trage unter **Should always run: longest pause** die längste normale Pause in Minuten ein. In Apple Home erscheint dann der Sensor „Stopped“ (auf Deutsch „Steht“). Schalte dort seine Mitteilungen ein. Er meldet sich, wenn:

- das Gerät länger als diese Pause keinen Strom gebraucht hat,
- die Steckdose zehn Minuten lang aus oder nicht erreichbar ist, zum Beispiel weil die Sicherung raus ist.

Gut zu wissen:

- Ein Gefrierschrank macht ständig Pausen. Beginne mit 180 Minuten und nimm mehr, wenn er sich grundlos meldet. Für Pumpe oder Server reichen 10 Minuten.
- Mit **Switch it on again** schaltet das Plugin die Steckdose nach einer Minute auch wieder ein. Das hilft nach „Schalte alles aus“, oder wenn sie nach einem Stromausfall aus bleibt. Ist sie beim Start von Homebridge aus, wird sie ebenfalls eingeschaltet.
- **Soll sie ausbleiben**, zum Beispiel zum Abtauen? Schalte sie innerhalb von 10 Minuten nach dem Wiedereinschalten noch einmal aus. Dann bleibt sie aus, bis jemand sie einschaltet.
- So eine Steckdose schaltet das Plugin **nie** von sich aus ab, auch wenn „Left on“ oder der Standby für sie eingestellt ist.
- Misst die Steckdose keinen Verbrauch, prüft das Plugin nur, ob sie an und erreichbar ist.
- Am besten mit lokaler Verbindung: Über die Cloud können alte Messwerte täuschen, und ohne Internet geht es dann gar nicht.
- Haben Homebridge oder die ganze Wohnung keinen Strom, kann nichts gemeldet werden.

> [!CAUTION]
> Lass nur Geräte wieder einschalten, die unbeaufsichtigt anlaufen dürfen: niemals Bügeleisen, Heizgerät, Herd oder Werkzeug.
>
> Das ist eine Hilfe im Alltag und **keine Sicherheitseinrichtung**. Es funktioniert nur, wenn Homebridge läuft und die Steckdose erreichbar ist. Lass Geräte deshalb nicht unbeaufsichtigt.

Diese Funktionen sind neu. An echten Steckdosen geprüft sind: Läuft und Fertig, „Noch an“ mit Ausschalten, die Meldung „Steht“ nach dem Ausschalten und das Wiedereinschalten. Das Abschalten bei Standby sowie „Steht“ bei fehlendem Strom oder nicht erreichbarer Steckdose sind bisher nur mit simulierten Geräten getestet.

## Pumpe oder Ventil mit Timer

Wasserventile erkennt das Plugin selbst. Eine einfache Pumpe stellst du unter **Single devices** ein: Name oder Device ID eintragen und bei **Shown as** *Irrigation valve with timer* wählen. Mit einer Steckdose geht das nicht.

- In Apple Home kannst du dann eine **Dauer** wählen und siehst die Restzeit. Voreingestellt sind 10 Minuten, möglich sind höchstens 60 Minuten oder weniger, wenn das Gerät weniger erlaubt.
- Nach Ablauf schaltet das Plugin aus und **prüft, ob das Gerät wirklich aus ist**. Wenn nicht, versucht es das weiter.
- Schaltest du in der Tuya-App **aus**, endet auch der Timer in Apple Home.
- Schaltest du in der Tuya-App **ein**, startet **kein** Timer. Das Gerät läuft dann, bis es jemand ausschaltet. Starte die Bewässerung deshalb in Apple Home.
- Feste Zeitpläne legt das Plugin nicht an. Dafür nimmst du eine Automation in Apple Home oder in der Tuya-App.

> [!CAUTION]
> Läuft Homebridge nicht, zum Beispiel nach einem Stromausfall, kann das Plugin nicht ausschalten. Es holt das nach, sobald Homebridge wieder läuft. Nur Geräte mit eigenem eingebautem Timer schalten sich auch ohne Homebridge ab. Lass eine Bewässerung nicht unbeaufsichtigt laufen, wenn dadurch ein Schaden entstehen könnte.

## Gut zu wissen

- Tuya begrenzt die Anfragen pro Monat. Im Dezember 2026 nannte Tuya für IoT Core 26.000 im Monat. Rechnerisch braucht das Plugin für ein Zuhause 5.000 bis 6.000, solange die sofortigen Meldungen ankommen, sonst rund 22.000. Andere Programme mit demselben Projekt zählen mit.
- Werte von Fühlern, die in Fahrenheit messen, rechnet das Plugin um.
- Batteriesensoren melden sich oft nur, wenn sich ein Wert ändert.
- Sehr kleine Verbraucher zeigen manche Steckdosen mit 0 Watt an, auch in der Tuya-App.
- Apple Home rundet Temperaturen auf 0,5 °C.
- Benennst du ein Gerät in der Tuya-App um, kann Apple Home den alten Namen behalten.

## Einstellungen

Ist die Homebridge-Oberfläche auf Deutsch gestellt, ist auch die Einstellungsseite deutsch, sonst englisch. Das Log und der Diagnosebericht bleiben englisch.

### Lokale Verbindung (Local connection)

Schalte **Local connection for all outlets and switches** ein, dann spricht das Plugin direkt mit deinen Steckdosen und Schaltern. Das ist schneller und funktioniert weiter, wenn die Tuya-Cloud ausfällt, sogar wenn Homebridge ohne Internet neu startet, zum Beispiel nach einem Stromausfall. Nur der allererste Start braucht die Cloud.

- Du musst nichts weiter eintragen. Das Plugin holt den lokalen Schlüssel aus der Cloud und findet die Geräte selbst.
- Beim ersten Mal kann die Verbindung ein bis zwei Minuten dauern, weil das Plugin das passende Protokoll sucht. Danach merkt es sich das Protokoll.
- Für den Start ohne Internet merkt sich das Plugin die Geräteliste und die lokalen Schlüssel in der Datei `tuya-auto-start.json`. Sie ist mit deinem Access Secret und App-Kennwort verschlüsselt. Die Datei allein nützt niemandem. Wer auch deine Homebridge-Konfiguration hat, kann sie aber lesen.
- Startet Homebridge ohne Internet, lassen sich Geräte ohne lokale Verbindung erst bedienen, wenn Tuya wieder antwortet.
- Antwortet ein Gerät nicht, läuft es einfach über die Cloud weiter. Bei Pumpen ist das normal, viele melden sich im Netzwerk nicht.
- Homebridge und die Geräte müssen im selben Netzwerk sein. Läuft Homebridge in **Docker**, braucht der Container normalerweise den Netzwerkmodus `host`.
- Trage eine IP-Adresse (**Local IP address**) nur ein, wenn ein Gerät nicht von selbst gefunden wird. Mit fester IP folgt das Plugin keinem Adresswechsel. Reserviere die Adresse dann im Router.

> [!WARNING]
> Viele Tuya-Geräte erlauben nur eine oder wenige lokale Verbindungen gleichzeitig. Verbinde dasselbe Gerät nicht zusätzlich lokal mit Home Assistant, ioBroker oder einem anderen Plugin.

Getestet ist die lokale Verbindung an echten Steckdosen mit dem Tuya-Protokoll 3.3. Die Protokolle 3.4 und 3.5 sind eingebaut, aber bisher nur mit simulierten Geräten geprüft.

### Matter für Steckdosen (All outlets over Matter)

Damit zeigt Apple Home auch Leistung, Spannung und Strom deiner Steckdosen, laut derzeitigem Stand ab iOS 27. Du brauchst Homebridge 2, und Matter muss für die Bridge eingeschaltet sein. Den Matter-Code der Bridge koppelst du dann in der Home-App.

- **Wichtig:** Die Steckdosen ziehen von HomeKit zu Matter um. **Räume und Automationen musst du danach neu einrichten.**
- Probiere es am besten zuerst mit einer Steckdose. Lass die Einstellung aus und füge unter **Single devices** einen Eintrag mit **Shown through: Matter** hinzu.
- Die Werte kommen so oft, wie das Gerät sie meldet. Mit lokaler Verbindung geht es schneller.

Getestet ist das mit Apple Home. Das Plugin ist kein zertifiziertes Matter-Produkt.

### Einzelne Geräte (Single devices)

Hier stellst du ein einzelnes Gerät anders ein als den Rest:

| Feld | Bedeutung |
| --- | --- |
| Device ID | Kennung des Geräts. Damit klappt die Zuordnung auch nach dem Umbenennen. |
| Device name | Name genau wie in der App. Nicht nötig, wenn du die Device ID einträgst. |
| Shown through | anzeigen über *HomeKit* oder *Matter* (Matter nur für Steckdosen) |
| Shown as | *Switch* (Schalter) oder *Irrigation valve with timer* (Bewässerungsventil mit Timer) |
| Tell when the appliance is running and when it has finished | meldet, wenn das Gerät an einer Steckdose läuft und wenn es fertig ist, siehe [oben](#läuft-das-gerät-oder-ist-es-fertig) |
| Running from (watts) | Grenze in Watt, normalerweise leer lassen |
| Finished after (minutes) | nach so vielen Minuten ohne Verbrauch gilt das Gerät als fertig, voreingestellt sind 5 |
| Switch off the standby after (minutes) | schaltet die Steckdose so lange nach dem Ende des Laufs aus |
| Left on after (minutes) | meldet die Steckdose, wenn sie länger als diese Zeit an ist |
| When it was left on | nur melden oder auch ausschalten |
| Should always run: longest pause (minutes) | meldet, wenn das Gerät länger steht oder die Steckdose aus oder nicht erreichbar ist |
| When it was switched off | nur melden oder die Steckdose auch wieder einschalten |
| Local IP address | feste IP-Adresse des Geräts, nur falls nötig |
| Local key | lokaler Schlüssel, normalerweise leer lassen |

### Experimentelle Geräte

Mit **Experimental device types** zeigt das Plugin auch Ventilatoren, Thermostate, Klimageräte, Luftbefeuchter, Luftentfeuchter, Luftreiniger, Garagentore und Luftqualitätssensoren. Sie sind noch nicht an echten Geräten getestet und deshalb ausgeschaltet. Wird ein Gerät dadurch anders angezeigt, musst du seine Räume und Automationen neu einrichten.

> [!CAUTION]
> Probiere ein Garagentor nur aus, wenn du es dabei **siehst** und niemand darunter steht.

## Sicherheit

- Veröffentliche **niemals** dein Access Secret, dein App-Passwort oder einen lokalen Schlüssel (*Local key*), auch nicht auf Screenshots.
- Die Zugangsdaten stehen in der `config.json` von Homebridge. Gib deine Homebridge-Sicherungen deshalb nicht weiter.
- Entferne aus einem Log vor dem Veröffentlichen auch Geräte- und Benutzer-IDs, Tokens, IP-Adressen und Standortdaten.

## Hilfe bei Problemen

| Log | Was tun |
| --- | --- |
| Anmeldung schlägt fehl (Code 1106) | Stimmen Landesvorwahl, App-Konto, App-Passwort und App? Ist das App-Konto mit dem Projekt verknüpft (**Devices > Link App Account**)? Wenn ja, trenne es dort und verknüpfe es neu. |
| Anmeldung schlägt fehl (Code 1004 oder 2406) | Stimmen Rechenzentrum, Access ID und Access Secret? Bei 2406 auch: Ist das App-Konto verknüpft? |
| Code 1013 | Die Uhr des Homebridge-Rechners geht falsch, zum Beispiel nach einem Stromausfall. Prüfe Datum und Uhrzeit. Das Plugin versucht es von selbst noch einmal. |
| Code 28841002 | Das Testabo ist abgelaufen. Verlängere es auf der Tuya IoT Platform unter **Cloud > Cloud Services > IoT Core**. |
| Code 28841004 | Die Anfragen deines Tuya-Projekts sind für diesen Monat aufgebraucht. Am 1. des nächsten Monats geht es weiter. Prüfe, ob noch andere Programme dasselbe Projekt nutzen. |
| Code 28841105 | Dem Projekt fehlt ein Dienst. Abonniere die drei Dienste aus Schritt 1. |
| „Live updates unavailable“ im Log | Prüfe die drei Dienste. Das Plugin läuft weiter und fragt alle zwei Minuten nach. |
| „Tuya did not give the schema of this device“ im Log | Meist eine kurze Störung bei Tuya. Das Plugin versucht es von selbst noch einmal. |
| Gerät wird lokal nicht gefunden | Ist es im selben Netzwerk? Nutzt Docker den Modus `host`? Über die Cloud funktioniert es trotzdem. |
| Lokale Verbindung bricht ständig ab | Greift noch ein anderes Programm lokal auf das Gerät zu? |
| Neues Zuhause in der App angelegt, Geräte fehlen | Starte Homebridge einmal neu. |
| Etwas anderes | Schalte unter **Advanced** das **Debug logging** ein, starte Homebridge neu und melde den Fehler mit dem Log. |

**Diagnosebericht erstellen**

Wird ein Gerät nicht oder falsch erkannt, hilft ein Diagnosebericht. Er enthält keine Namen, IDs, Messwerte, Passwörter oder Schlüssel und wird nicht automatisch verschickt.

1. Speichere zuerst deine Einstellungen.
2. Tippe oben in den Plugin-Einstellungen auf **Connection check and device diagnostics** und dann auf **Check connection and load devices**.
3. Wähle das Gerät aus und tippe auf **Download diagnostic JSON**.
4. Der Bericht wird auch angezeigt, und du kannst ihn mit **Copy report** kopieren. Das ist auf dem iPhone der einfachste Weg.

**Fehler melden, Geräte bestätigen oder einen Wunsch äußern**

- [Fehler melden](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=bug-report.yml)
- [Gerät wird nicht richtig erkannt](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=device-not-detected.yml)
- [Gerät funktioniert](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=device-works.yml)
- [Wunsch äußern](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=feature-request.yml)

Die Formulare sind auf Englisch, du kannst sie aber **gerne auf Deutsch ausfüllen**. Das Plugin ist ein Hobbyprojekt, deshalb gibt es keine feste Antwortzeit.

## Teststand

| | Stand |
| --- | --- |
| Automatische Tests mit Node.js 22, 24 und 26 | Ja |
| Echte Steckdosen, über HomeKit und über Matter | Ja |
| Echte Temperatur- und Feuchtesensoren | Ja |
| Echte Bewässerungspumpe mit Timer | Ja, auch mit gezogenem Stecker während des Laufs und beim Ausschalten in der App |
| Lokale Verbindung mit Protokoll 3.3 | Ja, an echten Steckdosen, auch nach Stromausfall und mit neuer IP-Adresse |
| Lokale Verbindung mit den Protokollen 3.4 und 3.5 | Nur mit simulierten Geräten |
| Dauerlauf | Stundenlang mit 14 echten Geräten, ohne Fehler im Log |
| Steckdosen, die mitdenken | An echten Steckdosen: läuft und fertig, „Noch an“ mit Ausschalten, Wiedereinschalten, „Steht“ nach dem Ausschalten, Verbrauch eines Tages. Der Rest nur mit simulierten Geräten |
| Start ohne Tuya-Cloud | Nur mit simulierten Geräten |
| Lampen, Vorhänge und die anderen Gerätetypen | Noch nicht an echten Geräten |

Läuft dein Gerät? [Schreib uns, was funktioniert](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=device-works.yml).

Alle technischen Einzelheiten stehen in der [englischen Anleitung](../README.md). Was als Nächstes geplant ist, steht in der [Roadmap](de/Roadmap.md), alle Änderungen im [Changelog](../CHANGELOG.md) (Englisch).

## Projekt unterstützen

Das Plugin ist kostenlos und bleibt es auch. Wenn es dir gefällt, kannst du mir [über PayPal einen Kaffee ausgeben](https://www.paypal.me/2Qt2beStr8). Das ist freiwillig und schaltet nichts frei.

## Hinweise und Lizenz

- Dieses Plugin ist ein unabhängiges Hobbyprojekt. Es ist **kein offizielles Produkt von Tuya, Apple, der Connectivity Standards Alliance oder Homebridge**. Keiner von ihnen ist daran beteiligt oder dafür verantwortlich.
- Alle Produkt- und Firmennamen sind Marken ihrer jeweiligen Inhaber. Sie werden nur genannt, um zu beschreiben, womit das Plugin funktioniert.
- Für die Tuya-Cloud brauchst du ein eigenes Konto. Es gelten die Nutzungsbedingungen von Tuya.
- Die Software wird ohne jede Gewährleistung bereitgestellt, die Nutzung erfolgt auf eigene Gefahr.

Lizenz: [MIT](../LICENSE). Hinweise zu Software anderer Projekte: [NOTICE](../NOTICE). Änderungen: [CHANGELOG](../CHANGELOG.md).
