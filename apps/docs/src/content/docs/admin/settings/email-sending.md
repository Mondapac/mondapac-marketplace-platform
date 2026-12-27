---
title: Email sending
description: Send the site's email through Amazon SES, try it, and let mail go to a blocked address again.
reviewed: 2026-12-27
offByDefault:
  switch: Send email through Amazon SES
  where: Settings, Email sending
  before:
    - Every step of docs/security/runbooks/amazon-ses.md is done, the sender domain and the production access included
    - The Privacy page says how long we keep the marks of blocked addresses
covers:
  - admin:/settings/email-sending
sources:
  - apps/admin/messages/en.json#email-sending
  - apps/admin/src/email-sending/email-sending-panel.tsx
  - apps/admin/src/email-sending/blocked-address.tsx
  - apps/api/src/modules/settings/application/mail-sending.ts
  - apps/api/src/modules/notifications/application/mail-delivery-flow.ts
  - apps/api/src/modules/notifications/domain/mail-block.ts
---

Here you choose whether the emails of a market go out through Amazon SES, a service that sends email from Sydney. You can also send yourself a test, and help somebody who gets no email from us.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Email sending** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change the switch you also need two-step verification.

## Turn it on

1. A developer sets the server up. Until then the page says what is missing.
2. Save the Amazon SES key in [Keys of outside services](/admin/settings/connections/).
3. Select **Send test email**. It goes to your own address, also while the switch is off.
4. When the test arrives, turn on **Send email through Amazon SES** and select **Save changes**.
5. Enter your two-step code. From then on every email of this market goes out through Amazon SES.

You can turn it off at any time. On the live site no email goes out then, because there is no other way yet.

If the key is removed while the switch is on, no email goes out until you add a key, sign-in codes included. The page shows a red notice.

## What the test can answer

| Answer | What to do |
| --- | --- |
| Amazon SES accepted the test | Check your inbox, and the spam folder |
| Check the key, the sender domain and the sending limits | Ask a developer to look in AWS |
| Amazon SES refused this email | Ask a developer whether the sender address is verified |
| Emails to your address bounced before | Look your address up on this page and select **Send again**. If you do not see that part of the page, ask an admin who does |
| Could not be reached or is busy | Try again in a minute |
| Did not answer in time | Wait: the test may still arrive |

## Addresses that get no email

Mailing an address that does not work, or somebody who called our email spam, harms every other email we send. So we stop by ourselves:

| What happened | What stops | For how long |
| --- | --- | --- |
| The email bounced because the mailbox does not work | Every email. Codes, password links, invitations and warnings about an account for one day only | 180 days |
| The person marked our email as spam | Marketing, cart reminders and review requests. Order emails still go | Until you select **Send again** |

There is no list of these addresses, because we do not keep them. We keep a mark that only answers "is this address blocked?".

## Send to an address again

Do this when the person says that the mailbox works, or asks for our emails.

1. Type the whole address under **Addresses that get no email** and select **Look up**.
2. The page says whether something is stopped, why and since when.
3. Select **Send again** and confirm.

If it bounces or is marked as spam again, we stop again.

## Example

Amina's mailbox was full of errors last month and an order email bounced. She writes that it works now. You look up her address, see **Bounced on 3 December**, and select **Send again**. Her next order email arrives. The emails that were stopped in between are not sent again.

## Messages in the bell

| Message | What to do |
| --- | --- |
| An email to a colleague bounced or was marked as spam | Check the addresses in **Settings**, **Admins** |
| Amazon's own block list stopped an email | Ask a developer to switch that list off |
| Bounces and complaints no longer reach us | Ask a developer to connect them again. Until then nobody new is blocked |

## If something goes wrong

- **The switch cannot be turned on.** The page says what is missing: the server, the key, or a test of the key that works.
- **Somebody gets no email, and the address is not blocked.** Ask them to look in the spam folder. Amazon also has a list of its own, which a developer can check.
- **Someone changed this setting.** Another admin was first. Look at both values, then save again or discard.
