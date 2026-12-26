---
title: Orders
description: Answer new orders in time, pack them, and mark them ready.
reviewed: 2026-12-26
covers:
  - seller:/orders
sources:
  - apps/seller/messages/en.json#orders
  - apps/seller/src/orders/seller-orders.tsx
---

The **Orders** page shows every paid order of your store. Use it to answer new orders, see what to pack next, and tell Mondapac when an order is ready. New to a word on this page? See [Words we use](/words/).

- <i class="i-clipboard"></i> **Where:** in the menu of the seller panel, select **Orders**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see orders.

![The Orders page as a table. Tabs for each status with a count. Each new order shows Needs your answer and the time left](../../../../assets/seller/orders-table.webp)

## What happens to an order

| Status you see                                                   | What it means                           | What you do                                             |
| ---------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------- |
| <i class="i-clock"></i> **Needs your answer**                    | The customer has paid and waits for you | Accept or reject it before the time runs out            |
| <i class="i-package"></i> **Preparing**                          | You accepted it                         | Pack it, then mark it ready                             |
| <i class="i-check"></i> **Ready**                                | It is packed                            | Wait for the courier, or for the customer to collect it |
| <i class="i-map-pin"></i> **Shipped**                            | The courier has it                      | Nothing                                                 |
| <i class="i-user"></i> **Delivered**                             | The customer has it                     | Nothing                                                 |
| <i class="i-ban"></i> **Rejected**, **Expired** or **Cancelled** | The customer was refunded               | The items are added back to your stock. If you do not really have them, [correct the stock](/seller/catalogue/stock/) |

If your store's orders are accepted automatically, an order starts at **Preparing** and you skip the first step.

## Answer a new order

1. Select the **New orders** tab.
2. Look at the time left. It is shown as, for example, "1 h 20 min left".
3. Select the order number, for example MP-7K3D-9QXA-1, to open the order. Check that you have every item.
4. Select **Accept order**. The customer is told that you accepted it.

:::caution[Answer before the time runs out]
If you do not answer in time, Mondapac cancels the order and refunds the customer. The refund comes out of your earnings.
:::

## Reject an order

Reject an order only when you cannot supply it. You cannot undo this: the customer gets all the money back, and it comes out of your earnings.

1. Open the order and select **Reject order**.
2. Choose a reason.
3. Select **Reject and refund**.

If only some items are missing, accept the order and select **Mark unavailable** for those items instead. The customer gets the money for them back at once, and you cannot undo it.

Only the owner of the store can reject an order or mark items unavailable. If you are not the owner, ask before you accept. See [Reject an order or mark items unavailable](/seller/sales/reject-or-unavailable/).

## Mark an order ready

1. Pack every item of the order.
2. Open the order and select **Mark ready**. The status becomes **Ready** at once, and you cannot undo it.

From the board, or from the **⋯** menu of a row, you select **Mark ready…** and then confirm it in a small window.

:::caution[Mark it ready in time]
If an order is not marked ready in time, Mondapac cancels it and refunds the customer in full. The refund comes out of your earnings. This is also true when your orders are accepted automatically.
:::

What happens next depends on what the customer chose:

- <i class="i-map-pin"></i> **Delivery:** Mondapac chooses the courier and arranges the delivery.
- <i class="i-store"></i> **Pickup:** the customer comes to you and shows a 4-digit pickup code. Type it on the order page, select **Confirm pickup**, and hand over the order only after the code is accepted. The order page shows the time until which the customer can collect. After that, Mondapac cancels the order and refunds the customer in full, and the refund comes out of your earnings.

## Example: one order from start to finish

Sam runs a bakery. At 9:00 an order arrives: 2 sourdough loaves and 1 box of dates, for pickup.

1. Sam opens **New orders**, sees that everything is on the shelf, and selects **Accept order**. The status becomes **Preparing**.
2. Sam packs the loaves and the dates, then selects **Mark ready**. The status becomes **Ready**.
3. The customer arrives and shows the code 4821. Sam types it and selects **Confirm pickup**.
4. The status becomes **Delivered**. Sam has nothing more to do.

If the dates had run out while Sam was packing, Sam would open the order before marking it ready, select **Mark unavailable**, choose 1 box, and select **Mark unavailable and refund**. The customer gets the money for the dates back and still collects the bread.

## Use the board

Select **Board** to see the orders as cards in columns, one column for each stage. It is useful on a screen in the kitchen or the packing room. Select **Table** to go back.

![The Orders page as a board. A column for each stage, and cards with the buttons Accept, Reject and Mark ready](../../../../assets/seller/orders-board.webp)

## Find an order

- <i class="i-search"></i> **By number:** type the order number in the search box (**Search by order reference**), for example `MP-7K3D-9QXA-1`. You can leave out the last part, `-1`. You cannot search by a product or a customer yet.
- <i class="i-list-checks"></i> **By status:** select a tab, for example **Preparing** or **Closed**. **Closed** holds the rejected, expired and cancelled orders.
- <i class="i-calendar"></i> **By day:** select <i class="i-sliders"></i> **Filter** and choose the dates the orders were paid.
- <i class="i-wallet"></i> **By size:** select <i class="i-arrow-down"></i> **Sort**, then **Total**, to see the largest orders first.

## Work on many orders at once

Tick the orders you want, then open **Bulk action**:

- <i class="i-receipt"></i> **Print packing slips** opens one page with a slip for each order, up to 50 at a time.
- <i class="i-download"></i> **Export…** saves the ticked orders, or the whole list, as a CSV or XLSX file.

## If something goes wrong

| You see                                       | Why                                               | What to do                                                                         |
| --------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| "This order has already moved on."            | Somebody else changed it while your page was open | Reload the page                                                                    |
| "Your role cannot do this."                   | Your role has no permission for this step         | Ask the owner of the store (role **Seller Owner**) to do it or to change your role |
| "Too many wrong codes. This order is locked." | The pickup code was typed wrong too many times    | Ask the customer to get a new code from their order, then reload the page          |
