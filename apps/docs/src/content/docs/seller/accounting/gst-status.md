---
title: Your GST status and buying
description: Why buyers cannot buy from your store until your GST status is settled, and how to settle it.
reviewed: 2026-12-26
sources:
  - apps/seller/messages/en.json#buying
  - apps/seller/src/buying/**
  - apps/api/src/modules/sellers/domain/buying-gate.ts
offByDefault:
  switch: The rule that closes a store for buying
  where: sellers.taxRegistrationGate.enforced in config/markets/AU.json. A release turns it on, not the panel.
  before:
    - The tax adviser has answered in writing how sellers who are not registered for GST may sell
    - Every approved seller has a settled GST status, or knows that the store will close
    - Mondapac has approved the words of the notice, and sellers also get it by email
---

When you apply, you tell us whether you are registered for GST. The tax on your orders follows that answer, so it must be right. Your GST status is **settled** when the business register shows the same answer, or when Mondapac has confirmed your answer with a document. Until then, buyers cannot buy from your store.

- <i class="i-layout"></i> **Where:** a notice at the top of the **Dashboard**. You see it only when there is something to settle.
- <i class="i-users"></i> **Who can see it:** everybody in your team. Buyers do not see the reason.

![The notice on the Dashboard of a store whose GST status is not confirmed yet](../../../../assets/seller/gst-status-notice.webp)

## What stops, and what goes on

| Part of your store | While buying is closed |
| --- | --- |
| <i class="i-store"></i> Your products on the site | Buyers do not find them, and they cannot add them to a cart or check out |
| <i class="i-clipboard"></i> Orders you already have | Go on as always. Prepare and send them |
| <i class="i-wallet"></i> Your payouts | Go on as always |
| <i class="i-package"></i> New products, prices and stock | You can prepare them, and we still review them |
| <i class="i-briefcase"></i> The approval of your store | Stays |

## Settle your GST status

1. Read the notice. It says what is missing.
2. Find a document that shows your GST status, for example a page of the business register or a letter from the tax office.
3. Select **Email** with our address at the end of the notice, and attach the document. Write the name of your store.
4. We check the document and record the answer. The notice disappears, and buyers can buy again. It can take a few minutes until your products are back in the lists.

If you are not sure whether you must be registered, ask your accountant. Mondapac does not decide this for you.

## What the notice says

| You see | Why | What to do |
| --- | --- | --- |
| "We don't have your GST status yet." | Your application had no answer | Email us your status with a document |
| "Your GST status is not confirmed yet." | The register could not confirm your answer | Email us a document that shows it |
| "Settle your GST status by" and a date | The register shows a different status now. Buyers can still buy until that moment | Email us a document before it. The date does not move |
| "The business register shows a different GST status from the one you gave us, and the time to settle it has passed." | The date has passed | Email us a document. Buying opens again when we have confirmed it |
| "Buying from stores that are not registered has not started on Mondapac yet." | You are not registered for GST, and we are not ready for that yet | Nothing. Buying opens by itself. Email us only if you have registered since |

## Example

Omar told us that he is registered for GST. On 25 December the business register shows "not registered". His **Dashboard** says "Settle your GST status by 8 Jan 2027". Buyers can still buy from him.

He emails the letter from the tax office on 3 January. We confirm his answer the next day, and the notice disappears. His store never closed. Without the letter, it would have closed on 8 January.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| You sent the document and the notice is still there | We have not checked it yet | Wait for our answer to your email |
| The notice disappeared, but your products are not in a list | The lists follow a few minutes later | Wait ten minutes and look again |
| Buyers cannot buy, and there is no notice | There is another reason, such as stock, a price or your opening hours | Look at [your offers](/seller/catalogue/offers/) and [your store hours](/seller/settings/store-hours/) |
