---
title: Cart
description: Collect products from several stores, reach the smallest order of each, and save things for later.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - web:/cart
  - web:/account/lists
sources:
  - apps/web/messages/en.json#cart
  - apps/web/messages/en.json#account.lists
  - apps/web/src/cart/cart-page.tsx
  - apps/web/src/account/lists.tsx
---

One cart can hold products of several stores, and you pay for all of them at once. The cart shows each store on its own, because each one packs and sends its own part.

- <i class="i-receipt"></i> **Where:** select the cart at the top of any page, then **View cart**. On a phone, select **Cart** at the bottom.
- <i class="i-users"></i> **Who can use it:** everyone. Without an account the cart stays in this browser.

![The cart with products grouped by store. Two stores are below their smallest order, and the summary says how much is missing](../../../../assets/buyer/cart.webp)

## Change your cart

- <i class="i-plus"></i> **More or fewer:** use the plus and the minus beside a product. You cannot add more than the store has.
- <i class="i-trash"></i> **Remove** takes the product out.
- <i class="i-clock"></i> **Save for later** moves it below the cart. It is not in your order. **Move to cart** brings it back. In your account you find these products under **Saved lists**.

Nothing in a cart is kept for you. Price and stock can change until you pay.

## Reach the smallest order

Some stores ask for a smallest order. A line under the store says how much is missing, for example "Add $6.50 more to reach this seller's $30.00 minimum order." You have two ways:

- Select the button **Add** with the missing amount, beside the name of the store (on a phone, only a plus and the amount), and choose something from the same store.
- Remove the products of that store. The others can go on.

**Checkout** works when every store in the cart has reached its smallest order.

## See what you pay

**Order summary** shows the products and any discounts. The price of the delivery comes at checkout, when we know the address. All prices include any GST.

If you have a code, see [Offers, coupons and codes](/buyer/more/offers-and-coupons/).

## Use the cart on another device

Select **Save this cart** and log in. Your cart is then in your account, and you see it on your phone and your computer. What you had in the cart before you logged in is added to it.

## Example

Alex has bread for $24.00 from a bakery and meat for $41.00 from a butcher. The bakery asks for at least $30.00, so the cart says that $6.00 is missing. Alex adds a box of dates for $7.50 from the same bakery. Now both stores are ready, and **Checkout** opens.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Minimum order not reached** | One store is below its smallest order | Add something from it, or remove its products |
| **Price updated** | The store changed the price after you added the product | Look at the new price. Keep it or remove it |
| **Not available right now** | The product is sold out or hidden | It is not in your total. Remove it, or look again later |
| "Only 2 left" | The store has no more | Take 2, or look for the same product at another store |
