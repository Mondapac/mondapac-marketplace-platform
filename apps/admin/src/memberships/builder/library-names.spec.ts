import { createTranslator } from 'next-intl';
import { expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { LIBRARY } from '../../../test/membership-builder-data.ts';
import { libraryIn } from './library-names.ts';

const names = createTranslator({
  locale: 'en-AU',
  messages,
  namespace: 'memberships.builder.library-names',
});
const textOf = (key: string): string | null =>
  names.has(key as never) ? names(key as never) : null;

it('has the name of every piece and field of the library, as the API says it in English', () => {
  const asked: string[] = [];
  const read = (key: string) => {
    asked.push(key);
    return textOf(key);
  };
  expect(libraryIn(LIBRARY, 'de', read)).toEqual(LIBRARY);
  expect(asked.filter((key) => textOf(key) === null)).toEqual([]);
});

it('leaves the English panel with the names of the API, and a new piece with its own', () => {
  expect(libraryIn(LIBRARY, 'en-AU', () => 'other')).toBe(LIBRARY);
  expect(libraryIn(LIBRARY, 'fa', () => null)).toEqual(LIBRARY);
  expect(libraryIn(LIBRARY, 'fa', (key) => key).benefits[0]?.label).toBe(
    `${LIBRARY.benefits[0]?.key}.name`,
  );
});
