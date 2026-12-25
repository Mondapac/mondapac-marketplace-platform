import type { CallContext, Id } from '@mondapac/shared-kernel';
import { BoundApologyOrders } from './bound-apology-orders';
import { FacadeApologyOrders } from './facade-apology-orders';

const CONTEXT = {} as CallContext;
const ORDER = '01990000-0000-7000-8000-000000000001' as Id<'Order'>;
const read = (answer: unknown) =>
  new FacadeApologyOrders({ adminOrderAccountOf: () => Promise.resolve(answer) as never }).read(
    CONTEXT,
    ORDER,
  );

describe('the order an apology is for', () => {
  it('is the customer and whether it is paid; an unknown order is known not to exist', async () => {
    expect(await read({ ok: true, value: { accountId: 'a', paid: false } })).toEqual({
      known: true,
      value: { customerAccountId: 'a', paid: false },
    });
    expect(await read({ ok: false, error: { code: 'ordering.order-not-found' } })).toEqual({
      known: true,
      value: null,
    });
  });

  it('is not known after any other refusal, before ordering is bound, and when it throws', async () => {
    const unknown = { known: false };
    expect(await read({ ok: false, error: { code: 'access.denied' } })).toEqual(unknown);
    const bound = new BoundApologyOrders();
    expect(await bound.read(CONTEXT, ORDER)).toEqual(unknown);
    bound.bind({ read: () => Promise.reject(new Error('down')) });
    expect(await bound.read(CONTEXT, ORDER)).toEqual(unknown);
  });
});
