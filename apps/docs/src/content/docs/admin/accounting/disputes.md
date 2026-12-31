---
title: Payment disputes
description: Follow the disputed payments of your market, collect the evidence and save it as one PDF for the bank.
reviewed: 2026-12-31
covers:
  - admin:/disputes
  - admin:/disputes/[disputeId]
  - admin:/disputes/[disputeId]/evidence
sources:
  - apps/admin/messages/en.json#disputes
  - apps/admin/src/disputes/dispute-detail.tsx
  - apps/admin/src/disputes/evidence-card.tsx
  - apps/admin/src/disputes/owner-notes-card.tsx
  - apps/admin/src/disputes/dispute-totals.tsx
  - apps/admin/src/disputes/evidence-pack.tsx
  - apps/api/src/modules/commission-payouts/application/dispute-case-flow.ts
  - apps/api/src/modules/commission-payouts/application/dispute-evidence-flow.ts
---

A dispute starts when a buyer asks their bank to take a card payment back. The bank gives you a date to answer. **Disputes** shows every case, who looks after it and what the evidence still needs.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, under **Accounting**: **Disputes**.
- <i class="i-users"></i> **Who can use it:** every role that can see disputes. Changing the owner, writing notes and asking sellers needs `commission-payouts.dispute.follow-up`. Opening the evidence pack needs `commission-payouts.dispute.evidence`.

## An appeal

If the bank decides against us, Stripe can offer an appeal. The case then says **Appeal: needs response** and has a new date to answer. While it says **Appeal: under review**, the bank decides again. The seller's money stays held until the end.

## The totals

Above the list you see four figures for the disputes that closed in a period. Choose **30 days**, **90 days**, **12 months** or **All time**.

| Figure          | What it means                                                           |
| --------------- | ----------------------------------------------------------------------- |
| **Won**         | Disputes closed in our favour                                           |
| **Lost**        | Disputes closed in the buyer's favour                                   |
| **Win rate**    | Won out of won and lost. Inquiries are not counted                      |
| **Amount lost** | Lost disputes the bank did not refund, before any recovery from sellers |

## Share the work

The column **Owner** shows who looks after each case. To see your own cases, open **Filter**, choose **Owner** and then **Assigned to me**. **No owner** lists the cases nobody has taken.

1. Open a case and go to **Owner and notes**.
2. Select **Assign to me**, or **Choose owner…** to give it to another admin. Only admins who can see disputes are in the list.
3. Select **Add note…** to write what the team should know.

Only admins see the notes, and they never go into the evidence pack. A note cannot be changed or removed later.

## Collect the evidence

The card **Evidence** shows what is there and what is missing.

| Line                         | What it needs                                                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Order and receipt**        | A payment record of the order                                                                                                                                     |
| **Delivery proof**           | The day the order was delivered or collected, with the tracking number and courier record when there are any                                                      |
| **Emails sent to the buyer** | The order emails we sent. **No record** does not prove that no email was sent: we record them since December 2026, and a buyer whose address is blocked gets none |
| **Seller's answer**          | What each seller told you about the order                                                                                                                         |

Sellers answer you outside the panel, by email or phone.

1. Select **Remind** to send a notice to the seller's panel. No email is sent. You can remind the same seller again after 24 hours.
2. When the seller has answered, select **Record answer…** and write what they told you. Leave out contact details and anything about other buyers.

An answer cannot be changed later. If something changes, record a new answer: the pack uses the latest one.

If an answer is already there, the button is **Record new answer…**.

## Save the evidence pack

1. Open the case and select **Open evidence pack**.
2. Check the page. A line at the top, on screen only, says what is missing or incomplete.
3. Select **Download PDF** and save the file.
4. In the case, select **Open in Stripe Dashboard** and submit the file there.

:::caution
Mondapac sends nothing to the bank. The evidence counts only when you submit it in the Stripe Dashboard, before the date in **Evidence due**.
:::

The pack holds only this order: the receipt, the buyer, the deliveries, the emails and the sellers' answers. The buyer's name, email and address are in it only when your role can see orders and customer accounts. Every opening is recorded with your name, and also counts towards the number of customer records you can open in a short time.

## Example

Sara filters **No owner**, opens the dispute on order `MP-7K3D-9QXA` and selects **Assign to me**. **Seller's answer** is **Missing**, so she selects **Remind**. The next day the seller calls: the parcel was handed to the buyer. Sara records the answer, opens the pack, saves the PDF and submits it in the Stripe Dashboard.

## If something goes wrong

| What you see                                        | Why                                                                                                    | What to do                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **Not loaded** on a line of the evidence            | It could not be read just now. It does not mean that it is missing                                     | Reload the page                                                                                                     |
| There is no **Open evidence pack** button           | Your role cannot open evidence packs                                                                   | Ask for a role with `commission-payouts.dispute.evidence`                                                           |
| "Buyer name, email and address are left out"        | Your role cannot see orders or customer accounts                                                       | Ask for a role with `ordering.order.view` and `identity.customer-account.view`, or ask a colleague to save the pack |
| "You opened many customer records in a short time." | There is a limit for each admin                                                                        | Wait a while, then reload the page                                                                                  |
| "The buyer's account was deleted"                   | The notes and answers of this case, and the buyer's details in the pack, were removed with the account | Nothing more can be written on this case. You can still save the pack                                               |
| "Someone changed the owner meanwhile."              | Another admin saved first                                                                              | Check the owner on the page, then change it if you still need to                                                    |

To find the case of an order, see [Find the order behind a payout or a dispute](/admin/accounting/find-the-order/).
