import { Logger } from '@nestjs/common';
import { err, ok, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CertificationFacade } from '../../certification';
import { CertificationStoreCertificateLabels } from './certification-store-certificate-labels';
import { LateBoundStoreCertificateLabels } from './late-bound-directories';

// The certificate labels of the store page, over certification's facade. Whether a certificate is
// valid now (approved, not expired, not withdrawn, not only submitted) is certification's own
// measure; this proves that only what it answers is shown, and that a fault is never "none".

const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90' as Id<'Seller'>;
const OTHER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d91' as Id<'Seller'>;

const type = (code: string, extra: object = {}) => ({
  code,
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  locales: { en: { name: `${code} en`, customerDescription: `about ${code}` } },
  ...extra,
});

type Row = { sellerId: string; validTypeCodes: readonly string[] };

const facade = (types: readonly object[], valid: readonly string[], rows?: readonly Row[]) => {
  const certificationTypes = jest.fn(() => Promise.resolve<unknown>(ok(types)));
  const sellerValidCertificateTypes = jest.fn(
    (_context: unknown, sellerIds: readonly string[], codes: readonly string[]) =>
      Promise.resolve<unknown>(
        ok(
          rows ??
            sellerIds.map((sellerId) => ({
              sellerId,
              validTypeCodes: valid.filter((code) => codes.includes(code)),
            })),
        ),
      ),
  );
  return { certificationTypes, sellerValidCertificateTypes };
};
const labelsOver = (stub: object) =>
  new CertificationStoreCertificateLabels(stub as unknown as CertificationFacade);

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterAll(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'])('CertificationStoreCertificateLabels in market %s', (market) => {
  const context = testCallContext(testMarketContext(market, 'default'), 'anonymous');

  it('names only the types held validly now, in type order, code, name and description only', async () => {
    const stub = facade([type('alpha'), type('beta'), type('gamma')], ['gamma', 'alpha']);

    expect(await labelsOver(stub).heldBy(context, SELLER, ['en'])).toEqual([
      { code: 'alpha', name: 'alpha en', description: 'about alpha' },
      { code: 'gamma', name: 'gamma en', description: 'about gamma' },
    ]);
    expect(stub.certificationTypes).toHaveBeenCalledWith(context, { status: 'active' });
  });

  it('answers an empty list for a store with none', async () => {
    expect(await labelsOver(facade([type('alpha')], [])).heldBy(context, SELLER, ['en'])).toEqual(
      [],
    );
    expect(await labelsOver(facade([], [])).heldBy(context, SELLER, ['en'])).toEqual([]);
  });

  it('never asks about or shows a self-declared type (CERT-24)', async () => {
    const stub = facade(
      [type('alpha'), type('declared', { verificationMode: 'SELF_DECLARATION' })],
      ['alpha', 'declared'],
    );

    const labels = await labelsOver(stub).heldBy(context, SELLER, ['en']);

    expect(labels?.map((label) => label.code)).toEqual(['alpha']);
    expect(stub.sellerValidCertificateTypes).toHaveBeenCalledWith(context, [SELLER], ['alpha']);
  });

  it('takes the first asked language the type has, else any it has', async () => {
    const text = (name: string) => ({ name, customerDescription: ` ${name} text ` });
    const labels = labelsOver(
      facade(
        [
          type('alpha', { locales: { en: text('A'), fa: text('الف') } }),
          type('beta', { locales: { en: text('B') } }),
          type('gamma', { locales: { ja: { name: 'C', customerDescription: ' ' } } }),
        ],
        ['alpha', 'beta', 'gamma'],
      ),
    );

    expect(await labels.heldBy(context, SELLER, ['fa', 'en'])).toEqual([
      { code: 'alpha', name: 'الف', description: 'الف text' },
      { code: 'beta', name: 'B', description: 'B text' },
      { code: 'gamma', name: 'C', description: null },
    ]);
  });

  it('asks in batches of at most 20 types', async () => {
    const codes = Array.from({ length: 21 }, (_, i) => `type-${i}`);
    const stub = facade(
      codes.map((code) => type(code)),
      ['type-0', 'type-20'],
    );

    const labels = await labelsOver(stub).heldBy(context, SELLER, ['en']);

    expect(labels?.map((label) => label.code)).toEqual(['type-0', 'type-20']);
    expect(stub.sellerValidCertificateTypes.mock.calls.map((call) => call[2].length)).toEqual([
      20, 1,
    ]);
  });

  const refused = () => Promise.resolve(err({ code: 'certification.unavailable' }));
  const down = () => Promise.reject(new Error('down'));
  it.each([
    ['the types are refused', { ...facade([type('alpha')], []), certificationTypes: refused }],
    ['the types fault', { ...facade([type('alpha')], []), certificationTypes: down }],
    [
      'the certificates are refused',
      { ...facade([type('alpha')], []), sellerValidCertificateTypes: refused },
    ],
    [
      'the certificates fault',
      { ...facade([type('alpha')], []), sellerValidCertificateTypes: down },
    ],
    ['no row answers', facade([type('alpha')], [], [])],
    [
      "another seller's row answers",
      facade([type('alpha')], [], [{ sellerId: OTHER, validTypeCodes: ['alpha'] }]),
    ],
  ])('is not known, never "none", when %s', async (_, stub) => {
    expect(await labelsOver(stub).heldBy(context, SELLER, ['en'])).toBeNull();
  });
});

describe('LateBoundStoreCertificateLabels', () => {
  it('is not known until bound, then asks the bound one, once bound only', async () => {
    const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
    const late = new LateBoundStoreCertificateLabels();
    expect(await late.heldBy(context, SELLER, ['en'])).toBeNull();

    late.bind({ heldBy: () => Promise.resolve([]) });

    expect(await late.heldBy(context, SELLER, ['en'])).toEqual([]);
    expect(() => late.bind({ heldBy: () => Promise.resolve([]) })).toThrow('already bound');
  });
});
