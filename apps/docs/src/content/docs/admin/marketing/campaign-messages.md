---
title: Campaign messages
description: Write an email or a phone notification for a campaign, test it, get it approved and send it.
reviewed: 2026-12-30
sidebar:
  order: 7
offByDefault:
  switch: Sending of campaign emails and phone notifications
  where: marketing.campaignEmails.mode and pushMode in config/markets/AU.json
  before:
    - The business name, number and address are filled in under Business details
    - The email service is connected and tried in test mode
sources:
  - apps/admin/messages/en.json#campaigns.emails
  - apps/admin/src/marketing/campaign-emails.tsx
  - apps/admin/src/marketing/email-dialogs.tsx
  - apps/api/src/modules/marketing/domain/campaign-email.ts
---

From a campaign you can send one email, or one phone notification, to the customers who agreed to get it. Each message goes out once, at the time you choose.

- <i class="i-mail"></i> **Where:** open **Marketing**, then **Campaigns**, select a campaign and find the card **Emails** or **Emails and phone notifications**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `marketing.campaign.manage`. A second admin with the same permission approves large messages.

While sending is off you can write drafts, but nothing is sent. In test mode only the test accounts of the staff get a message.

## Who gets it

- Only customers who agreed to this kind: **Offers** or **News** for an email. For phone notifications there is one choice for both.
- Everyone who agreed, or only one customer group.
- Nobody gets more marketing messages than the limit allows, emails and notifications together, and none in quiet hours. Both are in [Law and tax rules](/admin/settings/law-and-tax-rules/).
- A small part of the customers gets nothing, so that you can compare later. The card shows how large it is.

## Write and send

1. Schedule the campaign, and add a campaign link that is switched on. The button of the email, or a tap on the notification, opens it.
2. Select **Write email…** or **Write notification…**. Choose the kind, the customers and the link, and write the text. Customers of a language you leave empty get the main language.
3. Select **Save draft**. The customers are counted in a minute or two.
4. In the **Actions** menu, select **Send a test to me** and read it.
5. Select **Schedule…**, choose the time and enter your two-step code.

A line under the message says what is still missing.

If the message goes to many customers, it waits for approval. Another admin opens the **Actions** menu, selects **Read and approve…**, reads it, checks who gets it and enters a two-step code. The person who wrote or scheduled it cannot approve it.

## Stop it

- **Back to draft…** takes a scheduled message back. You can change it and schedule it again.
- **Stop…** ends it for good. If sending has started, the customers who have it keep it, and nobody else gets it.

## Rules for the text

- Plain text, without web or email addresses. The button is the only link.
- An email has one to four paragraphs, each on its own line.
- A notification has a title and one line. Phones cut long lines, so start with what matters.

## Example

Sara writes "Fresh dates are in" for the campaign Ramadan 2027 and chooses **Offers** and **Everyone who agreed**. The count says 2,300 customers. She sends herself a test, finds a typing error, corrects it and tests again. She schedules it for Tuesday at 10:00 am. It goes to many people, so it says **Waiting for approval** until Tom reads and approves it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Sending is switched off in this market." | The feature is off | You can write drafts only |
| "Fill in the business name, number and address in Settings, General, Business details." | A marketing email must say who sends it | Fill in [Business details](/admin/settings/business-details/) |
| "The count is too old." | The count is more than 24 hours old | Select **Count customers again** |
| "No marketing email is sent at this hour." | You chose a time in the quiet hours | Choose a time during the day |
| **Stopped**, "More customers than were counted." | The group grew after the approval | Write a new message, and get it approved for the new number |
