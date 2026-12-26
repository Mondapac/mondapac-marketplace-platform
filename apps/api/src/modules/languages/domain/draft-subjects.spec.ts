import { draftSubjects } from './draft-subjects';
import type { KeyKind } from './translation';

const of = (kind: KeyKind, key: string, english: string, doubts: readonly 'claim'[] = []) =>
  draftSubjects({ language: 'fa', kind, key, english, text: 'متن', doubts });

describe('draftSubjects', () => {
  it.each([
    ['site', 'cart.total', 'Total: {amount}', ['money']],
    ['site', 'checkout.pay', 'Pay now', ['money']],
    ['email', 'notifications.refund.opening', 'We refunded your order', ['money']],
    ['site', 'cart.remove', 'Remove from cart', ['delete']],
    ['site', 'assistant.quick', 'Show halal meat', ['certificate']],
    ['site', 'header.search', 'Search', []],
    // A panel follows its own list, not the words.
    ['admin', 'admin-panel.tax.save', 'Save the rate', ['money']],
    ['admin', 'admin-panel.nav.payments', 'Payments', []],
    ['admin', 'admin-panel.blog.delete.title', 'Delete it?', ['delete']],
    ['seller', 'seller-panel.sellers.submit.note', 'You confirm', ['certificate']],
  ] as const)('%s %s: %s', (kind, key, english, expected) => {
    expect(of(kind, key, english)).toEqual(expected);
  });

  it('counts a claim word as a certificate text, not as a doubt about the words', () => {
    expect(of('site', 'header.search', 'Search', ['claim'])).toEqual(['certificate']);
    expect(
      draftSubjects({
        language: 'fa',
        kind: 'site',
        key: 'header.search',
        english: 'Search',
        text: 'جستجو',
        doubts: ['not-compared'],
      }),
    ).toEqual(['doubt']);
  });
});
