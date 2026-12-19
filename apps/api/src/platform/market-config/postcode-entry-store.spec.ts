import { parsePostcodeEntry, postcodeEntryText, storableEntries } from './postcode-entry';

// The text form of a postcode entry and the entries of one area as the ServiceArea store keeps
// them (ADR-0060 decision 5: no postcode twice, also inside one area).

describe('postcodeEntryText', () => {
  it.each(['4000', '4000-4179', '0800', '0800-0899', 'SW1A1AA'])(
    'writes %s back as it reads',
    (text) => {
      expect(postcodeEntryText(parsePostcodeEntry(text))).toBe(text);
    },
  );

  it('normalises an exact postcode and a single-value range', () => {
    expect(postcodeEntryText(parsePostcodeEntry('sw1a 1aa'))).toBe('SW1A1AA');
    expect(postcodeEntryText(parsePostcodeEntry('4205-4205'))).toBe('4205');
  });
});

describe('storableEntries', () => {
  const texts = (entries: readonly string[]) => storableEntries(entries).map(postcodeEntryText);

  it('keeps separate entries as they are', () => {
    expect(texts(['4000-4179', '4205-4207', 'AB1'])).toEqual(['4000-4179', '4205-4207', 'AB1']);
  });

  it('merges overlapping ranges of one length and drops a repeated exact postcode', () => {
    expect(texts(['4000-4010', '4100', '4005-4020', '4010', 'AB1', 'ab1'])).toEqual([
      '4100',
      '4000-4020',
      'AB1',
    ]);
  });

  it('keeps lengths apart: "0800" is not "800"', () => {
    expect(texts(['0800', '800'])).toEqual(['0800', '800']);
  });
});
