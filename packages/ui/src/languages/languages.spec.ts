import { describe, expect, it } from 'vitest';
import { PLATFORM_LANGUAGES, platformLanguage } from './index.ts';

describe('platform languages', () => {
  it('lists English first and answers an entry by its bare code', () => {
    expect(PLATFORM_LANGUAGES[0]?.code).toBe('en');
    expect(PLATFORM_LANGUAGES).toHaveLength(13);
    expect(platformLanguage('fil')).toMatchObject({ englishName: 'Filipino', direction: 'ltr' });
    expect(platformLanguage('zh')?.htmlLang).toBe('zh-Hans');
  });

  it('answers null for a code it does not list, and for what is not a code', () => {
    for (const value of ['tl', 'zh-Hans', '', 'constructor', undefined, null, 7])
      expect(platformLanguage(value)).toBeNull();
  });
});
