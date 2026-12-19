import { checkAreaDraft, holdsAll, parseAreaForm } from './area-draft';
import type { ServiceAreaRules } from '../ports/service-area-rules';

// The pure checks of the area form (ADR-0060 decision 5, phase 3).

const rules: ServiceAreaRules = {
  postcodePattern: /^[0-9]{4}$/u,
  regions: new Map<string, readonly (readonly [string, string])[]>([
    [
      'QLD',
      [
        ['4000', '4999'],
        ['9000', '9999'],
      ],
    ],
    [
      'NSW',
      [
        ['2000', '2599'],
        ['2619', '2899'],
      ],
    ],
    ['OPEN', []],
  ]),
};
const area = (code: string, postcodes: string[], archived = false) => ({
  code,
  names: { en: code },
  region: null,
  sellerOnboardingEnabled: false,
  deliveryEnabled: false,
  version: 1,
  archived,
  postcodes,
});

describe('checkAreaDraft', () => {
  it('merges repeated and overlapping entries of one list and counts their postcodes', () => {
    expect(checkAreaDraft(['4000-4010', '4005-4020', '4005', ' 4100 '], 'QLD', rules, [])).toEqual({
      entries: ['4000-4020', '4100'],
      postcodeCount: 22,
      problems: [],
    });
  });

  it('refuses a range that crosses a gap between two ranges of the region', () => {
    expect(checkAreaDraft(['2590-2620'], 'NSW', rules, []).problems).toEqual([
      { entry: '2590-2620', code: 'region' },
    ]);
    expect(checkAreaDraft(['2620-2700'], 'NSW', rules, []).problems).toEqual([]);
    expect(checkAreaDraft(['0800'], 'OPEN', rules, []).problems).toEqual([]);
  });

  it('names the area that holds a postcode and ignores archived areas', () => {
    const others = [area('north', ['4100-4120']), area('old', ['4200'], true)];
    expect(checkAreaDraft(['4110', '4200'], null, rules, others)).toEqual({
      entries: ['4200'],
      postcodeCount: 1,
      problems: [{ entry: '4110', code: 'taken', area: 'north' }],
    });
  });

  it('refuses letters and wrong lengths by the pattern, and broken ranges as invalid', () => {
    expect(
      checkAreaDraft(['A100', '40000', '4100-4000', '41-4100'], null, rules, []).problems,
    ).toEqual([
      { entry: 'A100', code: 'pattern' },
      { entry: '40000', code: 'pattern' },
      { entry: '4100-4000', code: 'invalid' },
      { entry: '41-4100', code: 'invalid' },
    ]);
  });
});

describe('holdsAll', () => {
  it('is true when every postcode stays, however the list is written', () => {
    expect(holdsAll(['4000-4010', '4020'], ['4000-4005', '4006-4030'])).toBe(true);
    expect(holdsAll(['SW1A1AA'], ['SW1A1AA', '4000'])).toBe(true);
  });

  it('is false when one postcode is dropped', () => {
    expect(holdsAll(['4000-4010'], ['4000-4004', '4006-4010'])).toBe(false);
    expect(holdsAll(['SW1A1AA'], ['4000'])).toBe(false);
    expect(holdsAll(['0800'], ['800'])).toBe(false);
  });
});

describe('parseAreaForm', () => {
  const regions = new Map([['QLD', []]]);
  const form = (patch: Record<string, unknown>) =>
    parseAreaForm(
      { name: 'Gold Coast', region: 'QLD', postcodes: ['4208-4230'], ...patch },
      [],
      regions,
    );

  it('refuses a zero-width joiner in the name, keeps one in a Persian note', () => {
    expect(form({ name: 'Gold\u200DCoast' }).fields).toEqual([{ path: 'name', code: 'format' }]);
    const note = 'منطقه\u200Cهای تازه';
    expect(form({ note }).fields).toEqual([]);
    expect(form({ note }).form?.note).toBe(note);
  });

  it('takes a plain name and note', () => {
    const parsed = form({ note: 'Launch area' });
    expect(parsed.fields).toEqual([]);
    expect(parsed.form?.note).toBe('Launch area');
  });

  it.each([
    ['a bidi override', 'Gold\u202ECoast'],
    ['a line separator', 'Gold\u2028Coast'],
    ['a paragraph separator', 'Gold\u2029Coast'],
    ['a control character', 'Gold\u0007Coast'],
  ])('refuses %s in the name and in the note', (_label, text) => {
    expect(form({ name: text }).fields).toEqual([{ path: 'name', code: 'format' }]);
    expect(form({ note: text }).fields).toEqual([{ path: 'note', code: 'format' }]);
  });
});
