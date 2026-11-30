import { expect, test } from '@playwright/test';
import {
  confirmPickup,
  markReady,
  newBuyer,
  offerLine,
  paidOrderByApi,
  pickupCodeOf,
} from './support/backend.mjs';
import { logIn } from './support/storefront.ts';

// Pickup codes and the orders list (ops test plan R44; CI candidate 4). One buyer pays two Pickup
// orders at Paddington Bakehouse within a minute (through the API: payment is the subject of the
// checkout tests). The seller marks both ready; five wrong codes lock the first. The orders list
// shows both, each under its own reference; the buyer gets a new code for the first on its order
// page, and the second order's code is untouched. The seller then hands over both. (R44 began as
// two orders within a minute sharing a short reference; references are now unique and stored, so
// the test checks that each row shows its own.)

test('a locked pickup code is renewed for its own order only', async ({ page }) => {
  const buyer = await newBuyer('pickup');
  const line = await offerLine('paddington', 'Sourdough loaf, 800 g');
  const first = await paidOrderByApi(buyer, [line]);
  const second = await paidOrderByApi(buyer, [line]);
  expect(first.reference).not.toBe(second.reference);

  const firstPart = await markReady('paddington', first.orderId);
  const secondPart = await markReady('paddington', second.orderId);
  const old = await pickupCodeOf(buyer.session, first.orderId);
  const untouched = await pickupCodeOf(buyer.session, second.orderId);
  expect(old).toMatchObject({ attemptsLeft: 5, locked: false });

  // Five wrong codes: four say how many tries are left, the fifth locks the order.
  const wrong = old.code === '0000' ? '1111' : '0000';
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    expect(await confirmPickup('paddington', firstPart, wrong)).toEqual({
      status: 422,
      code: 'ordering.pickup-code-invalid',
    });
  }
  expect(await confirmPickup('paddington', firstPart, wrong)).toEqual({
    status: 423,
    code: 'ordering.pickup-code-locked',
  });
  expect(await pickupCodeOf(buyer.session, first.orderId)).toMatchObject({ locked: true });

  // The orders list: both orders, each under its own reference and link.
  await logIn(page, buyer);
  await page.goto('/account/orders');
  for (const order of [first, second]) {
    const row = page.locator('main article', {
      has: page.locator(`a[href="/account/orders/${order.orderId}"]`),
    });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(order.reference);
  }

  // The locked order's page says so; "Get a new code" shows the new code the API now holds.
  await page.locator(`a[href="/account/orders/${first.orderId}"]`).first().click();
  await page.waitForURL(`**/account/orders/${first.orderId}`);
  await expect(page.getByText('this code is locked', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Get a new code' }).click();
  await expect(page.getByText('New code ready. The old one no longer works.')).toBeVisible();
  const renewed = await pickupCodeOf(buyer.session, first.orderId);
  expect(renewed).toMatchObject({ attemptsLeft: 5, locked: false });
  await expect(page.locator('.ac-pickup-code')).toHaveAttribute(
    'aria-label',
    renewed.code.split('').join(' '),
  );
  await expect(page.getByText('this code is locked', { exact: false })).toHaveCount(0);

  // The other order kept its code and its tries.
  expect(await pickupCodeOf(buyer.session, second.orderId)).toEqual(untouched);

  // The seller hands both over: the new code opens the first, the old one the second.
  if (renewed.code !== old.code) {
    expect((await confirmPickup('paddington', firstPart, old.code)).code).toBe(
      'ordering.pickup-code-invalid',
    );
  }
  expect(await confirmPickup('paddington', firstPart, renewed.code)).toMatchObject({
    status: 200,
  });
  expect(await confirmPickup('paddington', secondPart, untouched.code)).toMatchObject({
    status: 200,
  });
});
