---
title: Your GST status and buying
description: Why buyers cannot buy from your store until your GST status is settled, what the warning about the business register means, and how to settle both.
reviewed: 2026-12-27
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

When you apply, you tell us whether you are registered for GST. The tax on your orders follows that answer, so it must be right. Your GST status is **settled** when the business register shows the same answer, or when Mondapac has confirmed your answer with a document. Until then, buyers cannot buy from your store. If you are not registered for GST, buying stays closed for now, also after we confirm your status.

- <i class="i-layout"></i> **Where:** a notice at the top of the **Dashboard**. You see it only when your GST status stops buyers from buying, or when the business register shows a different status.
- <i class="i-users"></i> **Who can see it:** everybody in your team. Buyers do not see the reason.

![The notice on the Dashboard of a store whose GST status is not confirmed yet](../../../../assets/seller/gst-status-notice.webp)

## When the business register shows something else

We compare your GST status with the business register every month. In Australia this check is not in use yet. If the register shows a different status, the owner of the store gets an **email**, and you see a **warning** on the Dashboard. Buyers can still buy from your store, also after the date in the warning has passed. Settle it all the same: the GST on your orders follows the status you gave us, so a wrong status means wrong GST.

If you are no longer registered for GST, tell us that too, on the page **GST status**. We then record it. While the rule that closes a store is on, buying closes for now when we do.

The warning itself does not depend on that rule. While the rule is off, you can also get it when your status was never confirmed.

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
2. Find a document that shows your GST status, for example a page of the business register or a letter from the tax office. If the notice says that the register shows a different status, send another document, such as a letter from the tax office.
3. The owner of the store selects **Open GST status** in the notice and tells us the right status there. See [GST status](/seller/settings/gst-status/).
4. Select **Email** with our address, and attach the document. Write the name of your store.
5. We check the document and record the answer. If you are registered for GST, the notice disappears, and buyers can buy again if buying was closed. Your products come back to the lists within a few minutes, sometimes within a few hours.

If you are not sure whether you must be registered, ask your accountant. Mondapac does not decide this for you.

## What the notice says

| You see | Why | What to do |
| --- | --- | --- |
| "We don't have your GST status yet." | Your application had no answer | Email us your status with a document |
| "Your GST status is not confirmed yet." | Nobody has confirmed your answer yet | Email us a document that shows it |
| "Settle your GST status by" and a date | The register shows a different status now. Buyers can still buy | Before that date, email us which status is right, with a document. The date does not move |
| "Your GST status was due by" and a date | The date has passed, and the register still shows a different status. Buyers can still buy | Email us now which status is right, with a document |
| "Buyers can't buy from stores without GST registration yet." | You are not registered for GST, and we are not ready for that yet | Email us if you are registered now |

## Example

Omar told us that he is registered for GST. On 25 December the business register shows "not registered". His **Dashboard** says "Settle your GST status by 8 Jan 2027, 1:00 pm AEST". Buyers can still buy from him.

He emails the letter from the tax office on 3 January. We confirm his answer the next day, and the notice disappears. Without the letter, the warning would have stayed, and after 8 January it would say that the date has passed. Buyers could have bought from him all the time.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| You sent the document and the notice is still there | We have not checked it yet | Wait for our answer to your email |
| The notice disappeared, but your products are not in a list | The lists follow later | Look again after a few minutes. In rare cases it takes up to six hours |
| Buyers cannot buy, and there is no notice | There is another reason, such as stock, a price or your opening hours | Look at [your offers](/seller/catalogue/offers/) and [your store hours](/seller/settings/store-hours/) |
