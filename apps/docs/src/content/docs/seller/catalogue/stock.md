---
title: Stock
description: Keep the number of units right, so customers only buy what you have.
reviewed: 2026-12-26
covers:
  - seller:/offers/[offerId]/stock
sources:
  - apps/seller/messages/en.json#stock.levels
  - apps/seller/messages/en.json#catalog.size-details.stock
  - apps/seller/src/stock/**
---

The stock is the number of units customers can buy. When it reaches 0, customers can no longer buy the size. Mondapac lowers the number for every order, so you only change it when goods come in, or when your shelf does not match the panel.

- <i class="i-package"></i> **Where:** open an offer and go to **Sizes, prices and stock**. For an offer that is kept in several places, use the link **Stock by location**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them change stock.

![The Stock levels page of an offer. A number for each size at each stock location, and the units held for orders](../../../../assets/seller/stock.webp)

## Before you start

Stock is always kept at a place, for example your shop or your warehouse. Add at least one on [Stock locations](/seller/settings/stock-locations/).

## Change the stock

1. Count the units on the shelf. Include the ones that you have set aside for orders you have not sent yet.
2. Open the offer and find the size.
3. Type the number you counted. It replaces the old number; it is not added to it.
4. Select **Save changes**.

## What "held" means

Some units are held for customers who are paying now and for orders you have not sent yet. They are still on your shelf, but nobody else can buy them.

| Units                                   | Example |
| --------------------------------------- | ------- |
| **Units in stock**: what is on the shelf | 20      |
| **Held** for checkouts and orders       | 3       |
| Left for new customers                  | 17      |

You cannot set the stock lower than the number that is held. If you really have fewer, set it to the number shown as **Lowest you can set**, so that no new customer can buy, and [mark the missing items unavailable](/seller/sales/reject-or-unavailable/) on the order. The units stay held until that order has gone out. Count your shelf again after that.

## Know when to order more

- <i class="i-home"></i> **Stock watch** on the **Dashboard** lists what is out of stock and what is low.
- <i class="i-bell"></i> A notification tells you when an offer is low or has no units left.

## Example: a delivery arrives

The panel shows 4 bags of rice, 1 of them held. A pallet of 60 arrives. On the shelf are now 64 bags. Yusuf types **64**, not 60, and saves. Customers can buy 63.

## Change the stock of many offers

See [Edit many offers](/seller/catalogue/edit-many-offers/).

## If something goes wrong

| You see                                                      | Why                                                       | What to do                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------------- |
| "Add a stock location before you set stock levels."          | Your store has no stock location yet                      | Add one under **Settings**, **Stock locations**                  |
| "This stock changed somewhere else. We reloaded it"          | An order came in or a colleague saved while you typed     | Look at the new number, correct it if you need to, and save again |
| The number cannot be saved                                   | It is lower than the units held for orders                | Type at least the number shown as **Lowest you can set**         |
| A customer bought something you do not have                  | The number in the panel was too high                      | Set the stock to **Lowest you can set** and mark the item unavailable on the order. Count again after the order has gone out |
