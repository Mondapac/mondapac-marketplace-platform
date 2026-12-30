---
title: Business details
description: Set the legal name, ABN and address of the company that the site, search engines and emails show.
reviewed: 2026-12-30
covers:
  - admin:/settings/business-details
sources:
  - apps/admin/messages/en.json#business-details
  - apps/admin/src/business-details/**
---

Here you enter who runs the marketplace. The line at the bottom of the site, the details that search engines read, and the footer of every email use it.

- <i class="i-sliders"></i> **Where:** open **Settings**, then **Business details** under **General**.
- <i class="i-users"></i> **Who can use it:** to change it, the role needs `settings.business-details.manage` and a two-step code.

![The Business details with the company fields and the address](../../../../assets/admin/rest/business-details.webp)

## Change the details

1. Enter the **Legal name** as it is registered, and the **Trading name** if customers know another one.
2. Enter the **ABN**, with or without spaces. The page checks its digits before it saves.
3. Enter the registered address. It is shown in public.
4. Select **Save changes** and enter your two-step code.

An empty field shows nothing. Marketing emails need a sender, so campaigns and automatic marketing emails wait until the legal name, the ABN and the address are here.

The history keeps each change.

## Example

The company moves its office. Omid changes the street, the suburb and the postcode, saves, and enters his code. The next order email has the new address in its footer.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Enter a valid 11-digit ABN." | A digit is wrong or missing | Compare it with the business register |
| "Someone changed these details." | Another admin saved first | Reload the page and check the values |
