import { createHash } from 'node:crypto';
import { LICENCE_STATEMENT, parseVersionNo } from './seller-documents';

// The words of the licence statement and its version go together: records of version 1 hold the
// hash of exactly these words. When this fails, give the new words a new version number.

describe('seller documents', () => {
  it('pins the words of licence statement version 1', () => {
    expect(LICENCE_STATEMENT.versionNo).toBe(1);
    expect(createHash('sha256').update(LICENCE_STATEMENT.text, 'utf8').digest('hex')).toBe(
      'edea4b42796f5e3ade2c5af29239dafa3540ae514d441ff7b2cb98b9bc59ee96',
    );
  });

  it.each([1, 7])('reads version %p', (value) => expect(parseVersionNo(value)).toBe(value));
  it.each([0, -1, 1.5, '1', null, undefined, NaN, Infinity, 2 ** 60, {}, [1]])(
    'refuses %p as a version',
    (value) => expect(parseVersionNo(value)).toBeNull(),
  );
});
