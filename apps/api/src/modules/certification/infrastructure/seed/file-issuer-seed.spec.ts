import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SeededIssuerList } from '../../application/ports/issuer-seed';
import { assertIssuerSeed, CertificationIssuerSeedError } from './checked-in-issuer-seed';
import { IssuerSeedFileError, loadFileIssuerSeeds } from './file-issuer-seed';

const source = {
  publisher: 'P',
  title: 'T',
  url: 'https://example.org/list',
  purpose: 'export',
  currentAsOf: '2026-10-01',
  readOn: '2026-12-24',
};
const issuer = { key: 'one', displayName: 'Issuer One', locality: 'Somewhere' };
const list = (over: Record<string, unknown> = {}) => ({
  typeCode: 'qorvane',
  source,
  issuers: [issuer],
  ...over,
});

function dirWith(name: string, body: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'issuer-seed-'));
  writeFileSync(path.join(dir, name), JSON.stringify(body));
  return dir;
}

describe('loadFileIssuerSeeds', () => {
  it('reads a well-formed file, without the locality and the source', () => {
    expect(loadFileIssuerSeeds(dirWith('QQ.json', { market: 'QQ', lists: [list()] }))).toEqual({
      QQ: [{ typeCode: 'qorvane', issuers: [{ key: 'one', displayName: 'Issuer One' }] }],
    });
  });

  it('answers an empty set for a missing folder', () => {
    expect(loadFileIssuerSeeds(path.join(tmpdir(), 'no-such-issuer-seed-dir'))).toEqual({});
  });

  it.each([
    ['a file named for another Market', { market: 'RR', lists: [] }],
    ['a list without a source', { market: 'QQ', lists: [list({ source: undefined })] }],
    [
      'a list for another purpose than the note in the panel says',
      { market: 'QQ', lists: [list({ source: { ...source, purpose: 'domestic' } })] },
    ],
    [
      'an issuer that names a state',
      { market: 'QQ', lists: [list({ issuers: [{ ...issuer, state: 'active' }] })] },
    ],
  ])('refuses %s', (_what, body) => {
    expect(() => loadFileIssuerSeeds(dirWith('QQ.json', body))).toThrow(IssuerSeedFileError);
  });

  it('reads the checked-in lists: 18 halal and 4 organic issuers for AU', () => {
    const { AU } = loadFileIssuerSeeds();
    expect(() => assertIssuerSeed(AU!)).not.toThrow();
    expect(AU!.map((l) => [l.typeCode, l.issuers.length])).toEqual([
      ['halal', 18],
      ['organic', 4],
    ]);
  });

  it('leaves out NASAA, which stopped certifying for the organic standard on 26 June 2025', () => {
    const names = loadFileIssuerSeeds().AU!.flatMap((l) => l.issuers.map((i) => i.displayName));
    expect(names.filter((name) => /nasaa/i.test(name))).toEqual([]);
  });
});

describe('assertIssuerSeed', () => {
  const one = { key: 'one', displayName: 'Issuer One' };
  const of = (...issuers: SeededIssuerList['issuers']) => [{ typeCode: 'qorvane', issuers }];

  it.each([
    ['a bad type code', [{ typeCode: 'Bad Code', issuers: [one] }]],
    ['two lists of one type', [...of(one), ...of({ key: 'two', displayName: 'Issuer Two' })]],
    ['a bad key', of({ ...one, key: 'Not A Key' })],
    ['a key listed twice', of(one, { key: 'one', displayName: 'Issuer Two' })],
    ['two names a seller cannot tell apart', of(one, { key: 'two', displayName: 'ISSUER  one' })],
    ['a name with outer spaces', of({ ...one, displayName: ' Issuer One' })],
    ['a name with markup', of({ ...one, displayName: '<b>Issuer</b>' })],
  ])('refuses %s', (_what, lists) => {
    expect(() => assertIssuerSeed(lists)).toThrow(CertificationIssuerSeedError);
  });

  it('accepts the same name for two types', () => {
    expect(() =>
      assertIssuerSeed([...of(one), { typeCode: 'zedpure', issuers: [one] }]),
    ).not.toThrow();
  });
});
