---
title: Invite friends
description: Share your link. You and your friend both get a reward after the first order.
reviewed: 2026-12-30
sidebar:
  order: 6
covers:
  - web:/account/invite
  - web:/invite/friend/[code]
  - web:/invite/[token]
offByDefault:
  switch: Buyer referral
  where: Admin panel, Marketing, Buyer referral, New invites
  before:
    - The tax adviser's answer on gifts and credit is recorded. Until then only a test can be published
    - The rewards and the monthly budget are published
sources:
  - apps/web/messages/en.json#account.invite
  - apps/web/messages/en.json#invite
  - apps/web/src/account/invite/invite-page.tsx
---

Do you like shopping here? Send your link to a friend who is new. After your friend's first order you both get a reward.

- <i class="i-users"></i> **Where:** in your account, open **Rewards**, then **Your invites**.
- <i class="i-user"></i> **Who can use it:** you, after your own first order.

![The page Invite friends with the link, the code and the QR code](../../../../assets/buyer/invite.webp)

## Invite somebody

1. Open **Invite friends** and select **Copy link**. You can also show the QR code or give your friend the code.
2. Your friend opens the link, creates an account and selects **Use the invite**.
3. Your friend places a first order. The page says whether it needs a smallest amount, and by which day it must be delivered.
4. Some days after the delivery, when the time to send something back is over, both of you get the reward.

We check every invite first, so it can take a few days more. The page also says for how many friends you can get a reward.

## Follow your invites

| Line | Meaning |
| --- | --- |
| **Joined, reward to come** | Friends who used your invite and whose order is not finished |
| **Rewarded** | Friends for whom you got your reward |
| **Rewards left** | For how many more friends you can get one |

You see numbers, not names.

## Did a friend invite you?

Open the link and create your account. If you only have the code, type it on your page **Invite friends** under **Did a friend invite you?**

## The invitation of a store

A store can also send you a link or a card. When you use it, the store becomes "your store", and it sees your first name and a code. It never sees your email. Select **No thanks** if you do not want this. Your account works just the same.

## Example

Alex sends the link to a colleague. The colleague creates an account and buys meat for $52.00. The order is delivered on Friday. When the time for returns is over, Alex and the colleague each find the reward under **Rewards**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This account can't use this invite." | The invite is only for people who are new here | Nothing. Your friend can invite somebody else |
| "This invite link is no longer valid." | The link was replaced or stopped | Ask your friend for a new link |
| "Your friend's invite has ended" | The first order did not come in time | You can still order, but without the reward |
