import { expect, test } from '@playwright/test';
import {
  cartLines,
  chargedAmount,
  newBuyer,
  orderByReference,
  replayPayment,
} from './support/backend.mjs';
import {
  CARDS,
  addFromSearch,
  aud,
  choosePickup,
  enterCard,
  logIn,
  openCheckout,
  payAmount,
  payButton,
} from './support/storefront.ts';

// Card payment on the MondaPac page (ops test plan G-35; BUG-040, BUG-041, BUG-044): cart, checkout
// with Pickup, Stripe's Payment Element with the test card 4242, the confirmation page, Stripe's
// events delivered to the local webhook, and the order paid in the buyer's account. The amount
// Stripe holds must be the total the page showed on Pay.

const LOAF = 'Sourdough loaf, 800 g';
const REFERENCE = /MP-[A-Z0-9]{4}-[A-Z0-9]{4}/;

test('a buyer pays by card (4242) with pickup and the order is paid', async ({ page }) => {
  const buyer = await newBuyer('pay');
  await logIn(page, buyer);
  await addFromSearch(page, 'sourdough', LOAF);
  await openCheckout(page);
  await choosePickup(page);
  await enterCard(page, CARDS.visa);

  const pay = payButton(page);
  await expect(pay).toBeEnabled();
  const shown = await payAmount(page);
  await pay.click();

  // The order is placed; the page waits for the payment's confirmation, which Stripe's webhook
  // brings (replayed here, as Stripe cannot reach the test machine).
  await page.waitForURL('**/checkout/confirmation');
  const status = page.getByRole('status').filter({ hasText: REFERENCE });
  await expect(status).toContainText(REFERENCE);
  const reference = REFERENCE.exec((await status.textContent()) ?? '')![0];
  const placed = await orderByReference(buyer.session, reference);

  const order = await replayPayment(buyer.session, placed.orderId);
  expect(order.status).toBe('confirmed');
  expect(Number(order.total.amount)).toBe(shown);
  expect(await chargedAmount(placed.orderId)).toEqual({ amount: shown, currency: 'AUD' });

  // The confirmation page sees it and says so; the cart is empty.
  await expect(status).toContainText(`${reference} · `);
  await expect(status).toContainText('paid');
  expect(await cartLines(buyer.session)).toHaveLength(0);

  // The buyer's orders list shows the order, paid and waiting for the store.
  await page.goto('/account/orders');
  const row = page.locator('main article', {
    has: page.locator(`a[href="/account/orders/${placed.orderId}"]`),
  });
  await expect(row).toContainText('Paddington Bakehouse');
  await expect(row).toContainText('Paid, waiting for the seller');
  await expect(row).toContainText(aud(shown));
});
