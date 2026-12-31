import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function german(): Record<string, string> {
  const window: { TUYA_AUTO_DE?: Record<string, string> } = {};
  runInNewContext(read('homebridge-ui/public/de.js'), { window });
  return window.TUYA_AUTO_DE ?? {};
}

function formTexts(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) formTexts(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (['title', 'description', 'placeholder', 'buttonText', 'headerDisplay'].includes(key) && typeof item === 'string') found.push(item);
      else formTexts(item, found);
    }
  }
  return found;
}

void test('every text of the form has a German one', () => {
  const texts = german();
  assert.deepEqual(formTexts(JSON.parse(read('config.schema.json'))).filter(text => !texts[text]), []);
});

void test('every text of the settings page has a German one', () => {
  const texts = german();
  const page = read('homebridge-ui/public/index.html');
  const list = read('homebridge-ui/public/devices.js');
  // The list of the single devices: texts in t(), titles of the parts and of the part of the form that it changes.
  const listTexts = [...list.matchAll(/\bt\('((?:[^'\\]|\\.)*)'|(?:title|description): '((?:[^'\\]|\\.)*)'|&& t\('([^']+)'\)/g)].flatMap(match => [match[1], match[2], match[3]]);
  const literals = [...page.matchAll(/\bt\((?:(?:empty|copied|devices\.length === 0) \? )?'((?:[^'\\]|\\.)*)'(?: : '((?:[^'\\]|\\.)*)')?/g)].flatMap(match => [match[1], match[2]]);
  const markup = [...page.slice(0, page.indexOf('<script')).matchAll(/<(?:strong|p|button|option)\b[^>]*>([^<]+)</g)].map(match => match[1]?.trim());
  const all = [...literals, ...listTexts, ...markup].filter((text): text is string => Boolean(text));
  assert.ok(all.length > 25, 'the texts were found');
  assert.deepEqual(all.filter(text => !texts[text]), []);
});

void test('no German text is left over', () => {
  const used = read('homebridge-ui/public/index.html') + read('homebridge-ui/public/devices.js') + formTexts(JSON.parse(read('config.schema.json'))).join('\n');
  assert.deepEqual(Object.keys(german()).filter(key => !used.includes(key)), []);
});
