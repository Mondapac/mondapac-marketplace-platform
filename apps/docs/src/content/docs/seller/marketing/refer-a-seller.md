---
title: Refer a seller
description: Invite another shop to sell on Mondapac and pay a lower commission.
reviewed: 2026-12-26
covers:
  - seller:/refer-a-seller
sources:
  - apps/seller/messages/en.json#referrals
  - apps/seller/src/referrals/**
offByDefault:
  switch: Seller referral
  where: marketing.sellerReferral.enabled in the Market file, then the terms and the switch New invites in the admin panel on Seller referral
  before:
    - Rewards wait for the tax ruling.
---

You know other good shops. If one of them joins Mondapac with your code and sells well, you are rewarded with a lower commission. The new shop can get a reward too.

- <i class="i-briefcase"></i> **Where:** in the menu, under **Marketing**, select **Refer a seller**. You see it only while the program is open to your store.
- <i class="i-users"></i> **Who can use it:** the owner of the store, and members whose role gives access to it.

![The Refer a seller page. The invite code, the invite link with a Copy link button, and the QR code](../../../../assets/seller/refer-a-seller.webp)

## Invite a shop

1. Select **Create code** if you have none yet.
2. Read **How it works**. It tells you what you get, what the new shop gets, and the goal.
3. Select **Copy link** and send it to the owner of the shop, or let them scan the QR code.
4. The new shop opens the link and creates its account, or types the code under **Who told you about us?** in [step 1 of its setup](/seller/get-started/setup-steps/#who-told-you-about-us). It can do this until its store is approved, not later.

Only a shop that is new to Mondapac can use your code. It cannot be a second shop of your own.

## Follow the shops you invited

Under **Shops you invited**, each shop has a number. To protect the other shop, you never see its name or its sales.

| Status                                               | What it means                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| <i class="i-clock"></i> **Waiting**                  | It signed up. There is nothing for you to do                        |
| <i class="i-chart"></i> **On the way**          | It sells, and has not reached the goal yet                          |
| <i class="i-check"></i> **Reached**                  | It reached the goal. Your reward is shown beside it                 |
| <i class="i-flag"></i> **Ended**                      | The time is over, or the invitation was closed                      |

The goal counts only sales that were delivered and can no longer be returned. If another shop invited yours, your own progress is on this page as well.

## Example: the bakery next door

The terms on the page say: a new shop that delivers $5,000 of sales within 90 days brings you $100 off your commission. Karim sends his link to the bakery next door. It signs up, is approved, and reaches $5,000 after 11 weeks. His next commissions are lower until the $100 is used. He must use it within the number of months that the page shows. The amounts on your page can be different: Mondapac sets them.

## If something goes wrong

| You see                                                                | Why                                               | What to do                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| "Refer a seller is not available"                                      | The program is not open, or your role has no access | Ask the owner of the store, or try later                       |
| "Your invite code does not work while the program is closed."          | Mondapac has closed it to new shops               | Wait. Shops that already joined go on as before                  |
| "None: over your yearly limit"                                         | You are rewarded for a limited number of shops each year | The new shop still gets its own reward                    |
| The old code stopped working                                           | Somebody selected **New code…**                   | Send the code that the page shows now                            |
