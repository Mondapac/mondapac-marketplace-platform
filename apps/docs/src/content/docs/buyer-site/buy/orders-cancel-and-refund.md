---
title: Orders, cancel and refund
description: What a buyer sees of an order, until when they can cancel, and how money goes back.
reviewed: 2027-01-01
sidebar:
  order: 4
covers:
  - web:/account/orders
  - web:/account/orders/[id]
  - web:/help/returns
sources:
  - apps/web/src/account/orders.tsx
  - apps/web/src/account/order-details.tsx
  - apps/web/src/account/live-orders.ts
  - apps/web/messages/en.json#account.order
  - apps/web/messages/en.json#account.part-status
---

A buyer sees one order. Behind it, each store has a part of its own with its own status. When you talk to a buyer, ask first which store it is about.

- <i class="i-clipboard"></i> **Where on the site:** `/account/orders`, then one order.
- <i class="i-users"></i> **Who sees it:** only the buyer who placed it.

![The page of an order with the progress of a store, the button Cancel this part and the address for the pickup](../../../../assets/buyer/order.webp)

## The words the buyer sees

| Buyer site | What happened | Who acts next |
| --- | --- | --- |
| **Waiting for the seller to accept** | Paid. The store has a deadline | The store |
| **The seller is preparing it** | Accepted | The store |
| **Ready, confirmed by the seller** | Packed | The courier, or the buyer for a pickup |
| **Out for delivery** | The courier has it | The courier |
| **Delivered**, **Collected** | Done. The time for returns begins | Nobody |
| **Declined by the seller, refunded** | The store rejected it | Nobody. The refund runs |
| **Not fulfilled in time, refunded** | The store missed a deadline, or nobody collected a pickup | Nobody. The refund runs |
| **Cancelled** | The buyer, the team or the system cancelled it | Nobody. The refund runs |

## Until when can a buyer cancel?

Until the store marks the part ready. **Cancel this part** gives the full price back with the delivery, and nobody has to approve it. The other stores go on. After that the button is gone, and the buyer writes to us through **Get help with this order**.

## Orders the platform cancels by itself

- <i class="i-clock"></i> The store did not accept in time.
- <i class="i-package"></i> The store accepted, but did not mark it ready in time.
- <i class="i-store"></i> The buyer did not collect a pickup in time. The code stops working.

In all three the buyer gets everything back.

## How the money goes back

- To the way the buyer paid: the same card, or store credit if credit was used.
- We send it at once. The bank then needs 3 to 10 business days. **Say this to the buyer before they ask twice.**
- The buyer gets an email with the amount. The page of the order shows the end.

## Refund after the delivery

The team decides it in the admin panel, not the store. Refunds must be on for the Market, and you need the permission for them.

1. Open **Orders** and find the order by its number.
2. Look at the part of the store and compare it with what the buyer wrote. If something is not clear, ask for a photo.
3. Select **Refund…** at this part, and type how many of each item go back and any part of the delivery fee.
4. Choose the **Reason**, for example **Damaged** or **Not received**.
5. Check **Who bears the loss**. It stands on **Seller**: the amount then comes off the earnings of the store. If the store is not at fault, choose **Platform** and say why.
6. Tick the box and select **Refund**.
7. Answer the buyer with the amount, and say that the bank needs 3 to 10 business days.

## What buyers write most

| The buyer says | Check | Do |
| --- | --- | --- |
| "It is late" | The status of the part, and the courier if one has it. If the courier told us, the page of the order says the new expected time | Tell the buyer where it is. If the store missed its time, the platform cancels and refunds by itself |
| "It did not arrive" | Does the order say **Delivered**? Ask where the driver usually leaves things | Ask the courier. If it is lost, refund with **Not received** and choose **Platform**, when the store is not at fault |
| "I got the wrong product" | The items of the part, and a photo | Refund with **Wrong item**, and tell the store |
| "Something is missing or broken" | Which product, how many, and a photo | Refund that item only |
| "I am not happy with your answer" | What was said before | Give it to your manager. The site promises an answer within 10 business days |

## The pickup code

The order of a pickup shows 4 digits. The store types them when the buyer stands there. After too many wrong tries the code is locked, and the buyer selects **Get a new code**. **Never ask a buyer for the code, and never read it to anybody.**

## Example

A buyer writes: "I cancelled the bread, but my card still shows $32.90." Omid opens the order. The bakery's part is cancelled, and the refund of $32.90 went out an hour ago. He answers: "We sent the money back at 10:20. Your bank usually shows it within 3 to 10 business days." He does not start a second refund.
