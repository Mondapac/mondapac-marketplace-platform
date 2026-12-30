import {
  BUILT_IN_PALETTES,
  CORNER_RADII,
  DEFAULT_LOOK,
  contrast,
  changedSections,
  failingRoles,
  isHexColour,
  normalisePaletteName,
  offeredLanguages,
} from './appearance-look';

describe('appearance look domain', () => {
  it('measures contrast like WCAG', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrast('#767676', '#ffffff')).toBeGreaterThan(4.5);
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.6);
  });

  it('accepts only #rrggbb colours', () => {
    expect(isHexColour('#0E5A57')).toBe(true);
    for (const bad of ['#fff', '0e5a57', '#0e5a5', 'red', 'rgb(0,0,0)', '#0e5a57;x', 7, null]) {
      expect(isHexColour(bad)).toBe(false);
    }
  });

  it('keeps the shipped palettes locked and Soft equal to the code values today', () => {
    expect(BUILT_IN_PALETTES.map((p) => p.code)).toEqual(['B', 'A', 'C', 'D']);
    expect(CORNER_RADII.soft).toEqual({ card: 5, tile: 14, hero: 18 });
    expect(DEFAULT_LOOK.defaultPalette).toBe('B');
    expect(DEFAULT_LOOK.buyerPalettes).toEqual(['B', 'A', 'C', 'D']);
  });

  it('flags every colour pair that is hard to read', () => {
    const readable = {
      primary: '#0e5a57',
      secondary: '#237a72',
      highlight: '#f2a93b',
      tint: '#dceae6',
      text: '#14211f',
      muted: '#52615e',
      onAccent: 'text',
    } as const;
    expect(failingRoles(readable)).toEqual([]);
    expect(failingRoles({ ...readable, primary: '#f2a93b' })).toEqual(['primary']);
    expect(failingRoles({ ...readable, secondary: '#aaaaaa' })).toEqual(['secondary']);
    expect(failingRoles({ ...readable, highlight: '#14211f' })).toEqual(['highlight']);
    // Text colour also fills on-accent here, so Highlight fails with it.
    expect(failingRoles({ ...readable, text: '#777777' })).toEqual(['highlight', 'text']);
    expect(failingRoles({ ...readable, muted: '#bbbbbb' })).toEqual(['muted']);
    expect(failingRoles({ ...readable, onAccent: 'white' })).toEqual(['highlight']);
  });

  it('trims palette names and refuses empty, long and control-character ones', () => {
    expect(normalisePaletteName('  Ramadan  ')).toBe('Ramadan');
    expect(normalisePaletteName('   ')).toBe(false);
    expect(normalisePaletteName('x'.repeat(41))).toBe(false);
    expect(normalisePaletteName('a\u0000b')).toBe(false);
  });

  it('names the sections that changed', () => {
    expect(changedSections(DEFAULT_LOOK, DEFAULT_LOOK)).toEqual([]);
    expect(
      changedSections(DEFAULT_LOOK, { ...DEFAULT_LOOK, corners: 'round', buyerChoice: false }),
    ).toEqual(['colours', 'shape']);
    expect(changedSections(DEFAULT_LOOK, { ...DEFAULT_LOOK, languagePicker: false })).toEqual([
      'header',
    ]);
    expect(changedSections(DEFAULT_LOOK, { ...DEFAULT_LOOK, pickerLanguages: ['fa'] })).toEqual([
      'header',
    ]);
  });

  it('offers the default language and the ticked ones that are published, or no picker', () => {
    const on = { languagePicker: true, pickerLanguages: ['ar', 'de', 'fa'] };
    expect(offeredLanguages(on, ['en', 'fa', 'ar', 'zh'])).toEqual(['en', 'fa', 'ar']);
    expect(offeredLanguages(on, ['ja', 'en', 'fa'])).toEqual(['ja', 'fa']);
    expect(offeredLanguages({ ...on, languagePicker: false }, ['en', 'fa'])).toEqual([]);
    expect(offeredLanguages(on, ['en'])).toEqual([]);
    expect(offeredLanguages({ ...on, pickerLanguages: [] }, ['en', 'fa'])).toEqual([]);
    expect(offeredLanguages(DEFAULT_LOOK, ['en'])).toEqual([]);
  });

  it('offers the starting languages that are published until an admin saves a look', () => {
    const published = ['en', 'ar', 'el', 'fa', 'hi', 'zh'];
    expect(offeredLanguages(DEFAULT_LOOK, published)).toEqual(['en', 'ar', 'fa', 'hi', 'zh']);
  });
});
