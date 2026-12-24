import { expect, test, type BrowserContext } from '@playwright/test';
import {
  acceptPart,
  adminOrderWhen,
  bookedCourier,
  courierOrderByApi,
  fleetReports,
  newBuyer,
  offerLine,
  paidOrderByApi,
  type AdminOrderPart,
} from './support/backend.mjs';
import { openChecked, signedInAdmin, typeCode } from './support/admin.ts';

// The courier path with the test fleet (fake_test), the Market's only fleet in these tests
// (scripts/e2e/start-stack.sh): a paid Scheduled courier order is booked when its store accepts
// it, and the test fleet then reports through its signed webhook as a real fleet would. The admin
// sees it in the panel: Shipments tabs, the menu badge, the order page and its courier actions.
// Replaces the courier rows of the manual fulfilment test (ops test 4 Dec 2026, E2E-4).

const STORE = 'paddington';
const PRODUCT = 'Sourdough loaf, 800 g';

let admin: BrowserContext;
test.beforeAll(async ({ browser }) => {
  admin = await signedInAdmin(browser);
});
test.afterAll(async () => {
  await admin?.close();
});

/** A paid courier order of a new buyer, accepted by its store and booked with the test fleet. */
async function bookedOrder(tag: string, address?: Parameters<typeof newBuyer>[1]) {
  const buyer = await newBuyer(tag, address);
  const order = await courierOrderByApi(buyer, [await offerLine(STORE, PRODUCT)]);
  const sellerOrderId = await acceptPart(STORE, order.orderId);
  return { order, sellerOrderId };
}

const partOf = (view: { sellerOrders: readonly AdminOrderPart[] }, id: string) =>
  view.sellerOrders.find((part) => part.sellerOrderId === id);

test('a courier delivery moves from booked to on the way to delivered', async () => {
  const { order, sellerOrderId } = await bookedOrder('courier-done');
  const courier = await bookedCourier(order.orderId, sellerOrderId);
  expect([courier.fleet, courier.progress]).toEqual(['fake_test', 'booked']);

  await fleetReports(courier.carrierReference, 'ASSIGNED');
  await fleetReports(courier.carrierReference, 'ON_ROUTE');
  await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.fulfilment === 'shipped',
    'shipped after the fleet picked it up',
  );
  await fleetReports(courier.carrierReference, 'DONE');
  const delivered = await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.fulfilment === 'delivered',
    'delivered after the fleet delivered it',
  );
  const reference = partOf(delivered, sellerOrderId)!.reference;

  // The order page shows the courier of the part and that it was delivered.
  const { page, problems } = await openChecked(admin, `/orders/${order.orderId}`);
  await expect(page.getByText('Test Fleet').first()).toBeVisible();
  await expect(page.getByText('Delivered').first()).toBeVisible();
  expect(problems).toEqual([]);

  // Shipments: the part is under Delivered.
  await page.goto('/shipments');
  await page.getByRole('button', { name: /^Delivered \(\d+\)$/ }).click();
  await expect(page.getByRole('link', { name: `Order ${reference}` })).toBeVisible();
});

test('a failed delivery reaches Problems and the menu badge; Book another courier asks the two-step code', async () => {
  test.setTimeout(240_000);
  const { order, sellerOrderId } = await bookedOrder('courier-lost');
  const courier = await bookedCourier(order.orderId, sellerOrderId);

  await fleetReports(courier.carrierReference, 'LOST');
  const flagged = await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.deliveryAttention === 'carrier-exception',
    'flagged carrier-exception',
  );
  const reference = partOf(flagged, sellerOrderId)!.reference;

  const { page, problems } = await openChecked(admin, '/shipments');
  // The menu: Shipments carries a badge, and its words count the problem as overdue.
  const menuLink = page.getByRole('navigation', { name: 'Admin' }).getByRole('link', {
    name: /^Shipments/,
  });
  await expect(menuLink.locator('[data-nav-badge]')).toBeVisible();
  await expect(menuLink).toHaveAccessibleName(/overdue/);
  // The Problems tab lists the part.
  await page.getByRole('button', { name: /^Problems \(\d+\)$/ }).click();
  await expect(page.getByRole('link', { name: `Order ${reference}` })).toBeVisible();
  expect(problems).toEqual([]);

  // The order page: Book another courier, confirmed with a fresh two-step code. The test fleet
  // is the Market's only fleet and it already had this delivery, so no other fleet can take it:
  // the answer says so and the flag stays for a later try.
  await page.getByRole('link', { name: `Order ${reference}` }).click();
  await page.getByRole('button', { name: 'Book another courier…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Book another courier?' });
  await dialog.getByRole('button', { name: 'Book another courier' }).click();
  const stepUp = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(stepUp).toContainText('book another courier');
  await typeCode(page, stepUp);
  await expect(page.getByText('No other fleet could take this delivery.')).toBeVisible();
  const after = await adminOrderWhen(order.orderId, () => true, 'read');
  expect(partOf(after, sellerOrderId)?.deliveryAttention).toBe('carrier-exception');
});

