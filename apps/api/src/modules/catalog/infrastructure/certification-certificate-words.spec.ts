import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CertificationFacade } from '../../certification';
import { CertificationCertificateWords } from './certification-certificate-words';

describe.each(['AU', 'ZZ'] as const)('CertificationCertificateWords (%s)', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  const all = { added: ['halal'], unchanged: ['vegan'], waiting: [], withoutWords: [] };
  const ready = (answer: () => Promise<unknown>) =>
    new CertificationCertificateWords({
      addTypeLanguage: answer,
    } as unknown as CertificationFacade).ready(context, 'fa');

  beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('is ready when every type has its words', async () => {
    expect(await ready(() => Promise.resolve(ok(all)))).toBe(true);
  });

  it.each([
    ['a type that waits for a second admin', () => Promise.resolve(ok({ ...all, waiting: ['x'] }))],
    ['a type without words', () => Promise.resolve(ok({ ...all, withoutWords: ['x'] }))],
    ['a refusal', () => Promise.resolve(err({ code: 'validation.failed' }))],
    ['a fault', () => Promise.reject(new Error('down'))],
    ['nothing', () => Promise.resolve(undefined)],
  ])('is not ready on %s', async (_case, answer) => {
    expect(await ready(answer)).toBe(false);
  });
});
