/** Languages of the settings page. The log stays English. */
export type Language = 'en' | 'de';

export function readLanguage(value: unknown): Language {
  return value === 'de' ? 'de' : 'en';
}

/** A number with a fixed number of digits, in German with a comma. */
export function digits(value: number, count: number, language: Language): string {
  const text = value.toFixed(count);
  return language === 'de' ? text.replace('.', ',') : text;
}
