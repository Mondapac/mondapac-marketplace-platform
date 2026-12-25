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
});
