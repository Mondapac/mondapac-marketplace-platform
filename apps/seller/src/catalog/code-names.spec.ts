import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTranslator } from 'next-intl';
import { expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { conditionName, typeName } from './code-names.ts';

const translator = (own: object = messages) =>
  createTranslator({ locale: 'en-AU', messages: own as Record<string, never> });

it('has a text for every condition and product type of the Market', () => {
  const file = path.resolve(import.meta.dirname, '../../../../config/markets/AU.json');
  const { catalog } = JSON.parse(readFileSync(file, 'utf8')) as {
    catalog: { conditions: string[]; productTypes: string[] };
  };
  expect(catalog.conditions.length * catalog.productTypes.length).toBeGreaterThan(0);
  expect(Object.keys(messages.catalog['condition-name'])).toEqual(
    expect.arrayContaining(catalog.conditions),
  );
  expect(Object.keys(messages.catalog['type-name'])).toEqual(
    expect.arrayContaining(catalog.productTypes),
  );
});

it('names them in the panel’s language, and spells out a code without a text', () => {
  const t = translator({
    catalog: { 'condition-name': { new: 'نو' }, 'type-name': { simple: 'ساده' } },
  });
  expect(conditionName(t, 'new')).toBe('نو');
  expect(typeName(t, 'simple')).toBe('ساده');
  expect(conditionName(t, 'open-box')).toBe('Open box');
  expect(typeName(translator(), 'dry_goods')).toBe('Dry goods');
});
