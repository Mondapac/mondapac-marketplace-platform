import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import type { FOOD_TEXT_PLACEHOLDERS } from '../src/product/food-texts.ts';
import { foodTextsOf, sayFood } from '../src/product/food-texts.ts';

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
        other: 'x',
      }),
    ).toEqual({
      match: 'Fine for you: {names}.',
      'cart-count': '{count} items to check.',
      'cart-footer': 'Read the label.',
    });
    for (const body of [null, 'x', ['match'], undefined]) expect(foodTextsOf(body)).toEqual({});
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
