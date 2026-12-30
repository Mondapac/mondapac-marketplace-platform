---
title: Seller requests
description: Read a new seller's application, check the business, and approve, ask for changes or reject.
reviewed: 2026-12-30
sidebar:
  order: 2
sources:
  - apps/admin/messages/en.json#sellers.review
  - apps/admin/messages/en.json#sellers.decision
  - apps/admin/messages/en.json#sellers.progress
  - apps/admin/messages/en.json#sellers.relookup
---

Nobody can sell on Mondapac before an admin has read the application. The page is also prepared for a store that already sells and wants to change its name, address or business number, but sellers cannot send such a change yet.

- <i class="i-store"></i> **Where:** in the menu, under **Inbox**, select **Seller requests**. It opens the list **Sellers** on the tab **Awaiting review**.
- <i class="i-users"></i> **Who can use it:** admins who can see sellers. To read the business details and to decide, your role needs the permissions for that, as the role **Onboarding & compliance** has.

![The list of sellers that wait for review, with the store name, the kind of submission and when it was sent](../../../../assets/admin/daily/seller-requests.webp)

**New application** is a store that wants to start. **Change request** is for a store that already sells. Sellers cannot send one yet. **Late** means that the day on which we promised an answer has passed.

## Read the application

1. Select a seller. The tab **Business details** shows what was sent.
2. Select **Show details**. The business name, business number, phone, email and addresses are hidden at first. Each time you show them, it is recorded.
3. Compare the store name with the certificates. The panel warns you when the name holds a word such as "halal". That is allowed only with an approved certificate.
4. Look at **Business register**. It shows whether the business number is active and what differs. If the answer looks old, select **Ask the register again**.
5. If the register checks are switched off, look the business up yourself on the public register. Then record what you saw under **Manual register check** and select **Record check**.
6. Check **Business activities**. They decide which categories the store can use.
7. If a review checklist is shown, tick each item you have checked.

![An application under review: the business details the seller sent](../../../../assets/admin/daily/seller-application.webp)

![Further down the same page: the manual register check and the buttons Approve, Ask for changes and Reject](../../../../assets/admin/daily/seller-decision.webp)

## Decide

- <i class="i-check"></i> **Approve**, then **Yes, approve**: the seller gets an email and can start selling. If business activities were asked for, they are set at the same time.
- <i class="i-pencil"></i> **Ask for changes**: tick only what has to change and choose a reason for each. Select **Send to seller**. The seller gets an email, sees your list after signing in, and can send the application again.
- <i class="i-ban"></i> **Reject**: write a reason. It goes to the owner of the store.

:::caution[What you must not write]
The seller reads every reason and note. Never write what the business register shows, and never say that another seller has the business number.
:::

A rejected seller can correct the details and apply again, but not without end. See [Allow one more application](/admin/sellers/one-more-application/).

## A seller who has not sent anything yet

Open the tab **Incomplete** in the list. The page of such a seller shows **Application progress**: which parts are done and what is left. "Every detail is filled in. The seller only needs to press Submit for review." is a good reason for a friendly call.

## Example

Taringa Fresh Produce applies. The number is active, but the postcode in the register differs, because the shop has moved. The rest agrees. You select **Ask for changes**, tick **Registered address**, choose "This doesn't look right." and add "Is this your new address?" Two hours later the application is back with a new address, and you approve it.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Approval is blocked until the register shows the business as active." | The register gave no good answer | Ask the register again, or record a manual check |
| "Approval is blocked because the register shows this business as not found or cancelled." | A manual check cannot change that | Ask the seller for changes, or reject |
| "Another seller already holds this business identifier." | The number belongs to another store here | Ask for changes to the business number. Do not tell the seller why |
| "The seller owner has not verified their email yet." | The owner did not open the link in the email | Ask the owner to do it |
| "The business register gives a different GST answer." | The seller's answer on GST and the register do not agree | See [GST checks](/admin/sellers/gst-checks/) |
| "This application changed after this page was opened." | The seller corrected something | Read it again before you decide |
