import { expect, test } from '@playwright/test';
import {
  buyerOrders,
  cartLines,
  chargedAmount,
  intentStatus,
  newBuyer,
  onlyOrder,
  replayPayment,
} from './support/backend.mjs';
import { CARDS, answerThreeDSecure, aud, pressPay, readyToPay } from './support/storefront.ts';

// Cards the bank refuses or checks (ops test plan G-36, W-12; BUG-040, BUG-041): Stripe's test
// card 0002 is declined; 3155 asks for 3D Secure, which the buyer completes or fails on Stripe's
// own test page. A refused card leaves no paid order and the cart as it was.

test('a declined card (0002) says so, charges nothing and keeps the cart', async ({ page }) => {
  const buyer = await newBuyer('declined');
  await readyToPay(page, buyer, CARDS.declined);
  expect(await pressPay(page)).toEqual({ status: 402, code: 'ordering.card-declined' });

  await expect(page.getByText('Your card was declined.')).toBeVisible();
  await expect(page.getByText('Nothing was charged.').first()).toBeVisible();
  expect(page.url()).toMatch(/\/checkout$/);
  expect(await cartLines(buyer.session)).toHaveLength(1);
  // At most the one attempt, and Stripe holds no money for it.
  const orders = await buyerOrders(buyer.session);
  expect(orders.length).toBeLessThanOrEqual(1);
  for (const order of orders) {
    expect(order.status).not.toBe('confirmed');
    expect(String(await intentStatus(order.orderId))).not.toMatch(/^(requires_capture|succeeded)$/);
  }
});

test('a 3D Secure card (3155) completed on the bank page is paid', async ({ page }) => {
  const buyer = await newBuyer('3ds-ok');
  const shown = await readyToPay(page, buyer, CARDS.threeDSecure);
  expect(await pressPay(page)).toEqual({ status: 200, code: null });

  await answerThreeDSecure(page, 'Complete');
  await page.waitForURL('**/checkout/confirmation');
  const status = page.getByRole('status').filter({ hasText: aud(shown) });
  await expect(status).toBeVisible();

  const placed = await onlyOrder(buyer.session);
  const order = await replayPayment(buyer.session, placed.orderId);
  expect(order.status).toBe('confirmed');
  expect(await chargedAmount(placed.orderId)).toEqual({ amount: shown, currency: 'AUD' });
  await expect(status).toContainText(`${aud(shown)} paid`);
});

test('a 3D Secure check the buyer fails is declined and nothing is paid', async ({ page }) => {
  const buyer = await newBuyer('3ds-fail');
  await readyToPay(page, buyer, CARDS.threeDSecure);
  expect(await pressPay(page)).toEqual({ status: 200, code: null });

  await answerThreeDSecure(page, 'Fail');
  await expect(page.getByText('Your card was declined.')).toBeVisible();
  expect(page.url()).toMatch(/\/checkout$/);
  expect(await cartLines(buyer.session)).toHaveLength(1);
  // Pay opened one order for the 3D Secure step; Stripe holds no money for it.
  const placed = await onlyOrder(buyer.session);
  expect(placed.status).not.toBe('confirmed');
  expect(String(await intentStatus(placed.orderId))).toMatch(
    /^(requires_payment_method|canceled)$/,
  );
});
