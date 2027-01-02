---
title: Order details
description: Read one order, do its next step, and leave notes for your team.
reviewed: 2027-01-01
covers:
  - seller:/orders/[sellerOrderId]
sources:
  - apps/seller/messages/en.json#orders
  - apps/seller/src/orders/order-detail.tsx
---

The order page holds everything about one order: what to pack, what to do next, what the customer paid and what has happened so far.

- <i class="i-clipboard"></i> **Where:** select **Orders** in the menu, then select the order number.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see orders. The buttons you see depend on your role.

![The page of one order. The progress steps at the top, then the next step, with the customer and the fulfilment on the right](../../../../assets/seller/order-details.webp)

## What is on the page

- <i class="i-list-checks"></i> **Order progress:** the steps **Paid**, **Accepted**, **Ready**, **Shipped** and **Delivered**. A pickup order ends with **Collected**; in the list its status is **Delivered**.
- <i class="i-clock"></i> **Answer needed:** a strip with the time left and the buttons **Accept order** and **Reject order**. It shows only while the order waits for your answer.
- <i class="i-flag"></i> **Next step:** what the order needs from you now, for example **Mark ready**.
- <i class="i-package"></i> **Items in this order:** each item with its photo, quantity, price and any discount. Select the photo to see it larger.
- <i class="i-user"></i> **Customer:** the customer's code and first name. You never see the full name, phone number or address: Mondapac's courier has them. You cannot write to the customer from the panel. If they must know something, contact Mondapac.
- <i class="i-map-pin"></i> **Fulfilment:** how the customer chose to get the order: **Pickup in person**, **Instant, under 2 hours**, **Same day** or **Scheduled**. A scheduled order also shows its **Window**.
- <i class="i-receipt"></i> **Totals:** the items, discounts and delivery.
- <i class="i-pencil"></i> **Notes:** messages for your own team.
- <i class="i-clock"></i> **Activity:** when the order was paid, marked ready, shipped and delivered, and any refunds.

## Take an order through its steps

1. Check the items, then select **Accept order**. The customer is told.
2. Select **Print packing slip** if you pack from paper.
3. Pack every item. If one is missing, see [Reject an order or mark items unavailable](/seller/sales/reject-or-unavailable/) before you go on.
4. Select **Mark ready**. This acts at once and cannot be undone. Do not wait too long: if an order is not marked ready in time, Mondapac cancels it and refunds the customer in full, and the refund comes out of your earnings.
5. For a delivery, Mondapac arranges the courier. Keep the order packed, and chilled or frozen goods cold, until the courier has it. The status then becomes **Shipped**. If nobody comes, contact Mondapac with the order number. For a pickup, [check the customer's code](/seller/sales/pickup/) when they come.

Sometimes the page says "The courier is running late" with a new expected time. The customer sees the same time on their order. If the courier has not collected the order yet, keep it packed and cold. This is off by default: it starts when Mondapac Drive is switched on.

You may see **Mark as delivered** on an order that is already shipped. Use it only when you know that the customer has the order. It is recorded at once and cannot be undone.

## Leave a note for your team

1. Go to **Notes** and write the note, for example "Second box is in the cool room".
2. Select **Add note**. Your name and the time are added.

Only your team sees notes. They are never shown to the customer. Do not write private details of the customer in them.

## Tell somebody which order you mean

Select **Copy order reference** at the top, then paste it into your message. Use this whenever you contact Mondapac about an order.

## Example: a note that saves a delivery

Omar accepts order MP-7K3D-9QXA-1 in the morning and packs half of it. The bread comes out of the oven at 11:00, after his shift ends. He writes the note "Bread is ready at 11, then mark ready". Lena opens the order at 11:05, reads the note, adds the bread and selects **Mark ready**.

## If something goes wrong

| You see                                                | Why                                                                      | What to do                                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| "Order not found"                                      | The address is wrong, or the order belongs to another store              | Go back to **Orders** and open it from the list                                                       |
| "This order has already moved on."                     | A colleague or the customer changed it while your page was open          | Reload the page                                                                                       |
| "The customer cancelled this order and was refunded."  | The customer changed their mind before you marked the order ready        | Prepare nothing. The items are added back to your stock                                               |
| "Mondapac is still assigning a courier."               | No courier has taken the delivery yet                                    | Keep the order packed. You do not need to do anything                                                 |
| "The customer's code is not ready yet."                | The order is only seconds old                                            | Look again in a minute                                                                                |
