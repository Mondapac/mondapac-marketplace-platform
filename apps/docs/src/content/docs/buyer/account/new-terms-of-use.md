---
title: When our Terms change
description: How we tell you about new Terms of use, and what you have to do.
reviewed: 2026-12-27
offByDefault:
  switch: The email about new Terms of use
  where: 'Admin panel, Settings, Rules: Tell buyers about new Terms of use'
  before:
    - Mondapac has approved the words of the email
    - The platform sends real emails
sources:
  - apps/api/src/platform/mail/texts/parts/legal-mails.ts
  - apps/api/src/modules/notifications/domain/terms-notice.ts
---

You accept our Terms of use when you make an account and when you order. When we change them, we send you an email. You do not have to accept them again.

- <i class="i-layout"></i> **Where:** the email goes to the address of your account. The Terms themselves are at the bottom of every page, under **Terms of use**.
- <i class="i-users"></i> **Who gets it:** everyone who has an account with a confirmed email address, and had it before the new version came out.

## What the email says

The email names the day from which the new version applies, at least 14 days later, and has a button to read it. Orders you placed before we published the new version are not affected. Any order you place after that is under the new version, also before the day in the email.

This email is about your account, so you also get it when you said no to marketing emails.

## If you do not agree

You can delete your account before that day, in your account settings. If you do not see **Delete account** there, ask support to close it. This is not possible while you have an open order, refund or wallet balance.

## Example

You have had an account since January. In March we publish new Terms. A day or two later you get the email "Mondapac has new Terms of use". It says from which day they apply. You read them, agree and do nothing more.
