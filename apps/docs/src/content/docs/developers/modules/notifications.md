---
title: notifications
description: Every email, push message and notice in the panels that tells somebody about business.
reviewed: 2026-12-30
covers:
  - module:notifications
sources:
  - apps/api/src/modules/notifications/domain/in-app-notice.ts
  - apps/api/src/modules/notifications/domain/mail-text.ts
  - apps/api/src/modules/notifications/contracts/permissions.ts
---

`notifications` hears what happened and tells the right person. It decides nothing about an order or a store. A few modules send some mails of their own, for example `identity` for links and codes.

## Main ideas

- <i class="i-bell"></i> **Notice.** A line behind the bell of a panel or of the buyer's account. It is for a group, such as the team of a store, and each person reads it for themselves.
- <i class="i-mail"></i> **Mail text.** The words of a mail. The default is in the code, and an admin can write another one. Returning to the default is always possible.
- <i class="i-monitor"></i> **Push device.** A phone or browser that agreed to messages.
- <i class="i-clock"></i> **Automatic email.** A mail at a moment, such as a cart that was left. Each kind has a switch, and all are off at first.
- <i class="i-ban"></i> **Blocked address.** A mail bounced for good, or its owner called it spam. It gets no more.

## What talks to it

- Events of almost every module. This is the biggest listener.
- The [admin panel](/api/reference/notifications/admin/) for texts, switches and notices, and the bells of the [seller panel](/api/reference/notifications/seller/) and the [site](/api/reference/notifications/site/).

## Example

`ordering` publishes "seller order ready". The worker gives it to `notifications`. It notes that it saw this event, reads the order from `ordering`, takes the mail text of the Market, fills in the names and the pickup time, and sends. If the mail server does not answer, the worker tries again later, each time after a longer pause. If the event comes twice, the buyer still gets one mail.

## When you change it

- Every mail follows `docs/design/email-standard.md`, see [Emails](/developers/apps/emails/). Texts for buyers need the owner's yes.
- An event carries ids, never an address or a name. Read them at the moment of sending.
- A mail that moves nothing forward should not exist. Ask first whether a notice is enough.
- Marketing mails also need consent and count against the limit for each week.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No mail at all | The worker, then **Settings › Email sending** with its test mail |
| One person gets none | The address is blocked. An admin can free it |
| An old text is sent | The draft was saved but not published |
