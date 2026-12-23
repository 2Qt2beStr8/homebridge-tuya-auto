import { cloudHint } from './tuya/api.js';

const UNKNOWN_CODE_HINT = 'Check the account and project settings.';
const NO_ANSWER_HINT = 'No usable answer from the Tuya Cloud. Check the internet connection of Homebridge and the data center, then try again.';

/**
 * Text for the settings page when Tuya refuses the login or the device list.
 * It names the code and says what to do, the same help as the log. It never contains credentials.
 */
export function cloudFailureMessage(step: 'login' | 'devices', code: number): string {
  const what = step === 'login' ? 'Tuya Cloud login failed' : 'Tuya Cloud did not give the device list';
  const hint = cloudHint(code) ?? (code === -1 ? NO_ANSWER_HINT : UNKNOWN_CODE_HINT);
  return `${what} (code ${code}). ${hint}`;
}

/** Text for the settings page after a successful connection. An empty list is the usual sign of an app account that is not linked to the cloud project. */
export function connectedMessage(deviceCount: number): string {
  if (deviceCount === 0) {
    return 'Connected to the Tuya Cloud, but it lists no devices. Check that the app account that owns the devices is linked to the cloud project (Devices > Link App Account) and that the data center is the one of the project.';
  }
  return `Connected to the Tuya Cloud. ${deviceCount} device(s) found. Choose one to create its report.`;
}
