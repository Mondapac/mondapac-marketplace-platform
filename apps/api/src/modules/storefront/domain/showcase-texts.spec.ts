import { defaultConfig, SUBTITLE_MAX, TITLE_MAX, type ShowcaseConfig } from './showcases';
import {
  showcaseTextPrefix,
  TRANSLATION_LENGTH_FACTOR,
  translatedShowcaseTexts,
} from './showcase-texts';

const ID = '0190a000-0000-7000-8000-0000000000a1';
const P = showcaseTextPrefix(ID);
const config = (over: Partial<ShowcaseConfig> = {}): ShowcaseConfig => ({
  ...defaultConfig('product'),
  title: 'Weekend deals',
  subtitle: 'Fresh every Friday',
  ...over,
});

describe('translatedShowcaseTexts (showcases phase 2, design v5 section 5)', () => {
  it('serves a long translation up to twice the English limit, and English beyond it', () => {
    const fits = 'ب'.repeat(TITLE_MAX * TRANSLATION_LENGTH_FACTOR);
    expect(translatedShowcaseTexts(ID, config(), 'fa', { [`${P}title`]: fits })?.title).toBe(fits);
    const tooLong = {
      [`${P}title`]: `${fits}ب`,
      [`${P}subtitle`]: 'ب'.repeat(SUBTITLE_MAX * TRANSLATION_LENGTH_FACTOR + 1),
    };
    expect(translatedShowcaseTexts(ID, config(), 'fa', tooLong)).toBeNull();
  });

  it('counts characters, not UTF-16 units', () => {
    const emoji = '🌙'.repeat(TITLE_MAX * TRANSLATION_LENGTH_FACTOR);
    expect(translatedShowcaseTexts(ID, config(), 'fa', { [`${P}title`]: emoji })?.title).toBe(
      emoji,
    );
  });

  it('never serves the translation of a title the admin cleared (automatic again)', () => {
    const texts = { [`${P}title`]: 'پیشنهاد', [`${P}subtitle`]: 'تازه' };
    expect(translatedShowcaseTexts(ID, config({ title: null }), 'fa', texts)).toEqual({
      language: 'fa',
      subtitle: 'تازه',
    });
    expect(
      translatedShowcaseTexts(ID, config({ title: null, subtitle: null }), 'fa', texts),
    ).toBeNull();
  });
});
