import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({ getTranslations: () => Promise.resolve(() => '') }));
vi.mock('../src/seo/metadata.ts', () => ({ pageMetadata: () => ({}), seoDescription: () => '' }));

const ORDER = '16fd2706-8baf-433b-82eb-8c7fada847da';
// The API's own reference for the order; any other key has none to read.
vi.mock('../src/storefront/source.ts', () => ({
  loadReturnedOrder: (id: string) =>
    Promise.resolve(
      id === '16fd2706-8baf-433b-82eb-8c7fada847da'
        ? { reference: 'MP-7K3D-9QXA', waiting: id }
        : { reference: null, waiting: null },
    ),
}));

const { default: PaymentReturnRoute } = await import('../app/(checkout)/checkout/success/page.tsx');
const { PaymentReturned, PaymentNotCompleted } = await import('../src/checkout/payment-result.tsx');

const route = (params: Record<string, string>) =>
  PaymentReturnRoute({ searchParams: Promise.resolve(params) });

describe("Stripe's return URL after a bank check", () => {
  it('shows the order reference while the payment is confirmed', async () => {
    const page = await route({ order: ORDER });
    expect(page.type).toBe(PaymentReturned);
    expect(page.props).toEqual({ reference: 'MP-7K3D-9QXA', orderId: ORDER });
    expect((await route({ order: ORDER, redirect_status: 'succeeded' })).type).toBe(
      PaymentReturned,
    );
  });

  it('says the payment was not completed after a failed bank check', async () => {
    for (const status of ['failed', 'requires_payment_method', 'x'])
      expect((await route({ order: ORDER, redirect_status: status })).type).toBe(
        PaymentNotCompleted,
      );
  });

  it('shows no reference for an id that is not an order id', async () => {
    expect((await route({ order: '<script>' })).props).toEqual({ reference: null, orderId: null });
  });
});
