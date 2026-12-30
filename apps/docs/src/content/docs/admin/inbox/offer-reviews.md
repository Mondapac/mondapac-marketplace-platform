---
title: Offer reviews
description: Check new offers, edits of live offers, and offers that are already on sale.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/offer-reviews
  - admin:/offer-reviews/[changeId]
sources:
  - apps/admin/messages/en.json#offer-review.first
  - apps/admin/messages/en.json#offer-review.edits
  - apps/admin/messages/en.json#offer-review.post
  - apps/admin/messages/en.json#offer-review.decide
  - apps/admin/messages/en.json#offer-review.reason
---

An offer is one store selling one product at its own price. Most offers of a store with a good record go on sale without waiting. The ones on this page need a person, and each row says why.

- <i class="i-inbox"></i> **Where:** in the menu, under **Inbox**, select **Offer reviews**.
- <i class="i-users"></i> **Who can use it:** admins who can see products. To decide, your role needs the right to approve products.

![Offer reviews with the tabs First publications, Edits and After publication. Each row shows why it waits](../../../../assets/admin/daily/offer-reviews.webp)

## The three tabs

| Tab | What is in it | Is it on sale? |
| --- | --- | --- |
| **First publications** | New offers | No, not before you approve |
| **Edits** | Changes to an offer that is on sale | The old version is. The change waits |
| **After publication** | Offers picked for a check after they went on sale | Yes, also while you check |

## Why a row waits

| Reason | Meaning |
| --- | --- |
| **R1 New seller** | The store has not had enough offers approved yet, or it lost **Trusted** because of misconduct |
| **R6 Watched seller** | An admin switched **Full review** on for this store, or this offer was taken down before and the store sent it again |
| **R2 Certificate badge** | The offer asks for a badge such as Halal |
| **R3 Handling** | How the store handles the product was changed or needs a look: sealed, repacked, prepared or fresh |
| **R5 Contact text** | The text seems to hold a phone number, an address or a link |
| **R7 Sensitive category** | The category is always reviewed |
| **R0 Emergency stop** | Automatic publishing is stopped for the whole market, for this category, or for this store with the switch **Stop** |
| **Review all** | The market reviews every offer |
| **Random check** | Picked by chance, only in **After publication** |
| **Price** | Only in **After publication**. There was nothing to compare the price with, or it was outside the usual range |

## Decide on a new offer or an edit

1. Select a row. A window opens with what the seller wrote. For an edit, **Live** and **Proposed** stand side by side.
2. Read **Seller standing** to see how new the store is.
3. For a new offer, select **Approve**, and it goes live. Or select **Request changes**, choose a **Reason for sending it back** and select **Send back**. The seller corrects it and sends it again.
4. For an edit, choose:
   - **Approve:** the whole edit goes live. A note is optional.
   - **Request changes:** the seller corrects it and sends it again. Write a **Note to the seller** first.
   - **Reject:** the edit is refused. The live offer stays as it was. Write a **Note to the seller** first.

The seller is told in each case.

You can tick several new offers and approve them together. The panel leaves out rows that need a closer look and names them. Certificate rows go together only when they are from one store and for one certificate type.

## Check an offer that is on sale

1. Open **After publication** and select a row.
2. If everything is right, select **Approve**. This closes the check, and the seller is not told.
3. If not, select **Take down…**, choose the reason the seller sees, and write a note for other admins.

After **Take down** the offer is off sale at once and leaves open carts. Orders already placed still ship. The seller is told to correct it and send it again.

:::caution[Think before you tick "This is misconduct"]
The window of **Take down…** has the box **This is misconduct (seller loses Trusted)**. Tick it only when the store broke a rule on purpose. A **Trusted** store has a good record, and most of its offers go on sale without waiting. Without it, its next offers wait for an admin again.
:::

## Example

A store changes its text to "Call 0491 570 006 for a better price". The edit waits with the reason **R5 Contact text**. You open it, see the new sentence marked under **Proposed**, write "Please remove the phone number. Buyers order here on the site.", and select **Request changes**. Until the store answers, buyers see the old text.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "You cannot decide a change that your own account submitted." | Nobody checks their own work | Ask another admin |
| "The description makes a claim that needs a matching certificate. Send it back instead." | The text claims, for example, halal, and the store has no valid certificate | Send it back |
| "Tick every item of the review checklist, then approve." | This is the first product of a new store and has a checklist | Tick each item you checked |
| "Changed since you opened it. Reload to see the latest version." | The seller sent something newer | Select **Reload** |
