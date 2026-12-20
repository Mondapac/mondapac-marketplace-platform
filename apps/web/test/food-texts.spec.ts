import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { FOOD_TEXT_PLACEHOLDERS, foodTextsOf, sayFood } from '../src/product/food-texts.ts';

// The buyer food warning texts an admin may set (Food data › Buyer warning texts, DA4).

describe('food texts', () => {
  it('keeps known texts that keep their placeholder once, and drops anything doubtful', () => {
    expect(
      foodTextsOf({
        match: 'Fine for you: {names}.',
        'cart-count': '{count} items to check.',
        'cart-footer': 'Read the label.',
        unknown: 'Not now {names}.',
        checking: '',
        unconfirmed: 'Not <i>sure</i>.',
        'clash-allergy-contains': 'Contains {names} and {names}.',
        'clash-preference-contains': 7,
        'not-recorded': 'x'.repeat(201),
        constructor: 'x',
        'cart-unknown': 'Check \u202Ethe label.',
        'cart-line-unknown': 'Check\u200Bthe label.',
        'clash-allergy-may-contain': 'May  contain {names}.',
        'not-recorded ': 'x',
        other: 'x',
      }),
    ).toEqual({
      match: 'Fine for you: {names}.',
      'cart-count': '{count} items to check.',
      'cart-footer': 'Read the label.',
    });
    for (const body of [null, 'x', ['match'], undefined]) expect(foodTextsOf(body)).toEqual({});
  });

  it('drops a text with spaces at an end, the word none, or not in NFC', () => {
    for (const text of [' Read it.', 'Read it. ', 'None', 'Cafe\u0301']) {
      expect(foodTextsOf({ 'cart-footer': text }), text).toEqual({});
    }
    expect(foodTextsOf({ 'cart-footer': 'Caf\u00E9 r\u00E8gle.' })).toEqual({
      'cart-footer': 'Caf\u00E9 r\u00E8gle.',
    });
  });

  it('names the same texts and placeholders as the API and the admin page', () => {
    const pairs = (file: string, pattern: RegExp) =>
      [...readFileSync(path.join(__dirname, file), 'utf8').matchAll(pattern)]
        .map((m) => `${m[1]}=${m[2]}`)
        .sort();
    const ours = Object.entries(FOOD_TEXT_PLACEHOLDERS)
      .map(([key, placeholder]) => `${key}=${placeholder === null ? 'null' : placeholder}`)
      .sort();
    const api = readFileSync(
      path.join(__dirname, '../../api/src/modules/settings/domain/definitions.ts'),
      'utf8',
    );
    const block = api.slice(
      api.indexOf('export const FOOD_TEXTS'),
      api.indexOf('export type FoodTextKey'),
    );
    const apiPairs = [...block.matchAll(/^\s+'?([a-z-]+)'?: ('\{[a-z]+\}'|null),/gmu)]
      .map((m) => `${m[1]}=${m[2]!.replace(/'/gu, '')}`)
      .sort();
    expect(apiPairs).toEqual(ours);
    expect(
      pairs(
        '../../admin/src/food-data-settings/types.ts',
        /key: '([a-z-]+)',\s+placeholder: ('\{[a-z]+\}'|null)/gu,
      ).map((pair) => pair.replace(/'/gu, '')),
    ).toEqual(ours);
  });

  it("says the admin's text with its value, or the site's text when none is set", () => {
    const texts = { match: 'Fine: {names}.', 'cart-footer': 'Read it.' } as const;
    expect(sayFood(texts, 'match', () => 'site', 'milk')).toBe('Fine: milk.');
    expect(sayFood(texts, 'cart-footer', () => 'site')).toBe('Read it.');
    expect(sayFood(texts, 'unknown', () => 'site')).toBe('site');
    expect(sayFood(undefined, 'match', () => 'site', 'milk')).toBe('site');
  });

  it("shows the admin the site's own English texts (admin page parity)", () => {
    // The admin page shows each site text in its empty box; it must be the text the site shows.
    const admin = readFileSync(
      path.join(__dirname, '../../admin/src/food-data-settings/types.ts'),
      'utf8',
    );
    const food = messages.product.food;
    const cart = messages.cart.food;
    const site: Record<keyof typeof FOOD_TEXT_PLACEHOLDERS, string> = {
      match: food.match,
      'clash-allergy-contains': food['clash-allergy-contains'],
      'clash-allergy-may-contain': food['clash-allergy-may-contain'],
      'clash-preference-contains': food['clash-preference-contains'],
      'not-recorded': food['match-not-recorded'],
      checking: food['match-checking'],
      unconfirmed: food['match-unconfirmed'],
      unknown: food['match-unknown'],
      // The site's plural form, as the admin sees it with {count}.
      'cart-count': cart['clash-count'].replace(
        /^\{count, plural.*other \{# (.*?)\}\}/u,
        '{count} $1',
      ),
      'cart-footer': cart.footer,
      'cart-unknown': cart.unknown,
      'cart-line-unknown': cart['line-unknown'],
    };
    for (const [key, text] of Object.entries(site)) {
      expect(admin, key).toContain(JSON.stringify(text).slice(1, -1).replace(/\\"/gu, '"'));
    }
  });
});
