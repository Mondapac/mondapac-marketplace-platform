import { expect, test } from '@playwright/test';
import {
  cartLines,
  chargedAmount,
  newBuyer,
  onlyOrder,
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
  pressPay,
} from './support/storefront.ts';

// Card payment on the MondaPac page (ops test plan G-35; BUG-040, BUG-041, BUG-044): cart, checkout
// with Pickup, Stripe's Payment Element with the test card 4242, the confirmation page, Stripe's
// events delivered to the local webhook, and the order paid in the buyer's account. The amount
// Stripe holds must be the total the page showed on Pay.

const LOAF = 'Sourdough loaf, 800 g';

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
  expect(await pressPay(page)).toEqual({ status: 200, code: null });

  // The order is placed; the page waits for the payment's confirmation, which Stripe's webhook
  // brings (replayed here, as Stripe cannot reach the test machine).
  await page.waitForURL('**/checkout/confirmation');
  const status = page.getByRole('status').filter({ hasText: aud(shown) });
  await expect(status).toBeVisible();
  const placed = await onlyOrder(buyer.session);
  expect(placed.status).toBe('pending-payment');

  const order = await replayPayment(buyer.session, placed.orderId);
  expect(order.status).toBe('confirmed');
  expect(Number(order.total.amount)).toBe(shown);
  expect(await chargedAmount(placed.orderId)).toEqual({ amount: shown, currency: 'AUD' });

  // The confirmation page sees it and says so; the cart is empty.
  await expect(status).toContainText(`${aud(shown)} paid`);
  expect(await cartLines(buyer.session)).toHaveLength(0);

  // The buyer's orders list shows the order, paid and waiting for the seller to accept it
  // (the Market's acceptance mode defaults to Manual).
  await page.goto('/account/orders');
  const row = page.locator('main article', {
    has: page.locator(`a[href="/account/orders/${placed.orderId}"]`),
  });
  await expect(row).toContainText('Paddington Bakehouse');
  await expect(row).toContainText('Waiting for the seller to accept');
  await expect(row).toContainText(aud(shown));
});
