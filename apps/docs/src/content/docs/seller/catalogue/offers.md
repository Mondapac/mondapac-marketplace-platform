---
title: Offers
description: Put a product on sale with your own price, stock and badges.
reviewed: 2026-12-26
covers:
  - seller:/offers
  - seller:/offers/[offerId]
  - seller:/offers/[offerId]/edit
  - seller:/offers/[offerId]/variants
sources:
  - apps/seller/messages/en.json#catalog.offers
  - apps/seller/messages/en.json#catalog.addOffer
  - apps/seller/messages/en.json#catalog.badges
  - apps/seller/src/catalog/offer-detail.tsx
---

An **offer** is what customers buy from you. It joins a product with your price, your stock, the condition of the goods and your badges. Several stores can each have an offer on the same product.

- <i class="i-tag"></i> **Where:** in the menu, under **Catalogue**, select **Offers**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see offers. Changing prices and stock each need their own permission.

![The Offers page. Tabs for each stage, and a row for each offer with its SKU, status, price and stock](../../../../assets/seller/offers.webp)

## What the status means

| Status                                                       | What it means                               | What you do                                          |
| ------------------------------------------------------------ | ------------------------------------------- | ---------------------------------------------------- |
| <i class="i-pencil"></i> **Draft**                           | Only your team sees it                      | Set a price and stock, then submit it                |
| <i class="i-clock"></i> **Waiting for review**               | We are checking it. You cannot change it    | Wait for our answer                                  |
| <i class="i-alert-triangle"></i> **Changes needed**          | We found something to correct               | Read the reason, edit the offer and submit it again  |
| <i class="i-check"></i> **Published**                        | It is on sale                               | Keep the price and stock right                       |

An offer can be **Published** and still not be on sale. The page of the offer then says why, for example because a certificate has ended or the product was retired.

## Sell a product that is already on Mondapac

Add a [stock location](/seller/settings/stock-locations/) first. Without one you cannot type any stock.

1. On **Offers**, select **Add offer**.
2. Search by name, brand, category or barcode. To find many at once, select **Paste barcodes**.
3. Tick the products you want to sell and select **Sell these**. We make a draft offer for each one.
4. Type a price and the stock for each size, then select **Save drafts**.
5. Open each draft and check it. **Handling** must be set, for example Fresh. New drafts copy it from your last offer, so your first offer has none: select **Edit offer**, choose one and save.
6. Select **Submit offer**.

You see only products of the business activities your store is approved for.

## The page of an offer

- <i class="i-tag"></i> **Your offer:** the SKU, the condition, the description, and how you handle the goods.
- <i class="i-list-checks"></i> **Sizes, prices and stock:** one row for each size. See [Prices](/seller/catalogue/prices/) and [Stock](/seller/catalogue/stock/).
- <i class="i-shield-check"></i> **Badges:** for example Halal. A badge needs an approved certificate.
- <i class="i-clock"></i> The box that tells you if the offer should go on sale when you submit it, or if we check it first.

![The page of one offer. A table of sizes with the price, what the store receives and the stock of each one](../../../../assets/seller/offer.webp)

## Choose how you handle the goods

The **Handling** tells customers how the goods reach them:

| Handling            | Use it when                                                     |
| ------------------- | --------------------------------------------------------------- |
| **Sealed original** | You sell the maker's sealed pack, unchanged                     |
| **Repacked**        | You open a larger pack and put the goods into your own          |
| **Prepared**        | You prepare the goods, for example marinated meat               |
| **Fresh**           | You sell fresh goods, for example fruit or meat cut to order    |

Tell the truth here. A badge can depend on it, and we check offers that are not **Sealed original**.

## Add a badge

1. Open the offer and go to **Badges**.
2. Select **Add the Halal badge**, or the badge of another certificate that you hold.
3. Wait if the badge says **Waiting for our check**. It goes on the offer when we approve it.

If you have no approved certificate, the page shows what each badge asks for and links to [Certificates](/seller/settings/certificates/). When a certificate ends, an offer with its badge goes off sale until you renew the certificate or select **Sell without this badge**.

## Take one size off sale

Under **Sizes you sell**, untick the size and save. It keeps its price and stock, and you can put it back at any time. At least one size must stay on sale.

If a size you sell does not exist on a Mondapac product, select **Request a size**. We tell you the answer by email.

## Delete an offer

You can delete an offer on a product that was already on Mondapac. An offer on your own product cannot be deleted here. If you never sent that product for review, open the product and select **Delete product**: its offer goes with it. If you did send it, set the stock to 0, or contact Mondapac.

1. Open the **⋯** menu of the offer and select **Delete…**.
2. Type the SKU to confirm. If you are asked, enter the code from your authenticator app.

You cannot bring a deleted offer back. To stop selling for a while, set the stock to 0 instead. If some units are held for orders, set it to the number shown as **Lowest you can set**: no new customer can buy, and you still send the orders you have.

## Example: selling a known brand of rice

Yusuf wants to sell a brand of basmati rice that other stores already sell. He selects **Add offer**, scans the barcode into the search box and finds the 5 kg bag. He ticks it, selects **Sell this**, types $24.90 and 30 bags, and saves. The box on the offer says "Should go on sale when you submit". He submits, and the rice is on sale.

## If something goes wrong

| You see                                                               | Why                                                      | What to do                                                                 |
| --------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| "Your first offers are being reviewed"                                | We look at the first offers of every new store           | Wait. The bar shows how many are done                                      |
| "Your shop has no business activity yet"                              | We do not know yet what you may sell                     | Select **Request a change…** and ask us to add one                         |
| "you already use this product code as a SKU"                          | Another of your offers has the same SKU                  | Give each offer its own SKU                                                |
| "A certification tag is suspended"                                    | The certificate behind the badge ended or was withdrawn  | Renew the [certificate](/seller/settings/certificates/), or sell without the badge |
| "This offer was taken off sale because …"                             | We found a problem after it went on sale                 | Correct it and submit it again. Orders already placed still go out         |
