import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SiteOfferAnswer } from '../domain/slider-offers';
import type { SlideOfferRef } from '../domain/sliders';
import { OfferSourcesRegistry } from './site-offers-registry';

const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const PRODUCT = '01990000-0000-7000-8000-0000000000a1';
const PROMOTION = '01990000-0000-7000-8000-0000000000b1';
const refs: SlideOfferRef[] = [
  { kind: 'product-special', productId: PRODUCT },
  { kind: 'promotion', id: PROMOTION },
  { kind: 'first-order' },
];
const missing: SiteOfferAnswer = { status: 'missing' };
const answerAll = (asked: readonly SlideOfferRef[]) =>
  new Map(
    asked.map((ref) => [
      ref.kind === 'first-order'
        ? 'first-order'
        : `${ref.kind}:${ref.kind === 'product-special' ? ref.productId : ref.id}`,
      missing,
    ]),
  );

describe('the site offers registry (slider PR 1.5)', () => {
  it('asks each kind of its own source once, and a kind with none is unavailable', async () => {
    const registry = new OfferSourcesRegistry();
    const asked: string[][] = [];
    registry.register(['promotion', 'first-order'], {
      describeMany: (_c, part) => {
        asked.push(part.map((ref) => ref.kind));
        return Promise.resolve(answerAll(part));
      },
    });
    expect(registry.bound('promotion')).toBe(true);
    expect(registry.bound('product-special')).toBe(false);
    const answers = await registry.describeMany(context, refs);
    expect(asked.sort()).toEqual([['first-order'], ['promotion']]);
    expect([...answers.values()].map((answer) => answer.status)).toEqual([
      'unavailable',
      'missing',
      'missing',
    ]);
  });

  it('never lets a second source take another kind away (Mohammad, PR 1.5 must 3)', async () => {
    const registry = new OfferSourcesRegistry();
    registry.register(['promotion', 'first-order'], {
      describeMany: (_c, part) => Promise.resolve(answerAll(part)),
    });
    registry.register(['product-special'], {
      describeMany: (_c, part) => Promise.resolve(answerAll(part)),
    });
    const answers = await registry.describeMany(context, refs);
    expect([...answers.values()].every((answer) => answer.status === 'missing')).toBe(true);
  });

  it('answers unavailable for every ref of a source that throws or leaves one out', async () => {
    const registry = new OfferSourcesRegistry();
    registry.register(['promotion'], {
      describeMany: () => Promise.reject(new Error('down')),
    });
    registry.register(['product-special', 'first-order'], {
      describeMany: () => Promise.resolve(new Map([['first-order', missing]])),
    });
    const answers = await registry.describeMany(context, refs);
    expect([...answers.values()].map((answer) => answer.status)).toEqual([
      'unavailable',
      'unavailable',
      'missing',
    ]);
  });

  it('lists the platform promotions of their own source, and is unavailable without one', async () => {
    const registry = new OfferSourcesRegistry();
    expect(await registry.list(context, { text: null })).toEqual({ status: 'unavailable' });
    registry.register(['promotion'], {
      describeMany: () => Promise.resolve(new Map()),
      list: (_c, { text }) =>
        text === 'x' ? Promise.reject(new Error('down')) : Promise.resolve({ status: 'off' }),
    });
    expect(await registry.list(context, { text: null })).toEqual({ status: 'off' });
    expect(await registry.list(context, { text: 'x' })).toEqual({ status: 'unavailable' });
  });
});
