/** True for the unit of a data point that counts in Fahrenheit. Tuya writes it as "℉", "°F" or "F". */
export function isFahrenheit(unit: unknown): boolean {
  return typeof unit === 'string' && /^(℉|°?\s?f)$/i.test(unit.trim());
}

/** HomeKit always counts in Celsius. The Home app shows the unit that the user has chosen. */
export function toCelsius(fahrenheit: number): number {
  return Math.round(((fahrenheit - 32) / 1.8) * 10) / 10;
}

export function toFahrenheit(celsius: number): number {
  return celsius * 1.8 + 32;
}
