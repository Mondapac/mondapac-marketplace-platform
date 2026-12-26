import {
  CHANGE_NOTE_MAX_LENGTH,
  CHANGE_PARTS,
  CHANGE_REASONS,
  parseChangeMarks,
  partChanged,
  sameChangeMarks,
  type AskedDetails,
  type ChangeMark,
} from './changes-request';
import { Temporal } from '@mondapac/shared-kernel';

// The marks a reviewer sends (ADR-0071 decision 1.4): closed lists, plain text, no echo of a value.

const problems = (raw: unknown) => {
  const parsed = parseChangeMarks(raw);
  return parsed.ok ? [] : parsed.error.map(({ path, code }) => [path, code]);
};

describe('parseChangeMarks', () => {
  it('answers the marks in the order of the form, an empty text as none', () => {
    expect(
      parseChangeMarks([
        { part: 'slug', reason: 'not-allowed', note: '  ' },
        { part: 'store-name', reason: 'other', note: ' Use your\r\nown name ' },
      ]),
    ).toEqual({
      ok: true,
      value: [
        { part: 'store-name', reason: 'other', note: 'Use your\nown name' },
        { part: 'slug', reason: 'not-allowed', note: null },
      ],
    });
  });

  it('takes one reason for the business number: no other may hint at another holder', () => {
    for (const reason of CHANGE_REASONS) {
      expect(problems([{ part: 'identifier', reason, note: 'Send us the certificate' }])).toEqual(
        reason === 'not-confirmed' ? [] : [['changes.0.reason', 'enum']],
      );
    }
  });

  it('takes every part once, and 500 characters of text', () => {
    const all = CHANGE_PARTS.map((part) => ({
      part,
      reason: 'not-confirmed',
      note: '\u{1F600}'.repeat(CHANGE_NOTE_MAX_LENGTH),
    }));

    expect(problems(all)).toEqual([]);
    expect(problems([...all, all[0]])).toEqual([['changes', 'length']]);
    expect(
      problems([{ part: 'slug', reason: 'unclear', note: 'x'.repeat(CHANGE_NOTE_MAX_LENGTH + 1) }]),
    ).toEqual([['changes.0.note', 'length']]);
  });

  it.each([
    [undefined, [['changes', 'required']]],
    ['slug', [['changes', 'type']]],
    [[], [['changes', 'length']]],
    [['slug'], [['changes.0', 'type']]],
    [
      [{}],
      [
        ['changes.0.part', 'enum'],
        ['changes.0.reason', 'enum'],
      ],
    ],
    [
      [{ part: 'abn', reason: 'duplicate-abn' }],
      [
        ['changes.0.part', 'enum'],
        ['changes.0.reason', 'enum'],
      ],
    ],
    [[{ part: 'slug', reason: 'other' }], [['changes.0.note', 'required']]],
    [[{ part: 'slug', reason: 'other', note: ' ' }], [['changes.0.note', 'required']]],
    [[{ part: 'slug', reason: 'unclear', note: 5 }], [['changes.0.note', 'type']]],
    [[{ part: 'slug', reason: 'unclear', note: 'a\u0000b' }], [['changes.0.note', 'characters']]],
    [[{ part: 'slug', reason: 'unclear', holder: 'x' }], [['changes.0', 'unknown-field']]],
    [
      [
        { part: 'slug', reason: 'unclear' },
        { part: 'slug', reason: 'incorrect' },
      ],
      [['changes.1.part', 'duplicate']],
    ],
  ])('refuses %j', (raw, expected) => {
    expect(problems(raw)).toEqual(expected);
  });
});

describe('sameChangeMarks', () => {
  it('compares parts, reasons and texts, in any order', () => {
    const slug: ChangeMark = { part: 'slug', reason: 'unclear', note: null };
    const phone: ChangeMark = { part: 'phone', reason: 'incorrect', note: 'Add the area code' };

    expect(sameChangeMarks([slug, phone], [phone, slug])).toBe(true);
    expect(sameChangeMarks([slug, phone], [slug])).toBe(false);
    expect(sameChangeMarks([slug], [{ ...slug, reason: 'incorrect' }])).toBe(false);
    expect(sameChangeMarks([phone], [{ ...phone, note: null }])).toBe(false);
  });
});

describe('partChanged', () => {
  const submitted: AskedDetails = {
    storeName: 'Al Noor',
    businessName: 'Al Noor Pty Ltd',
    phone: '+61730000000',
    contactEmail: null,
    taxRegistration: { registered: true, effectiveFrom: Temporal.PlainDate.from('2024-07-01') },
    address: { line1: '1 George St', postcode: '4000' },
    registeredAddress: null,
    operatingTimezone: 'Australia/Brisbane',
    identifier: '51824753556',
  };
  const SAME = { activity: false, slug: false };
  const changed = (draft: Partial<AskedDetails>, elsewhere = SAME) =>
    CHANGE_PARTS.filter((part) =>
      partChanged(part, submitted, { ...submitted, ...draft }, elsewhere),
    );

  it('answers no for every part of an unchanged draft', () => {
    expect(changed({})).toEqual([]);
    expect(
      changed({
        address: { postcode: '4000', line1: '1 George St', line2: '' },
        taxRegistration: { registered: true, effectiveFrom: Temporal.PlainDate.from('2024-07-01') },
      }),
    ).toEqual([]);
  });

  it.each<[string, Partial<AskedDetails>]>([
    ['store-name', { storeName: 'Noor' }],
    ['business-name', { businessName: 'Noor' }],
    ['phone', { phone: '+61730000001' }],
    ['contact-email', { contactEmail: 'shop@example.com' }],
    ['tax-registration', { taxRegistration: { registered: false, effectiveFrom: null } }],
    ['address', { address: { line1: '2 George St', postcode: '4000' } }],
    ['registered-address', { registeredAddress: { line1: '2 George St', postcode: '4000' } }],
    ['timezone', { operatingTimezone: 'Australia/Lindeman' }],
    ['identifier', { identifier: null }],
  ])('sees a new %s and nothing else', (part, draft) => {
    expect(changed(draft)).toEqual([part]);
  });

  it('takes the activity and the slug from where they are kept', () => {
    expect(changed({}, { activity: true, slug: true })).toEqual(['activity', 'slug']);
  });
});
