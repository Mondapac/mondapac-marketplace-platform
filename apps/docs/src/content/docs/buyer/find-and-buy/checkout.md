---
title: Checkout and payment
description: Choose the address and the delivery of each store, pay once, and know that the order went through.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - web:/checkout
  - web:/checkout/confirmation
  - web:/checkout/not-completed
  - web:/checkout/success
sources:
  - apps/web/messages/en.json#checkout
  - apps/web/src/checkout/checkout-page.tsx
  - apps/web/src/checkout/delivery-section.tsx
  - apps/web/src/checkout/payment-section.tsx
  - apps/web/src/checkout/payment-result.tsx
---

At checkout you choose where and how you get your order, and you pay once for all stores. **Your card is charged the full amount when you select Pay.**

- <i class="i-lock"></i> **Where:** in your cart, select **Checkout**.
- <i class="i-users"></i> **Who can use it:** you need an account. If you are not logged in, you do it on the way, and your cart is kept.

![Checkout with the delivery address, the delivery methods of a store and the order summary](../../../../assets/buyer/checkout.webp)

## Place your order

1. **Delivery address:** the first time, select **Add delivery address**, fill it in and select **Save and deliver here**. Later you only check it. To use another one, select **Change**, choose an address and select **Deliver here**.
2. **Delivery method:** choose one for each store. You see the price of each before you pay.
3. **Note for the store (optional):** select **Add a note for this seller**, for example "please ring the bell". A note is for the delivery or the packing only. The store cannot promise to follow it.
4. **Payment method:** type the details of your card, or use Apple Pay or Google Pay when your device offers it.
5. Read the total and select **Pay**. The button shows the amount.

The page says **Thank you** with the number of your order, and we send a confirmation by email.

## The ways to get your order

| Method | What it means |
| --- | --- |
| <i class="i-store"></i> **Pickup** | You collect it at the store. It is free |
| <i class="i-zap"></i> **Instant** | A courier takes it as soon as the store has it ready |
| <i class="i-clock"></i> **Same day** | It comes today, if you order before the time that the page shows |
| <i class="i-calendar"></i> **Scheduled** | You choose the day and the hours |

A store may offer only some of them. If a method cannot be used, the page says why.

## How safe is my card?

The card fields belong to Stripe, a payment company. The details go straight to it. Mondapac never sees or stores your card number. Your bank may ask you to confirm the payment in its app.

## If a store cannot supply its part

You pay the full amount at once. If a store later cannot fill its part, you get the money for that part back, the way you paid. The other stores go on with theirs.

## Example

Sara buys bread and meat. For the bakery she chooses **Pickup**, because it is on her way. For the butcher she chooses **Scheduled**, Friday between 4 and 6 pm, for $8.90. The bread is $31.50 and the meat $41.00, so with the delivery she pays $81.40. She selects **Pay** and gets one order with two parts.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Your card was declined." | Your bank refused the payment. **Nothing was charged** | Check the details, ask your bank, or use another card |
| **Payment not completed** | The payment was stopped. You were not charged and your cart is saved | Select **Try paying again** |
| "We are still confirming your payment." | The answer of the bank is late. Your card may already be charged | **Do not pay again.** Select **View your orders** and look again in a few minutes. If the order is not there, contact support |
| "We are confirming your payment." | After you paid, the answer of the bank needs some more time | Select **Check again**, or open your orders. Do not pay again |
| "Your total changed." | A price changed while you were at checkout | Read the new total and select **Pay** again if you agree |
| "We do not deliver to … yet." | The address is outside our area | Choose another address |
| "This store can't take your order right now." | The store is closed for a while | Try later, or remove its products in the cart and order from the others |
| "You were signed out." | You were away for a long time | Log in again. Your cart is kept |
