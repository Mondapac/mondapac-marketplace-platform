import { describe, expect, it } from 'vitest';
import { attributeText } from '../catalog/version-review/diff.ts';
import { sizeText } from '../certificates/file-size.ts';
import { percentOfBps } from '../sellers/overview/overview-model.ts';
import { countText } from '../system-requests/types.ts';
import { describeOptions } from '../variants/types.ts';
import { partsText } from './intl.ts';
import { nameIn } from './localized.ts';

// The catalogue, certificates and sellers of the admin panel in another language
// (docs/modules/languages/notes.md, "part 2"). U+2066 to U+2068 open an island (U+2067 in the page's own direction),
// U+2069 closes it.
const island = (text: string) => `\u2068${text}\u2069`;

describe('a name typed per language', () => {
  const names = { de: 'Fest', en: 'Eid', fa: 'عید', ms: 'Raya' };

  it('is read in the language of the page, else in English', () => {
    expect(nameIn(names, 'fa', names.ms)).toBe('عید');
    expect(nameIn(names, 'de-AT', names.ms)).toBe('Fest');
    expect(nameIn(names, 'en-AU', names.ms)).toBe('Eid');
    expect(nameIn(names, 'ja', names.ms)).toBe('Eid');
  });

  it("falls to the Market's default language before any other", () => {
    expect(nameIn({ de: 'Fest', ms: 'Raya' }, 'en-AU', 'Raya')).toBe('Raya');
    expect(nameIn({ de: 'Fest' }, 'en-AU', undefined)).toBe('Fest');
    expect(nameIn({}, 'en-AU', undefined)).toBeUndefined();
  });

  it('of an attribute value falls to English too', () => {
    expect(attributeText({ en: 'Long', ar: 'طويل' }, 'fa')).toBe('Long');
    expect(attributeText({ en: 'Long', ar: 'طويل' }, 'ar')).toBe('طويل');
  });
});

describe('facts put into one line', () => {
  const options = [
    { attributeName: 'Size', optionLabel: '5 kg' },
    { attributeName: 'Colour', optionLabel: 'Red' },
  ] as unknown as Parameters<typeof describeOptions>[0];

  it('read as before in English', () => {
    expect(partsText(['White', '1 kg'], 'en-AU')).toBe('White · 1 kg');
    expect(describeOptions(options, 'en-AU')).toBe('Size: 5 kg, Colour: Red');
  });

  it('keep their own direction each on a right-to-left page', () => {
    expect(partsText(['White', '1 kg'], 'fa')).toBe(
      `\u2067${island('White')} · ${island('1 kg')}\u2069`,
    );
    expect(describeOptions(options, 'fa')).toContain(
      `\u2067${island('Size')}: ${island('5 kg')}\u2069`,
    );
  });
});

describe('numbers with a unit or a sign', () => {
  it('follow the one number format of the panels', () => {
    expect(sizeText(100, 'en-AU')).toBe('1 KB');
    expect(sizeText(412 * 1024, 'en-AU')).toBe('412 KB');
    expect(sizeText(2 * 1024 * 1024, 'en-AU')).toBe('2.0 MB');
    expect(sizeText(1.25 * 1024 * 1024, 'de')).toBe('1.3 MB');
    expect(sizeText(1024, 'fa')).toBe(island('1 KB'));
    expect(percentOfBps(1250, 'en-AU')).toBe('12.5%');
    expect(percentOfBps(1250, 'de')).toBe('12.5%');
  });

  it('keep the plus of a capped count on its right', () => {
    const plain = (value: number) => String(value);
    expect(countText(10_000, plain, 'en-AU')).toBe('10000+');
    expect(countText(10_000, plain, 'fa')).toBe('\u206610000+\u2069');
  });
});
