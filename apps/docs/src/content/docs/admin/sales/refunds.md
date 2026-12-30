---
title: Refunds
description: Give money back for a part of an order, decide who bears the loss, and follow every refund.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/refunds
sources:
  - apps/admin/messages/en.json#orders.actions.refund
  - apps/admin/messages/en.json#orders.actions.loss-bearer-help
  - apps/admin/messages/en.json#orders.actions.problem
  - apps/admin/messages/en.json#refunds
---

You give a refund on the page of the order. The list **Refunds** shows all refunds and tells you which ones did not work.

- <i class="i-wallet"></i> **Where:** to refund, open the order. To follow refunds, select **Refunds** in the menu, under **Sales**.
- <i class="i-users"></i> **Who can use it:** admins who can refund orders. Others can read the list, if their role can see orders.

## Refund a part of an order

1. Open the order. At the store whose goods you refund, select **Refund…**.
2. For each item, type how many units go back.
3. If the delivery fee goes back too, type the amount. The panel shows how much is left.
4. Choose a **Reason**, for example **Damaged** or **Not received**.
5. Choose **Who bears the loss**.
6. Tick "I understand the customer gets this money back and it can't be undone."
7. Select **Refund**.

![The window for a refund: units of each item, the delivery fee, the reason and who bears the loss](../../../../assets/admin/daily/refund-dialog.webp)

The panel works out the amounts from the prices and the tax of the day of the order. You cannot type an amount for goods.

## Who bears the loss

This choice decides whose money it is. Think before you choose.

| Choice | What happens | When |
| --- | --- | --- |
| <i class="i-store"></i> **Seller** | The price of the goods comes off the earnings of the store. A delivery fee you give back is paid by Mondapac when Mondapac's courier delivers | The store sent a wrong or damaged item, or could not deliver what it sold |
| <i class="i-briefcase"></i> **Platform** | The store keeps its share, and Mondapac pays | The courier lost it, we made a mistake, or it is a kind gesture |

For **Platform** the panel asks why: **Platform error**, **Lost by the carrier**, **Can't be recovered from the seller**, **Fraud**, **Goodwill** or **Other**.

:::caution[It cannot be undone]
The money goes back to the card first. What was paid with store credit goes back as store credit, within minutes. Nobody can call it back. Check the store and the number of units twice. The buyer gets an email when the refund has gone through.
:::

## Follow the refunds

![The list of refunds with their state, amount, reason and who asked for them](../../../../assets/admin/daily/refunds.webp)

- <i class="i-clock"></i> **Waiting for Stripe**: the refund was sent, and the answer is not here yet. Usually it takes minutes.
- <i class="i-check"></i> **Refunded**: done. A bank can still need some days to show it to the buyer.
- <i class="i-alert-triangle"></i> **Refused by Stripe**: nothing went back. A person has to look at it.

**Requested by** says who started it: an admin, the store, the buyer or the platform itself. **Seller ledger** says **Waiting** while the refund is not yet in the books of the store. Choose this column under **Columns**.

## A refused refund

1. Open the tab **Refused by Stripe** and select **View order**.
2. Look at the refunds in the card **Payment**. The refused refund gave nothing back, so the same amount can still be refunded. A usual cause is a card that was closed.
3. Try again with **Refund…** on the order. If it is refused once more, copy the **Stripe refund ID** from the row menu, if it is there, or the order number, and give it to your finance team.

## Example

Ana got one broken jar out of three, each for $12.00, from Taringa Fresh Produce. You refund one unit, leave the delivery fee empty, choose **Damaged** and **Seller**, and tick the box. $12.00 goes back to her card. The store's earnings go down by $12.00, and the store gets back the commission on it.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Refunds are switched off for this Market." | They were switched off for the whole market | Tell the technical team. It is not a setting in the panel |
| "A refund is not finished yet. Try again in a few minutes." | One refund of this store's part is still on its way | Wait, then reload |
| "That's more than is left to refund." | Somebody refunded before you | Reload, and check **Refunds** on the order |
| "This order has no recorded tax for an item or the delivery fee, so it can't be refunded here. Ask finance." | An old order without tax details | Ask your finance team |
| "Stripe refused the refund. Nothing went back." | The card or the bank said no | Follow the steps for a refused refund |
