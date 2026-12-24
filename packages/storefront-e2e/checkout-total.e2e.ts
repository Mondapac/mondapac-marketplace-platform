import { expect, test } from '@playwright/test';
import {
  chargedAmount,
  onlyOrder,
  newBuyer,
  replayPayment,
  sellerSale,
  setRegularPrice,
} from './support/backend.mjs';
import { CARDS, aud, payAmount, payButton, pressPay, readyToPay } from './support/storefront.ts';

// The total Pay sends is the total the server charges (ops test plan, BUG-054). A seller's sale
// shows as a discount in the checkout summary and Pay goes through at that total; a price the
// seller changes while checkout is open is refused once ("Your total changed."), then Pay works at
// the new total. Each test uses its own product of Paddington Bakehouse, so the others keep their
// prices, and puts the product back as it was.

const CROISSANTS = { query: 'croissants', name: 'Butter croissants, 4 pack' };
const FLATBREAD = { query: 'flatbread', name: 'Lebanese flatbread, 6 pack' };

test("a seller's sale shows in the summary and Pay charges the discounted total", async ({
  page,
}) => {
  // 10% off A$14.50: A$1.45 off, A$13.05 to pay (Pickup is free).
  const endSale = await sellerSale('paddington', CROISSANTS.name, 1000);
  try {
    const buyer = await newBuyer('sale');
    const shown = await readyToPay(page, buyer, CARDS.visa, CROISSANTS);
    // The summary row names the seller whose sale it is; the page also holds a hidden copy of the
    // summary, so the visible one.
    const discount = page
      .locator('dl > div')
      .filter({ hasText: /^Offer from Paddington Bakehouse/, visible: true })
      .first();
    await expect(discount).toBeVisible();
    await expect(discount).toContainText(aud(145));
    expect(shown).toBe(1305);

    expect(await pressPay(page)).toEqual({ status: 200, code: null });
    await page.waitForURL('**/checkout/confirmation');
    const order = await onlyOrder(buyer.session);
    expect((await replayPayment(buyer.session, order.orderId)).status).toBe('confirmed');
    expect(Number(order.total.amount)).toBe(shown);
    expect(await chargedAmount(order.orderId)).toEqual({ amount: shown, currency: 'AUD' });
  } finally {
    await endSale();
  }
});

test('a price changed while checkout is open is refused once, then Pay works', async ({ page }) => {
  const buyer = await newBuyer('total-changed');
  const was = await readyToPay(page, buyer, CARDS.visa, FLATBREAD);
  expect(was).toBe(550);

  // The seller raises the price after the buyer opened checkout: about 9%, under the AU jump
  // threshold (half the price), so it applies at once and is not held for the admin.
  const before = await setRegularPrice('paddington', FLATBREAD.name, 600);
  try {
    expect(await pressPay(page)).toEqual({ status: 409, code: 'ordering.price-changed' });
    await expect(page.getByText('Your total changed.')).toBeVisible();
    await expect(page.getByText(`It was ${aud(550)} and is now ${aud(600)}.`)).toBeVisible();
    await expect(page.getByText('Nothing has been charged.', { exact: false })).toBeVisible();
    expect(page.url()).toMatch(/\/checkout$/);

    // The page reads the server's summary again: Pay now shows and sends the new total.
    await expect(payButton(page)).toBeEnabled();
    await expect.poll(() => payAmount(page)).toBe(600);
    expect(await pressPay(page)).toEqual({ status: 200, code: null });
    await page.waitForURL('**/checkout/confirmation');
    const order = await onlyOrder(buyer.session);
    expect((await replayPayment(buyer.session, order.orderId)).status).toBe('confirmed');
    expect(await chargedAmount(order.orderId)).toEqual({ amount: 600, currency: 'AUD' });
  } finally {
    await setRegularPrice('paddington', FLATBREAD.name, before);
  }
});
