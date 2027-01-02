---
title: One order
description: Read an order, help with its delivery, cancel it, refund it, write a note and print its papers.
reviewed: 2027-01-01
sidebar:
  order: 2
covers:
  - admin:/orders/[orderId]
  - admin:/orders/[orderId]/document
sources:
  - apps/admin/messages/en.json#orders.actions
  - apps/admin/messages/en.json#orders.delivery
  - apps/admin/messages/en.json#orders.notes
  - apps/admin/messages/en.json#orders.documents
---

Everything about one order stands on one page: what was bought from which store, the payment, the delivery, the refunds and your team's notes.

- <i class="i-receipt"></i> **Where:** open **Orders**, and select an order number.
- <i class="i-users"></i> **Who can use it:** admins who can see orders. A refund, a courier and a pickup code each need a permission of their own. A button you may not use is not shown.

![One order: the progress of the store, the goods, and the customer and the activity beside them](../../../../assets/admin/daily/order.webp)

## What the page holds

- <i class="i-package"></i> **One card for each store**, "Seller order 1 of 2". It holds the goods, the progress and the delivery of that store.
- <i class="i-wallet"></i> **Payment**: the state, what was paid by card, and what with store credit. **Payment reference** is the number to search for at Stripe. The refunds of the order are listed here too.
- <i class="i-user"></i> **Customer**: the name leads to the page of the customer.
- <i class="i-file"></i> **Documents**: the order confirmation, the invoices and the credit notes.
- <i class="i-clock"></i> **Activity**: what happened, and when.
- <i class="i-lock"></i> **Audit log**: links at the top, on the part of each store and on each refund. They show who changed what. You see them only if your role may open the [audit log](/admin/audit-logs/activity/).
- <i class="i-pencil"></i> **Internal notes**: only admins see them. The buyer and the store never do.

## Help a delivery that is stuck

The part shows **Delivery needs a look** and says why.

![A part of an order whose delivery needs a look, with the last news of the courier](../../../../assets/admin/daily/order-delivery.webp)

1. Read the **Delivery** card: which courier, its last status, and **Open tracking**.
2. If no courier could take it, or the courier failed or cancelled, select **Book another courier…** on that part, then **Book another courier**, and type your two-step code if you are asked. The platform picks a different courier.
3. If the panel says that the courier may already hold a booking, call the courier first. Then select **Mark as checked…** and choose what you found, for example "The parcel was delivered". This only clears the flag. It books nothing.

After a failed delivery, Mondapac Drive can send the same courier to the door again. The **Delivery** card then goes from **Delivery failed** back to **On the way**, and **Delivery needs a look** stays until the parcel is delivered. Do not book another courier while it is on the way.

A delivery with the mark **Late** is not stuck. The courier said that it will miss the promised time, and the card shows when it **Was due** and the **New expected time**. The buyer and the store see the new time too, so you only act when it passes.

After the delivery, **Proof of delivery** says how the parcel was handed over: with a PIN from the buyer, with a photo, or without either. If the courier measured it, the **Temperature at the door** stands below. For the photo itself, ask the courier.

:::note[Off by default]
Only Mondapac Drive sends delays, the way of handing over and a second attempt, and Mondapac Drive is switched off today.
:::

:::note[Who pays for the new courier]
The buyer never pays more. If the new courier costs more than the buyer paid, Mondapac pays the difference.
:::

**Fleet cost** shows what a delivery cost Mondapac. Under **Charged by the courier** you read what the courier says it charged, next to the courier quote at checkout. Waiting time, a cancellation and money given back each stand on a line of their own, and so do the charges of a courier that was replaced. **Courier charges over the cap** means that the charges passed the quote by more than the limit of the market. You get a notice then. A courier usually charges a ride when it is delivered, and a delivered order does not stand under **Cost over cap**, so open the order from the notice. Only Mondapac Drive sends its charges, and it is off by default.

## Give a new pickup code

The buyer collects an order with a code. If the code is lost, or was typed wrongly too often, select **Issue a new pickup code…** on that part, then **Issue new code**. You type your two-step code. The old code stops working. The buyer reads the new one on the page of the order. You do not see it, so never promise to read it out.

## Cancel the whole order

While no store has marked its part ready, you can stop everything at once.

1. At the top of the page, open **More order actions** and select **Cancel and refund**.
2. Choose a **Reason** and **Who bears the loss**. With **Seller**, the price of the goods comes off the earnings of the store. With **Platform**, Mondapac pays, and you choose why.
3. Tick "I understand the customer gets this money back and it can't be undone."
4. Select **Cancel and refund**.

Every item and the delivery fee go back the way the buyer paid. The buyer gets an email when the money has gone back. The stores can no longer mark their part ready. If a store has already marked its part ready, you cannot select it and the menu says why. Then refund each part. See [Refunds](/admin/sales/refunds/).

## Write a note

Type under **Internal notes** and select **Add note**, for example "Buyer called at 3 pm, parcel stands at the neighbour." Write only what the next person needs. A note stays with the order and has your name.

## Print the papers

1. Under **Documents**, select **View**. The order confirmation opens as a page.
2. Select **Print**, or **Download PDF**.

![The order confirmation, ready to print](../../../../assets/admin/daily/order-document.webp)

The order confirmation is not a tax invoice, and it says so. Real invoices are explained in [Invoices of an order](/admin/accounting/invoices-of-an-order/).

## Example

A buyer writes that nothing came. You open the order. The part of Kedron Family Butchers says "The courier could not deliver this order, or it is being returned." You call the store and ask whether the parcel is back. It is, so you select **Book another courier…**, and the answer is "Another courier has the delivery now." You add the note "Second courier booked, buyer told", and write to the buyer that a new courier is on the way.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "No other fleet could take this delivery. The flag stays, so you can try again later." | No courier is free or serves the address | Try again later, or refund the part |
| "This part can no longer be rebooked. It may have a courier on the way, or it was refunded." | The delivery has moved on | Reload the page |
| "A seller has started on this order. Refund each seller instead." | A store has marked its part ready, or it is on its way | Refund the parts one by one |
| "Customer details are hidden for your role." | Your role cannot see customers | Ask a colleague who can |
| "The document list didn't load." | A short fault | Reload the page |
