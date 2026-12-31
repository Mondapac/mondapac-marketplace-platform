---
title: Cart
description: What the cart does with several stores, prices that change, and guests, and which messages a buyer can see.
reviewed: 2026-12-31
sidebar:
  order: 1
covers:
  - web:/cart
  - web:/account/lists
sources:
  - apps/web/src/cart/**
  - apps/web/src/account/lists.tsx
  - apps/web/messages/en.json#cart
---

The cart collects products of several stores and gets them ready for checkout. It does not keep any goods for the buyer: stock is held only when the buyer pays.

- <i class="i-receipt"></i> **Where on the site:** `/cart`, and a small cart that opens from the header on every page.
- <i class="i-users"></i> **Who sees it:** everyone. A guest's cart is kept with a cookie in the browser, an account's cart with the account.

![The cart with products grouped by store. Two stores are below their smallest order, and the summary says how much is missing](../../../../assets/buyer/cart.webp)

## What it works out

- <i class="i-store"></i> **A group for each store,** with its logo, its products and its smallest order. A store without a logo has a shop icon there, also at checkout. Checkout stays closed while one store is below it.
- <i class="i-tag"></i> **The price of now.** The server works out every amount again. If a price changed, the line says the old and the new one.
- <i class="i-ban"></i> **Not available right now:** products that are sold out, hidden or from a closed store. They are not in the total.
- <i class="i-zap"></i> **Discounts:** the best one for the buyer comes off each product by itself. One code or coupon can be added.
- <i class="i-map-pin"></i> **No delivery price yet.** It needs an address and comes at checkout.

A cart takes several stores. There is a setting **Cart mode** for one store in each cart, but the cart does not follow it yet. Only the shopping assistant does.

## A guest who logs in

The guest's cart is added to the cart of the account. If both hold the same product, the number goes up, but never above the stock. **Saved for later** of a guest stays in that browser, and that of an account is on all devices.

## Example

A buyer says: "My total jumped by $4." Aisha asks what the cart says. It shows **Price updated**: the honey was on special until midnight. The special price is over, so the cart uses the normal price. Nobody was charged anything.

## If something goes wrong

| What the buyer sees | Why | What to say |
| --- | --- | --- |
| **Minimum order not reached** | One store is below its smallest order | Add something of that store, or remove its products |
| "This code does not work." | The site does not say more, so that nobody can guess codes | Look the code up under **Promotions** or **Coupons** in the admin panel: its dates, its uses and for whom it is |
| "This code has ended." | The last day is over, or all uses are gone | Offer another one if you may |
| The cart is empty on another device | The buyer was not logged in on the first one | Log in on both |
| Products came back after paying | The payment did not go through | Look at the order first, see [Checkout and payment](/buyer-site/buy/checkout-and-payment/) |