test('a booking the fleet cancels reaches Problems as cancelled by the courier', async () => {
  const { order, sellerOrderId } = await bookedOrder('courier-cancelled');
  const courier = await bookedCourier(order.orderId, sellerOrderId);

  await fleetReports(courier.carrierReference, 'CANCELLED');
  const flagged = await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.deliveryAttention === 'carrier-cancelled',
    'flagged carrier-cancelled',
  );
  const reference = partOf(flagged, sellerOrderId)!.reference;

  const { page, problems } = await openChecked(admin, '/shipments');
  await page.getByRole('button', { name: /^Problems \(\d+\)$/ }).click();
  const row = page.getByRole('row', { name: new RegExp(`Order ${reference}`) });
  await expect(row).toBeVisible();
  expect(problems).toEqual([]);
});

test('a booking whose outcome the fleet did not tell is flagged, and Mark as checked clears it', async () => {
  // The test Market's fleet goes quiet for drop-offs in 4006 and cannot dedupe a booking, so the
  // platform cannot tell whether the fleet holds it and asks an admin to check.
  const { order, sellerOrderId } = await bookedOrder('courier-unknown', {
    line1: '1 Brunswick Street',
    suburb: 'Fortitude Valley',
    postcode: '4006',
  });
  const flagged = await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.deliveryAttention === 'carrier-unknown',
    'flagged carrier-unknown',
  );
  const reference = partOf(flagged, sellerOrderId)!.reference;

  const { page, problems } = await openChecked(admin, '/shipments');
  await page.getByRole('button', { name: /^Problems \(\d+\)$/ }).click();
  await expect(page.getByRole('link', { name: `Order ${reference}` })).toBeVisible();
  await page.getByRole('link', { name: `Order ${reference}` }).click();
  await page.getByRole('button', { name: 'Mark as checked…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark this delivery as checked?' });
  await dialog.getByLabel('What did you find?').selectOption({ label: 'Nothing was wrong' });
  await dialog.getByRole('button', { name: 'Mark as checked' }).click();
  await expect(page.getByText('The delivery was marked as checked.')).toBeVisible();
  await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.deliveryAttention === null,
    'flag cleared',
  );
  expect(problems).toEqual([]);
});

test('the fleet board and delivery costs show the test fleet; admin order pages open cleanly', async () => {
  test.setTimeout(180_000);
  const { order, sellerOrderId } = await bookedOrder('courier-costs');
  const courier = await bookedCourier(order.orderId, sellerOrderId);
  await fleetReports(courier.carrierReference, 'ASSIGNED');
  await fleetReports(courier.carrierReference, 'ON_ROUTE');
  await fleetReports(courier.carrierReference, 'DONE');
  const delivered = await adminOrderWhen(
    order.orderId,
    (view) => partOf(view, sellerOrderId)?.fulfilment === 'delivered',
    'delivered after the fleet delivered it',
  );
  const reference = partOf(delivered, sellerOrderId)!.reference;

  // Fleet board: the test fleet has numbers today (not "Not active", not "No deliveries today").
  const board = await openChecked(admin, '/shipments/fleet-board');
  const row = board.page.getByRole('row').filter({
    has: board.page.getByRole('rowheader', { name: 'Test Fleet' }),
  });
  await expect(row.getByRole('cell')).toHaveCount(5);
  await expect(row).not.toContainText('No deliveries');
  expect(board.problems).toEqual([]);

  // Delivery costs: the delivered part has a row with its fleet and readable amounts.
  const costs = await openChecked(admin, '/delivery-costs?tab=delivered');
  const costRow = costs.page.getByRole('row').filter({
    has: costs.page.getByRole('link', { name: reference }),
  });
  await expect(costRow).toBeVisible();
  await expect(costRow).toContainText('Test fleet');
  await expect(costRow).not.toContainText('Unavailable');
  expect(costs.problems).toEqual([]);

  // The report moved to Analytics: a saved link of the old tab still opens it, on the same period.
  const report = await openChecked(admin, '/delivery-costs?tab=report&period=7d');
  await expect(report.page).toHaveURL(/\/analytics\/delivery-costs\?period=7d$/);
  await expect(
    report.page.getByRole('heading', { level: 1, name: 'Delivery costs' }),
  ).toBeVisible();
  expect(report.problems).toEqual([]);

  // The order page of a courier order and of a pickup order: no error, the delivery section reads.
  const pickup = await paidOrderByApi(await newBuyer('courier-smoke-pickup'), [
    await offerLine(STORE, PRODUCT),
  ]);
  for (const id of [order.orderId, pickup.orderId]) {
    const opened = await openChecked(admin, `/orders/${id}`);
    await expect(opened.page.getByText(/could not be loaded|unavailable/i)).toHaveCount(0);
    expect(opened.problems).toEqual([]);
    await opened.page.close();
  }
});
