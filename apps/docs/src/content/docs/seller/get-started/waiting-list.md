---
title: When your area is not open yet
description: Ask for one email that tells you when Mondapac takes sellers in your area.
reviewed: 2026-12-26
covers:
  - web:/sell/waiting-list
sources:
  - apps/web/messages/en.json#sell.area
  - apps/web/messages/en.json#sell.waiting
  - apps/web/src/sell/area-waiting-form.tsx
  - apps/web/src/sell/area-waiting-link.tsx
  - apps/api/src/modules/sellers/domain/area-waiting.ts
offByDefault:
  switch: Seller sign-up
  where: Admin panel, Settings, Seller sign-up. The check and the waiting list show only while sign-up is open.
  before:
    - The real Seller terms are published.
    - The Privacy policy names the seller waiting list.
---

Mondapac opens to sellers area by area. If your postcode is not open yet, leave your email address. We write to you once, when your area opens.

- <i class="i-layout"></i> **Where:** on the page **Sell on Mondapac**, at `/sell`, under **Is Mondapac open in your area?**
- <i class="i-users"></i> **Who can use it:** everybody. You do not need an account.

## Join the waiting list

1. Type your postcode and select **Check**.
2. If we do not take new stores there yet, the form **Hear when we open** appears. Type your email address and select **Email me when you open**.
3. Open the email from us and select **Confirm your email**. The link confirms your address for 48 hours.
4. On the page that opens, select **Confirm my email**. Now you are on the list.

If you do not confirm, we delete your address after 48 hours.

## When your area opens

You get one email with a link to the sell page. After that we delete your address from the list. You sign up like everybody else: [Create your seller account](/seller/get-started/create-account/).

If your area stays closed for a long time, 12 months to start with, we delete your address without an email. You can join the list again.

## Change the postcode, or leave the list

- **Another postcode:** check the new postcode and join again with the same email address. When you confirm, the new place replaces the old one.
- **Leave:** open the link in our first email again and select **Leave the list**. We delete your address at once.

## Example

Yusuf wants to sell his bread in postcode 4350. The check says that Mondapac does not take new stores there yet. He leaves his address, opens the email on his phone and selects **Confirm my email**. In March Mondapac opens the area. Within a few minutes Yusuf gets the email, and he creates his account the same evening.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| No email arrives | It is in the spam folder, the address is wrong, or you asked several times today | Look in the spam folder. Try again tomorrow |
| "This link no longer works" | It is older than 48 hours, your area has opened, or you left the list | Check your postcode again on the sell page |
| "Open the link in our email again" | Part of the link is missing | Select the button in the email, or copy the whole link |
| "Too many requests today" | Many requests came from your network | Try again tomorrow |
