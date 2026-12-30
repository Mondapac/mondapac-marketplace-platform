---
title: Allow one more application
description: Give a seller who was refused too often one more chance to apply.
reviewed: 2026-12-30
sources:
  - apps/admin/messages/en.json#sellers.reapply
  - apps/admin/messages/en.json#sellers.owner-tab.allowances
  - apps/admin/src/sellers/allow-reapply-action.tsx
  - apps/api/src/modules/identity/application/use-cases/allow-seller-reapply.use-case.ts
---

A seller who is not approved can correct the details and apply again. In Australia this is possible three times. After that the seller cannot send anything more. If you think the seller now has what was missing, you can allow **one** more application.

- <i class="i-layout"></i> **Where:** open **Sellers** and select the seller. The button **Allow one more application** is at the top of the page, beside the name.
- <i class="i-users"></i> **Who can use it:** everyone who can approve or reject sellers.

![The question that opens: Allow one more application? The owner can submit again and is emailed. Below it a field for a note for other admins](../../../../assets/admin/seller-one-more-application.webp)

## Allow it

1. Select **Allow one more application**.
2. Write a **Note for other admins**: why this seller gets one more chance. The seller never sees it.
3. Select **Allow**.

The owner of the store gets an email. It says that the application can be sent again and asks the owner to read the last reason first. The seller stays **Not approved** until the new application arrives. Then it is in the review queue like every other one.

## What it does and does not do

- <i class="i-check"></i> It counts for one application. If you refuse that one too, the button is there again.
- <i class="i-check"></i> When you approve the seller, the count starts again from zero.
- <i class="i-ban"></i> It does not approve anything, and it does not change the seller's details.

To see who allowed it, when and why, open **Owner & security** on the seller's page and go to **Extra applications**.

## Example

Amir's application was refused four times because the food licence was missing. He phones: the licence has arrived. You open his page, select **Allow one more application**, write "Licence arrived, he will upload it", and select **Allow**. Amir gets the email, corrects his details and applies again.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| The button is not there | The seller can still apply again without help, or is not refused, or your role cannot approve sellers | Nothing, or ask an admin who can |
| "This seller can already apply again, or its status changed after the page was opened." | Another admin was faster, or the seller has just applied | Select **Read the page again** |
| The seller says no email came | The email goes only to the owner's sign-in address | Check the address in **Owner & security**. The seller can apply again without the email |
| "This seller no longer exists." | The application was not approved and nobody worked on it for a long time, so it was deleted | Ask the seller to sign up again. The same email address works again shortly after |
