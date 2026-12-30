import { Logger } from '@nestjs/common';
import { err, ok, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { checkReferral, sharedWithFriends } from '../domain/credit';
import { BoundReferralSignals } from './bound-referral-signals';
import { FacadeReferralSignals } from './facade-referral-signals';

const context = testCallContext(testMarketContext('ZZ', 'default'), 'system', 'signals-0001');
const request = {
  otherAccountId: 'referrer' as Id<'Account'>,
  orderId: 'order' as Id<'Order'>,
};
const nothing = { address: 'unread', phone: 'unread', card: 'unread' };

describe('the referral check on the facades of ordering and payments', () => {
  it('asks both about the order and the referrer, and passes on their three answers', async () => {
    const compareOrderContact = jest.fn(() =>
      Promise.resolve(ok({ address: 'same', phone: 'different' } as const)),
    );
    const compareOrderCard = jest.fn(() => Promise.resolve(ok('different' as const)));
    const signals = new BoundReferralSignals();
    expect(await signals.compare(context, request)).toEqual(nothing);
    signals.bind(new FacadeReferralSignals({ compareOrderContact }, { compareOrderCard }));
    expect(await signals.compare(context, request)).toEqual({
      address: 'same',
      phone: 'different',
      card: 'different',
    });
    const asked = [context, { orderId: 'order', otherAccountId: 'referrer' }];
    expect(compareOrderContact).toHaveBeenCalledWith(...asked);
    expect(compareOrderCard).toHaveBeenCalledWith(...asked);
  });

  it('knows nothing of what a module refuses or fails to compare', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const signals = new FacadeReferralSignals(
      { compareOrderContact: () => Promise.resolve(err({ code: 'ordering.order-not-found' })) },
      { compareOrderCard: () => Promise.reject(new Error('down')) },
    );
    expect(await signals.compare(context, request)).toEqual(nothing);
    // A fault of ours shows in the log, as codes: nobody and nothing that was compared is named.
    const logged = (module: string, code: string) => ({
      msg: 'promotions.referral-comparison-failed',
      module,
      code,
      marketId: 'ZZ',
      correlationId: 'signals-0001',
    });
    expect(warn.mock.calls).toEqual([
      [logged('ordering', 'ordering.order-not-found')],
      [logged('payments', 'threw')],
    ]);
    warn.mockRestore();
  });

  it('refuses one card, holds what is shared or unknown, and clears only three differences', () => {
    const clear = { address: 'different', phone: 'different', card: 'different' } as const;
    expect(checkReferral(clear)).toEqual({ sameCard: false, doubts: [] });
    expect(checkReferral({ ...clear, address: 'same', card: 'same' })).toEqual({
      sameCard: true,
      doubts: ['SAME_ADDRESS'],
    });
    expect(checkReferral({ address: 'same', phone: 'same', card: 'unknown' })).toEqual({
      sameCard: false,
      doubts: ['SAME_ADDRESS', 'SAME_PHONE', 'CARD_UNKNOWN'],
    });
    // Between friends too little to tell is no doubt; a comparison that did not happen is one.
    expect(sharedWithFriends([{ ...clear, card: 'unknown' }], true)).toEqual([]);
    expect(sharedWithFriends([clear], false)).toEqual(['FRIENDS_NOT_COMPARED']);
    expect(sharedWithFriends([clear, { ...clear, card: 'unread' }], true)).toEqual([
      'FRIENDS_NOT_COMPARED',
    ]);
  });
});
