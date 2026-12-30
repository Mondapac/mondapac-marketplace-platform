---
title: Record what the tax adviser answered
description: Write down each answer of the tax adviser. An answer opens only its own topic.
reviewed: 2026-12-30
covers:
  - admin:/settings/tax/answers
  - admin:/settings/tax/answers/questions
sources:
  - apps/admin/messages/en.json#tax-answers
  - apps/admin/src/tax/answers-panel.tsx
  - apps/api/src/modules/tax/domain/adviser-answer.ts
---

Some parts of Mondapac wait until a tax adviser confirms that the tax on them is right. There are twelve topics. Each one has its own lock, and every lock starts closed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Adviser answers** under **Law & tax**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To record or withdraw an answer you also need two-step verification.

## Ask the adviser

1. Select **Print question list**. You get the questions of all twelve topics in English, with sample amounts and room for each answer.
2. Select **Print** or **Download PDF**, and give the list to the adviser.
3. Ask for a written answer with the adviser's name, registration number and the date.

## Record an answer

1. Select **Record answer**.
2. Choose the **Topic**, and what the adviser says: **The plan is right** or **The plan must change**.
3. Fill in the answer, the adviser's name, the registration number and the date of the answer.
4. If you have the letter, add it: a PDF or a picture of at most 5 MB. If one letter answers several topics, choose it under **Or use a letter that is already here**.
5. Select **Continue**. The answer is **Prepared**. Nothing has opened yet.
6. Read what happens, write the **Reason**, select **Record answer** and enter your two-step code.

You can close the window after step 5. The answer stays **Prepared** until you select **Record prepared answer…** or **Discard prepared answer…** in the **Actions** menu of the topic.

You cannot edit an answer. To correct a recorded one, record a new answer to the same topic. It replaces the old one, which you still find under **View**.

## What each status means

| Status | Meaning |
| --- | --- |
| **Waiting** | No answer is recorded. The topic is closed |
| **Must change** | The adviser said that the plan is not right. The topic is closed |
| **On hold** | The adviser confirmed it, but part of it is not settled in Mondapac yet. The topic is closed until a new release changes it, and then opens |
| **Answered** | The topic is open, but nothing changes yet: the feature's own setting is off, or the feature is not built |
| **In use** | The topic is open and its feature follows it |

## What each topic unlocks

| Topic | Unlocks |
| --- | --- |
| Sellers not registered for GST | Buying from these sellers. Until then their stores stay closed, where that rule is on |
| GST on commission | Lower commission as a reward for sellers. With Mondapac's own GST registration, also GST on the commission of new orders, once Mondapac is registered, and [the tax invoices for it](/admin/accounting/commission-invoices/), once they are also switched on for the market |
| Mondapac's own GST registration | GST on the commission of new orders, together with the topic above |
| Discounts Mondapac pays | Discounts and coupons that Mondapac pays, also as a reward for points |
| Free delivery Mondapac pays | Free delivery that Mondapac pays, also as a reward for points |
| Gifts, cashback and points | Cashback, referral rewards, and points turned into store credit |
| **Tax invoices for sellers** | [Numbered invoices](/admin/accounting/invoices-of-an-order/) for paid orders, once invoices are also switched on for the market |
| **Refund documents** | [Numbered documents for refunds](/admin/accounting/invoices-of-an-order/#refunds) of invoiced orders, once invoices are also switched on for the market. The same for commission that a refund gives back after its tax invoice |
| Extra points that shops pay for | Nothing yet. The document that a shop gets for them is not built |
| The other three topics | Nothing yet. The features that will need them are not built |

Some parts need more than one topic:

- A gift with a purchase, and points turned into a coupon, need **Discounts Mondapac pays** and **Gifts, cashback and points**.
- A free delivery for points, and a membership with paid benefits, need these two and **Free delivery Mondapac pays**.

**Free delivery Mondapac pays** is on hold for now. You can record its answer, but this free delivery stays closed because it is not settled yet how GST counts on it. A new release changes that. Then the topic opens with the answer you recorded.

**Extra points that shops pay for** is on hold too, until a new release adds the document that a shop gets for them.

For the other topics, the recorded answer is the only lock. What is already set up and waits for it, such as commission rewards, starts as soon as the topic opens.

## Withdraw an answer

In the **Actions** menu of the topic, select **Withdraw answer…**, write the reason and enter your two-step code. The topic closes at once for what is new. Orders already placed do not change. A reward given earlier cannot be used on a new order while the topic is closed.

## Example

On 12 January the adviser confirms how GST applies to a lower commission for sellers. You record it for **GST on commission** with **The plan is right**. Only this topic opens. Cashback stays closed, because it belongs to another topic.

## How the letter is kept

The letter is checked for malware and stored encrypted. Each download is written to the audit log. A letter that no answer uses is deleted within two days. After an answer ends, its letter is kept for the time the law of the country asks for, and then deleted. The answer itself stays.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Files cannot be checked for malware right now" | The malware scanner does not answer, so no file is accepted | Try again later. If it stays, tell the technical team |
| "An answer to this topic is prepared already" | Another admin wrote one down first | Look at it under **View**, then record or discard it |
| "You prepared this change, so another admin has to approve it" | A second admin is required in **Tax settings** | Ask another Platform Administrator to record it |
| "This answer has changed" | Another admin recorded, discarded or withdrew it | Look at the page again before you go on |
| "The letter was deleted after its retention period" | The time to keep it has passed | Nothing. The answer and its dates are still here |
