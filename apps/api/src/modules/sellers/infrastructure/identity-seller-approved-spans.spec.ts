import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SellerAccessContract } from '../../identity/contracts/seller-access.contract';
import { SellerAccountAccessRefused } from '../application/ports/seller-account-directory';
import { IdentitySellerApprovedSpans } from './identity-seller-access';

describe.each(['AU', 'ZZ'])('IdentitySellerApprovedSpans in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const seller = '01990000-0000-7000-8000-000000000001' as Id<'Seller'>;
  const from = Temporal.Instant.from('2026-09-01T00:00:00Z');
  const over = (sellerApprovedSpansOf: SellerAccessContract['sellerApprovedSpansOf']) =>
    new IdentitySellerApprovedSpans({ sellerApprovedSpansOf } as SellerAccessContract);

  it("passes the call on unchanged and answers identity's spans", async () => {
    const calls: unknown[] = [];
    const spans = new Map([[seller, [{ from, to: null }]]]);
    const source = over((...args) => {
      calls.push(args);
      return Promise.resolve(ok(spans));
    });
    expect(await source.approvedSpansOf(context, [seller], from)).toBe(spans);
    expect(calls).toEqual([[context, [seller], from]]);
  });

  it('throws on a refusal and lets a fault through, never an empty answer', async () => {
    const invalid = over(() => Promise.resolve(err({ code: 'validation.failed', fields: [] })));
    await expect(invalid.approvedSpansOf(context, [seller], from)).rejects.toThrow('refused');
    const denied = over(() => Promise.resolve(err({ code: 'access.denied' } as never)));
    await expect(denied.approvedSpansOf(context, [seller], from)).rejects.toBeInstanceOf(
      SellerAccountAccessRefused,
    );
    const down = over(() => Promise.reject(new Error('down')));
    await expect(down.approvedSpansOf(context, [seller], from)).rejects.toThrow('down');
  });
});
