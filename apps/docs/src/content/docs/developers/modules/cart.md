---
title: cart
description: The cart of a guest or a buyer, and the things saved for later.
reviewed: 2026-12-30
covers:
  - module:cart
sources:
  - apps/api/src/modules/cart/domain/cart.ts
  - apps/api/src/modules/cart/contracts/cart.facade.ts
---

`cart` keeps a list of what the buyer wants to buy: which offer, which variant, how many. It keeps no price and holds no stock. Both are asked again every time the cart is shown.

## Main ideas

- <i class="i-user"></i> **Owner.** A cart belongs to one account, or to one guest. For a guest the browser holds a secret token, and we keep only its hash.
- <i class="i-package"></i> **Line.** One variant of one offer, and a number. The price at the moment of adding is kept only to say "the price changed since you added this".
- <i class="i-star"></i> **Saved for later.** For signed-in buyers. It is a list without a number.

A cart is active, or merged. When a guest signs in, the lines of the guest cart go into the account's cart, and the guest cart is closed. If the account has no cart yet, the guest cart becomes its cart.

## What talks to it

- The buyer site, through [its endpoints](/api/reference/cart/site/).
- `ordering` reads the lines at checkout and clears the ones that were bought.
- `notifications` asks for carts that stand still, for the reminder email.
- An admin with the right permission sees a buyer's cart on the customer page.

To answer, it asks `catalog` (is it still sold?), `pricing`, `promotions`, `inventory`, `sellers` and `tax`. If one of them cannot answer, the line says so. The cart never invents a price.

## Example

Ali is not signed in and adds 2 loaves. He signs in, and his account already has 1 of the same bread. The merge gives one line with 3, or fewer if fewer are left or the Market's limit for one line is reached. The limit of the store for each buyer is checked later, at checkout. The site shows one cart, and the guest token no longer works.

## When you change it

- Never store a price or a tax and show it later.
- An answer of the cart is what the buyer sees, so a new reason needs words on the site.
- Adding must be safe under a double click. Say the new number of a line, not "one more", when you change it.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A line says it is not available | The offer, the stock or the store's hours. The reason is in the answer |
| The guest cart is empty after some days | Guest carts are deleted after a while without use |
