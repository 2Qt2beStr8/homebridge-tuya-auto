import { digits } from './language.js';
import type { Language } from './language.js';
import type { Run } from './run-meter.js';

export interface EnergyPrice {
  /** Price of one kilowatt hour. */
  perKwh: number;
  currency: string;
}

const DEFAULT_CURRENCY = 'EUR';
const MAX_CURRENCY_LENGTH = 8;
/** In these currencies a kilowatt hour costs far less than this. In others, such as yen or forint, a high number is normal. */
const HIGH_PRICE = 2;
const STRONG_CURRENCIES = new Set(['EUR', 'EURO', '€', 'USD', '$', 'GBP', '£', 'CHF']);

/** The price from the settings. Undefined if none is set or it makes no sense. */
export function readPrice(price: unknown, currency: unknown): EnergyPrice | undefined {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return undefined;
  }
  const own = typeof currency === 'string' ? currency.trim().slice(0, MAX_CURRENCY_LENGTH) : '';
  return { perKwh: price, currency: own === '' ? DEFAULT_CURRENCY : own };
}

/** Told if the price looks as if it was entered in cents. */
export function priceHint(price: EnergyPrice | undefined, language: Language = 'en'): string | undefined {
  if (!price || price.perKwh < HIGH_PRICE || !STRONG_CURRENCIES.has(price.currency.toUpperCase())) {
    return undefined;
  }
  if (language === 'de') {
    return `Der Preis von ${String(price.perKwh).replace('.', ',')} ${price.currency} je kWh ist sehr hoch. Wurde er in Cent eingetragen? 30 Cent sind 0,30.`;
  }
  return `The price of ${price.perKwh} ${price.currency} per kWh is very high. Was it entered in cents? 30 cents are 0.30.`;
}

export function energyText(wattHours: number, language: Language = 'en'): string {
  return wattHours < 99.95 ? `${digits(wattHours, 1, language)} Wh` : `${digits(wattHours / 1000, 2, language)} kWh`;
}

export function costText(wattHours: number, price: EnergyPrice | undefined, language: Language = 'en'): string | undefined {
  if (!price) {
    return undefined;
  }
  const cost = (wattHours / 1000) * price.perKwh;
  if (cost === 0) {
    return `${digits(0, 2, language)} ${price.currency}`;
  }
  const less = language === 'de' ? 'weniger als' : 'less than';
  return cost < 0.01 ? `${less} ${digits(0.01, 2, language)} ${price.currency}` : `${digits(cost, 2, language)} ${price.currency}`;
}

export function durationText(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / 60);
  const rest = minutes % 60;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${rest === 0 ? '' : ` ${rest} min`}`;
}

/** The energy of a run, with a word about how exact it is. */
export function amountText(run: Run, language: Language = 'en'): string {
  const [atLeast, about] = language === 'de' ? ['mindestens ', 'etwa '] : ['at least ', 'about '];
  const word = !run.complete ? atLeast : run.estimate ? about : '';
  return `${word}${energyText(run.wattHours, language)}`;
}

/** The sentence about a run for the log. */
export function runSentence(run: Run, price: EnergyPrice | undefined): string {
  const cost = costText(run.wattHours, price);
  const hints = [
    ...(run.complete ? [] : [' The power was not known all the time.']),
    ...(run.estimate ? [' The readings came from the cloud. With the local connection they are more exact.'] : []),
  ];
  return `It ran for ${durationText(run.ms)} and used ${amountText(run)}${cost === undefined ? '' : ` (${cost})`}.${hints.join('')}`;
}
