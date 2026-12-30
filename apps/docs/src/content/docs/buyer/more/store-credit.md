---
title: Store credit
description: See the money you have with Mondapac, when it ends, and how to pay with it.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - web:/account/credit
offByDefault:
  switch: The customer wallet, and paying with store credit
  where: Admin panel, Settings, Customer wallet. Paying with it also needs wallet.spendAtCheckout.enabled in config/markets/AU.json
  before:
    - Paying with store credit was tried from start to end
    - The confirmation code for store credit is on (identity.creditConfirmation.enabled in the Market file)
    - The email to a buyer about credit that is taken back exists
sources:
  - apps/web/messages/en.json#account.credit
  - apps/web/messages/en.json#checkout.credit
  - apps/web/src/account/credit.tsx
  - apps/web/src/checkout/credit-box.tsx
---

Store credit is money you have with Mondapac. You can get it as a refund, when you ask for that, or from an offer. You spend it on a later order.

- <i class="i-wallet"></i> **Where:** in your account, select **Store credit**. You also see it on the page **Rewards**.
- <i class="i-users"></i> **Who can use it:** you, when you are logged in and your email is confirmed.

![The page Store credit with the amount to spend](../../../../assets/buyer/store-credit.webp)

## Read your credit

- <i class="i-check"></i> **Available to spend:** what you can use now.
- <i class="i-clock"></i> **Set aside for orders in progress:** part of an order you have not finished paying. If the order is not paid, it comes back.
- <i class="i-calendar"></i> **Ending soon:** credit from an offer has a last day. The page shows the amount and the day.

## Pay with it

1. At checkout, turn on **Use store credit for this order**.
2. Read the two amounts: what comes from your credit, and what your card pays.
3. If we ask you to confirm that it is you, type the 6-digit code from our email.
4. Select **Pay**, or **Pay with store credit** when the credit pays everything.

If a store cannot fill its part, the money goes back the way you paid: to your card, to your credit, or both.

## Example

Alex has $12.50 of credit and an order of $40.00. Alex turns on the credit. The page shows $12.50 from the credit and $27.50 by card. Later the bakery cannot supply its bread for $6.00. Only this money goes back, to the credit, to the card or to both.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **You can't use store credit at checkout yet.** | Paying with it is not offered at the moment. Your credit stays | Pay by card |
| **No store credit here** | Store credit is not offered at the moment | Pay by card |
| "Your sign-in details changed recently." | You changed your password or email. We keep your credit closed for a while, for your safety | Pay by card, or wait until the time on the page |
| "Your email address is not confirmed yet" | We must be sure that the account is yours | Confirm your email, or pay by card |
| "Too many wrong codes today." | The code was wrong several times | Pay by card, or try again later |
