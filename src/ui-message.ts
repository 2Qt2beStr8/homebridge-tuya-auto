import type { Language } from './language.js';
import { cloudHint } from './tuya/api.js';

const UNKNOWN_CODE_HINT = 'Check the account and project settings.';
const NO_ANSWER_HINT = 'No usable answer from the Tuya Cloud. Check the internet connection of Homebridge and the data center, then try again.';

/** The hints of the log in German, for the settings page. */
export const GERMAN_HINTS: Record<number, string> = {
  1004: 'Rechenzentrum, Access ID und Access Secret prüfen.',
  1013: 'Die Uhr des Computers, auf dem Homebridge läuft, geht wahrscheinlich falsch. Datum, Uhrzeit und Zeitabgleich prüfen.',
  1106: 'Ländervorwahl, App-Konto, Passwort und App prüfen. Das App-Konto muss mit dem Cloud-Projekt verknüpft sein. Ist es das, im Cloud-Projekt die Verknüpfung lösen (Devices > Link App Account) und neu verknüpfen. Ein Projekt von vor Mai 2021 muss durch ein neues ersetzt werden.',
  1114: 'Rechenzentrum, Access ID und Access Secret prüfen.',
  2401: 'Benutzername oder Passwort ist falsch.',
  2406: 'Falsches Rechenzentrum, oder das App-Konto ist nicht mit dem Cloud-Projekt verknüpft.',
  28841002: 'Das Abo des Cloud-Projekts ist abgelaufen. Den Testzeitraum auf der Tuya IoT Platform unter Cloud > Cloud Services > IoT Core verlängern.',
  28841004: 'Die monatlichen Anfragen der Testversion sind aufgebraucht. Am ersten Tag des nächsten Monats beginnt es neu.',
  28841105: 'Das Cloud-Projekt darf diese Schnittstelle nicht nutzen. Auf der Tuya IoT Platform IoT Core, Authorization Token Management und Device Status Notification abonnieren und freigeben.',
};

/**
 * Text for the settings page when Tuya refuses the login or the device list.
 * It names the code and says what to do, the same help as the log. It never contains credentials.
 */
export function cloudFailureMessage(step: 'login' | 'devices', code: number, language: Language = 'en'): string {
  if (language === 'de') {
    const what = step === 'login' ? 'Anmeldung bei der Tuya Cloud fehlgeschlagen' : 'Die Tuya Cloud hat die Geräteliste nicht geliefert';
    const hint = GERMAN_HINTS[code] ?? (code === -1
      ? 'Keine brauchbare Antwort der Tuya Cloud. Internetverbindung von Homebridge und Rechenzentrum prüfen, dann erneut versuchen.'
      : 'Konto- und Projekteinstellungen prüfen.');
    return `${what} (Code ${code}). ${hint}`;
  }
  const what = step === 'login' ? 'Tuya Cloud login failed' : 'Tuya Cloud did not give the device list';
  const hint = cloudHint(code) ?? (code === -1 ? NO_ANSWER_HINT : UNKNOWN_CODE_HINT);
  return `${what} (code ${code}). ${hint}`;
}

/** Text for the settings page after a successful connection. An empty list is the usual sign of an app account that is not linked to the cloud project. */
export function connectedMessage(deviceCount: number, language: Language = 'en'): string {
  if (deviceCount === 0) {
    return language === 'de'
      ? 'Mit der Tuya Cloud verbunden, aber sie listet keine Geräte. Prüfen, ob das App-Konto, dem die Geräte gehören, mit dem Cloud-Projekt verknüpft ist (Devices > Link App Account) und ob das Rechenzentrum das des Projekts ist.'
      : 'Connected to the Tuya Cloud, but it lists no devices. Check that the app account that owns the devices is linked to the cloud project (Devices > Link App Account) and that the data center is the one of the project.';
  }
  return language === 'de'
    ? `Mit der Tuya Cloud verbunden. ${deviceCount} ${deviceCount === 1 ? 'Gerät' : 'Geräte'} gefunden. Wähle eines, um seinen Bericht zu erstellen.`
    : `Connected to the Tuya Cloud. ${deviceCount} device(s) found. Choose one to create its report.`;
}
