---
title: New Terms of use
description: See which version of the Terms a buyer accepted, and tell buyers by email about a new one.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#customers.security.terms
  - apps/admin/messages/en.json#content.pages.editor.buyer-terms
  - apps/admin/src/content/pages/seller-terms-warning.tsx
  - apps/api/src/modules/legal/application/buyer-terms-flow.ts
  - apps/api/src/modules/notifications/domain/terms-notice.ts
offByDefault:
  switch: The email in the rule Tell buyers about new Terms of use
  where: 'Settings, Rules, under Law & tax. The starting value is Tell nobody'
  before:
    - Mondapac has approved the words of the email
    - The platform sends real emails
    - The Terms of use that are published now are the right ones
---

A buyer accepts the Terms of use when signing up and when ordering. The platform keeps which version that was. When you publish a new version, it can tell the buyers by email. Nobody has to accept again.

- <i class="i-layout"></i> **Where:** the accepted version is in **Customers**: select the customer and open **Account & security**, then **Privacy**. The choice about the email is in **Settings**, **Rules**, in the row **Tell buyers about new Terms of use**.
- <i class="i-users"></i> **Who can use it:** roles that can see a customer's consent see the version. Platform Administrators change the rule, with a two-step code.

## The record of the accepted version

The record is always on. It does not depend on the rule.

| The buyer | What is kept |
| --- | --- |
| Signs up, or signs up again before confirming the email address | The version that was published at that moment |
| Places an order and pays | The version that was published when the order was placed, unless this buyer already has a record of it |

The customer page shows the newest version, when it was accepted, and whether that was at sign-up or with an order. **No accepted version recorded yet** means that the buyer signed up before this record existed and has not ordered since. The records stay when the account is deleted, without a name or an email address.

## The two choices of the rule

| Choice | What buyers get |
| --- | --- |
| **Tell nobody** (the starting value) | Nothing |
| **Send an email** | One email for each new version |

**Days of notice** is 14 at the start, and you can choose 14 to 90. The email names the day the new version applies from. That day is at least this many full days after the email.

## What happens after you publish

1. You publish the page **Terms of use**. Every version counts as new, also when you only corrected a word. The page editor reminds you of this. The first version is never announced, and neither is a version with exactly the text buyers read the day before, for example when you put back the old text.
2. For 24 hours nothing is sent. If you publish again in that time, only the newest version is announced.
3. After that the emails go out in small groups. Each buyer gets one.
4. Checkout shows the new version from the moment you publish it, also before the day in the email. An order placed after that moment is recorded with the new version.

The email goes to buyers who confirmed their email address and signed up before the version was published. It is about the account, not marketing, so buyers cannot opt out of it. A version that was published more than 30 days ago is not announced any more.

## Turn it off again

Choose **Tell nobody** and let it start at once. Emails that already went out cannot be taken back.

## Example

You publish version 4 of the Terms of use on 1 March at 10:00, and the rule sends an email with 14 days of notice. On 2 March after 10:00 the emails go out. They say that the new version applies from 18 March, and that an order placed from now on is already under it. Sara reads the email and does nothing. She orders on 20 March, and her customer page now shows version 4.
