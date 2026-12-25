import { HUMAN_ONLY_KEYS, isHumanOnlyKey } from './human-only';
import { MANIFEST } from './manifest.source-tree';

describe('isHumanOnlyKey', () => {
  it('covers every key below a prefix, and only the key itself for a single one', () => {
    expect(isHumanOnlyKey('legal.privacy.p1.title')).toBe(true);
    expect(isHumanOnlyKey('legalities')).toBe(false);
    expect(isHumanOnlyKey('seller.certificate')).toBe(true);
    expect(isHumanOnlyKey('seller.certificates')).toBe(false);
  });

  it('names only keys that exist (legal pages are synced from their published page)', () => {
    const keys = MANIFEST.keys.map(({ key }) => key);
    const gone = HUMAN_ONLY_KEYS.filter(
      (entry) =>
        entry !== 'legal.' &&
        !keys.some((key) => key === entry || (entry.endsWith('.') && key.startsWith(entry))),
    );
    expect(gone).toEqual([]);
  });

  it('has every certificate badge and declaration of the site; add a new one to the list', () => {
    const badges = MANIFEST.keys
      .filter(({ kind }) => kind !== 'admin')
      .map(({ key }) => key)
      .filter((key) => /^[a-z-]+\.(?:certificate|declared)-|\.certified$/u.test(key));
    expect(badges.length).toBeGreaterThan(10);
    expect(badges.filter((key) => !isHumanOnlyKey(key))).toEqual([]);
  });

  it('has every text in which a user agrees to the terms', () => {
    const agrees = MANIFEST.keys.filter(
      ({ kind, english }) => kind !== 'admin' && /you agree to the <terms>/u.test(english),
    );
    expect(agrees.length).toBeGreaterThan(4);
    expect(agrees.filter(({ key }) => !isHumanOnlyKey(key))).toEqual([]);
  });
});
