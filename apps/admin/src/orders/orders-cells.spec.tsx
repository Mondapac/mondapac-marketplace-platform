// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DeadlineCell, ItemsCell, NextStepCell, SellersCell, StepsCell } from './orders-cells.tsx';
import { order, part as sellerPart, wrap } from './orders-test-kit.tsx';
import type { AdminOrderPart, AdminOrderRow } from './types.ts';

afterEach(cleanup);

const NOW = new Date('2026-12-04T03:00:00.000Z');
const badge = (over: Partial<AdminOrderPart> = {}): AdminOrderPart => ({
  sellerOrderId: '0190a000-0000-7000-8000-0000000000b1',
  reference: 'MP-7K3D-9QXA-1',
  sellerId: '0190a000-0000-7000-8000-0000000000a1',
  storeName: 'Al Noor Butchery',
  stage: 'to-prepare',
  deliveryMethod: 'scheduled',
  deliveryAttention: null,
  costOverCap: false,
  acceptBy: null,
  collectBy: null,
  ...over,
});
const row = (over: Partial<AdminOrderRow> = {}): AdminOrderRow => ({
  ...order(),
  parts: [badge()],
  nextDeadline: null,
  actions: [],
  ...over,
});

describe('the Sellers column', () => {
  it('writes "Store: stage" for each part and draws a delivery problem in words', () => {
    render(
      wrap(
        <SellersCell
          tab="all"
          order={row({
            parts: [
              badge(),
              badge({
                sellerOrderId: 'b2',
                storeName: 'Sunrise Dates',
                deliveryAttention: 'carrier-exception',
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText('Al Noor Butchery: To prepare')).toBeTruthy();
    expect(screen.getByText('Sunrise Dates: Delivery failed or returned')).toBeTruthy();
  });

  it('keeps a problem part visible behind "+N" and shows the rest on request', () => {
    const parts = ['A', 'B', 'C', 'D'].map((storeName, index) =>
      badge({
        sellerOrderId: `s${index}`,
        storeName,
        ...(storeName === 'C' ? { deliveryAttention: 'no-carrier' } : {}),
      }),
    );
    render(wrap(<SellersCell tab="all" order={row({ parts })} />));
    expect(screen.getByText(/^A: /)).toBeTruthy();
    expect(screen.getByText(/^C: /)).toBeTruthy();
    expect(screen.queryByText(/^B: /)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+2 more' }));
    expect(screen.getByText(/^B: /)).toBeTruthy();
    expect(screen.getByText(/^D: /)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText(/^D: /)).toBeNull();
  });

  it('falls back to the store names when the answer has no parts', () => {
    render(
      wrap(
        <SellersCell
          tab="all"
          order={row({ parts: [], sellerOrders: [sellerPart({ storeName: 'Cedar Lane' })] })}
        />,
      ),
    );
    expect(screen.getByText('Cedar Lane')).toBeTruthy();
  });
});

describe('the Items column', () => {
  const lines = ['One', 'Two', 'Three'].map((name, index) => ({
    ...sellerPart().lines[0]!,
    lineId: `l${index}`,
    productName: name,
    productId: '0190a000-0000-7000-8000-0000000000e1',
    primaryImageId: '0190a000-0000-7000-8000-0000000000e2',
  }));

  it('shows the first photos as buttons that open a bigger one, and counts the rest', () => {
    render(wrap(<ItemsCell order={row({ sellerOrders: [sellerPart({ lines })] })} />));
    expect(screen.getByRole('button', { name: 'View photo of One' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View photo of Two' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View photo of Three' })).toBeNull();
    expect(screen.getByText('+1 more')).toBeTruthy();
    // The column is as wide as its photos and the count (never drawn over the Customer column).
    expect(screen.getByText('+1 more').className).toContain('whitespace-nowrap');
    expect(screen.getByText('+1 more').parentElement?.className).toContain('w-max');
    const img = document.querySelector('img');
    expect(img?.getAttribute('src')).toBe(
      '/api/catalog/admin/products/0190a000-0000-7000-8000-0000000000e1/images/0190a000-0000-7000-8000-0000000000e2/thumb',
    );
  });

  it('says None for an order with no lines', () => {
    render(wrap(<ItemsCell order={row({ sellerOrders: [sellerPart({ lines: [] })] })} />));
    expect(screen.getByText('Not set')).toBeTruthy();
  });
});

describe('the Next deadline column', () => {
  it('says how far the deadline is and in the attention colour once it has passed', () => {
    const soon = row({
      parts: [badge({ stage: 'awaiting-acceptance', acceptBy: '2026-12-04T03:42:00.000Z' })],
      nextDeadline: '2026-12-04T03:42:00.000Z',
    });
    const { unmount } = render(wrap(<DeadlineCell order={soon} zone="UTC" now={NOW} />));
    expect(screen.getByText(/Seller to answer in 42 min/)).toBeTruthy();
    unmount();
    const late = row({
      parts: [
        badge({ stage: 'ready', deliveryMethod: 'pickup', collectBy: '2026-12-04T01:00:00.000Z' }),
      ],
      nextDeadline: '2026-12-04T01:00:00.000Z',
    });
    render(wrap(<DeadlineCell order={late} zone="UTC" now={NOW} />));
    const text = screen.getByText(/Buyer to collect/);
    expect(text.textContent).toMatch(/2 hrs? ago/);
    expect(text.className).toContain('text-attention-fg');
  });

  it('says None when no deadline is open', () => {
    render(wrap(<DeadlineCell order={row()} zone="UTC" now={NOW} />));
    expect(screen.getByText('None')).toBeTruthy();
  });
});

describe('the Next step and Progress columns', () => {
  it('names what the order waits for', () => {
    render(
      wrap(
        <NextStepCell
          tab="all"
          order={row({ parts: [badge({ stage: 'awaiting-acceptance' })] })}
        />,
      ),
    );
    expect(screen.getByText('Waiting for the seller')).toBeTruthy();
  });

  it('draws the compact steps of the lead part, and nothing for a cancelled or unpaid order', () => {
    const accepted = sellerPart({ acceptedAt: '2026-10-13T01:10:00.000Z' });
    const { unmount } = render(
      wrap(<StepsCell tab="all" order={row({ sellerOrders: [accepted] })} />),
    );
    expect(screen.getByText('Step 2 of 5 · Accepted')).toBeTruthy();
    const steps = within(screen.getByTestId('order-step-dots')).getAllByRole('listitem');
    expect(steps).toHaveLength(5);
    expect(steps[1]?.getAttribute('aria-current')).toBe('step');
    unmount();
    const cancelled = render(
      wrap(<StepsCell tab="all" order={row({ parts: [badge({ stage: 'cancelled' })] })} />),
    );
    expect(screen.getByText('None')).toBeTruthy();
    cancelled.unmount();
    render(
      wrap(
        <StepsCell tab="all" order={row({ confirmedAt: null, parts: [badge({ stage: null })] })} />,
      ),
    );
    expect(screen.getByText('None')).toBeTruthy();
  });

  it('ends a pickup at Collected, with no Shipped step', () => {
    render(
      wrap(
        <StepsCell
          tab="all"
          order={row({
            parts: [badge({ stage: 'delivered', deliveryMethod: 'pickup' })],
            sellerOrders: [
              sellerPart({
                deliveryMethod: 'pickup',
                fulfilment: 'delivered',
                acceptedAt: '2026-10-13T01:10:00.000Z',
                readyAt: '2026-10-13T02:00:00.000Z',
                deliveredAt: '2026-10-13T03:00:00.000Z',
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText('Step 4 of 4 · Collected')).toBeTruthy();
  });
});
