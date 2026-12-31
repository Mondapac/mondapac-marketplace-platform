---
title: Payout account
description: Connect your bank account through Stripe, so you can be paid.
reviewed: 2026-12-31
covers:
  - seller:/accounting/payout-account
sources:
  - apps/seller/messages/en.json#payout
  - apps/seller/src/payout/**
---

Mondapac pays you through Stripe, a payment company. You give your bank details to Stripe, not to Mondapac. You can sell before this is done, but we cannot pay you until it is.

- <i class="i-wallet"></i> **Where:** in the menu, under **Accounting**, select **Payout account**.
- <i class="i-users"></i> **Who can use it:** only the owner of the store.

![The Payout account page of a store that has not connected an account. It asks to turn on two-step sign-in first](../../../../assets/seller/payout-account.webp)

## Before you start

- <i class="i-shield-check"></i> Turn on two-step verification under [Security](/seller/settings/profile-and-security/). You are asked for a code from your authenticator app.
- <i class="i-user"></i> Have an identity document ready.
- <i class="i-briefcase"></i> Have your ABN, and the BSB and account number of the business account.

## Connect your bank account

1. Select **Connect payout account** and enter the code from your authenticator app. Stripe opens.
2. Answer the questions of Stripe about you, your business and your bank account.
3. When you finish, you come back to Mondapac.
4. Select **Check status**. Stripe can need some time to check your details.

If you stop halfway, open the page again and select **Continue on Stripe**.

## If you have paid orders and no account

Connect your account soon after your first order. This is what happens when it is not ready:

1. You get an email, and a notice on the **Dashboard** and on the page **Payout account**, with the last day. You have at least 30 days after your first paid order.
2. A reminder comes some days before the last day.
3. After the last day, buyers cannot buy from your store. The orders you already have go on.
4. Later, at least 60 days after the first paid order, a person on our team may review your case. If so, your payouts stay on hold until the review is finished, even if your account is ready before that.

We hold your money for you until we can pay it. When Stripe has approved your account, buyers can buy again within about 15 minutes. While Stripe is checking and you have nothing left to do, your sales do not stop.

We never ask for your bank details by email.

:::note[Off by default]
The emails, the notice, the stop of sales and the review are built but switched off.
:::

## Keep your payouts coming

We check these before every payout, also when your account is **Enabled**:

- <i class="i-shield-check"></i> **Two-step verification** is on for the owner of the store. If a store has more than one owner, each of them needs it.
- <i class="i-briefcase"></i> **Your ABN is active** in the business register. You do not need to send anything.

If a check does not pass, your money stays in your balance and [Earnings](/seller/accounting/earnings/) says why. It goes out with a later payout, once the check passes.

:::note[Off by default]
The check of your ABN is built but switched off. Until we connect the business register, only two-step verification is checked.
:::

## What the status means

| Status                                              | What it means                                   | What you do                                                     |
| --------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------- |
| <i class="i-link"></i> **Not connected**             | You have not started                            | Select **Connect payout account**                               |
| <i class="i-pencil"></i> **Not started**            | The account exists, but Stripe has no details   | Select **Continue on Stripe**                                   |
| <i class="i-clock"></i> **Pending**                 | Stripe is checking your details                 | Wait, or add what it asks for                                   |
| <i class="i-check"></i> **Enabled**                 | You can be paid                                 | Nothing                                                         |
| <i class="i-alert-triangle"></i> **Restricted**     | Stripe needs more information                   | Select **Review details on Stripe**                             |
| <i class="i-ban"></i> **Rejected**         | Stripe did not approve the account. We cannot pay into it | Contact Mondapac support                                        |
| <i class="i-ban"></i> **Closed**         | The account is closed for good | Select **Connect a new payout account**, see below                                        |

## Change your bank account

1. Select **Review details on Stripe** and enter your code.
2. Change the bank account on Stripe.

After a change, payouts wait for a time. This protects you if somebody else got into your account. The page shows until when. The change is listed under **Recent changes**.

The owner of the store also gets an email about every change, and when the payout account is closed. It goes to the address you sign in with, and it cannot be switched off. It never shows bank details and never asks for them.

## A change you did not make

If you get that email and did not change anything, act at once:

1. Open **Payout account**. Under **Recent changes**, select **This wasn't me** next to the change.
2. Select **Report and hold payouts** and enter the code from your authenticator app.
3. Change your password under [Security](/seller/settings/profile-and-security/). This signs out your other devices. Get new backup codes there too.

What happens then:

- <i class="i-ban"></i> We stop sending you money right away. The page says **Your payouts are on hold**.
- <i class="i-clock"></i> If the change is less than 14 days old, Stripe also stops paying money to your bank until 14 days after the change.
- <i class="i-users"></i> Our team looks into it with you. Your orders and sales go on.

If you find out that the change was yours after all, select **It was me** and enter a code. Your payouts stay on hold until our team has confirmed it with you.

:::danger[You cannot sign in]
If you cannot sign in, or you do not see **This wasn't me**, contact Mondapac support right away. Our team can report the change for you. Only our team can end such a report.
:::

## If your payout account is closed

A closed account cannot be opened again, but you can connect a new one:

1. Open **Payout account**. The status is **Closed**.
2. Select **Connect a new payout account** and enter the code from your authenticator app.
3. Answer the questions of Stripe again, as the first time.

When you add the bank account, payouts wait for a time, as after every change, and you get an email. If our team is still looking into a report about the old account, you can connect a new one after that. The page says so.

## Example: a first payout

Aisha connects her account on Monday. Stripe asks for a photo of her driver licence, and on Tuesday the status is **Enabled**. Her first orders were delivered the week before, and their holding period ends on Thursday. The next payout on [Earnings](/seller/accounting/earnings/) now shows an amount and a day.

## If something goes wrong

| You see                                         | Why                                               | What to do                                                             |
| ----------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| "Turn on two-step sign-in first"                | Your account has no second step                   | Select **Go to Security**, turn it on, then come back                  |
| "The Stripe link expired"                       | The link works for a short time only              | Open it again. What you filled in is kept by Stripe                    |
| "Some details are past due."                    | Stripe asked for something and did not get it     | Select **Review details on Stripe** soon, or payouts can stop          |
| "Your payouts are on hold"                       | A change was reported with **This wasn't me**     | Wait for our team, or contact Mondapac support                         |
| The status stays **Pending**                    | Stripe is still checking                          | Look at **Details still needed**. If it says **None**, wait            |
