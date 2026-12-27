---
title: Emails that go out by themselves
description: Switch on the welcome, the coupon reminder and the email to a customer who has been away, and set when each one goes out.
reviewed: 2026-12-26
covers:
  - admin:/automatic-emails
offByDefault:
  switch: Automatic emails
  where: notifications.automaticMails.mode in config/markets/AU.json
  before:
    - The business name, number and address are filled in, and there is a support email address
    - All three emails were tried with test accounts of the team
    - Customers who asked to delete their account get none of them
sources:
  - apps/admin/messages/en.json#automatic-emails
  - config/markets/AU.json#notifications
---

Three marketing emails go to a customer without anybody sending them:

| Email | Goes out |
| --- | --- |
| **Welcome** | Some time after a customer first agrees to offers by email, if they have not ordered yet. It names the first-order discount when they can use it |
| **Coupon ends soon** | Before a coupon that the customer can use ends |
| **It has been a while** | Some weeks after the last paid order. It can go out for one week, then no more |

- <i class="i-mail"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Automatic emails**.
- <i class="i-users"></i> **Who can use it:** admins whose role includes the permission for it. At first only Platform Administrator has it.

They go only to customers who agreed to offers by email. A customer gets at most two marketing emails a week, campaigns included, and none at night. A small part of the customers is left out of each email on purpose, so that its effect can be measured later.

## Switch an email on or off

Use the switch beside the email. Switching on asks for the code from your authenticator app. Switching off does not, so you can stop an email at once.

Switching one on also reaches the customers who are already inside its time.

## Change when an email goes out

1. Select **Change time** under the email.
2. Write the new time:

   | Email | What you set | Limits | At first |
   | --- | --- | --- | --- |
   | **Welcome** | Hours after the customer agrees | 1 to 72 hours | 1 hour |
   | **Coupon ends soon** | The earliest and the latest hour before the coupon ends, a day or more apart | 6 to 168 hours | 72 and 12 hours |
   | **It has been a while** | Days after the last paid order | 30 to 180 days | 60 days |

3. Write why you change it. Other admins see your reason on this page.
4. Select **Save**, and type the code from your authenticator app. The code is for this change only.

The new time works from the next run, within about 15 minutes.

### Who the new time counts for

Only customers whose moment is still to come. This has two good effects: an earlier time does not send a late email to everybody at once, and a later time does not send the same email twice.

The cost is that some customers get no email of this kind once: those who are between the old and the new time when you save, and those whose email is due but still waiting, for example for the end of the night. For example, you change **It has been a while** from 60 to 30 days. A customer who ordered 45 days ago gets none, and a customer who ordered 20 days ago gets it in 10 days.

If you change only the latest hour of **Coupon ends soon**: with a smaller number, a coupon that was already too close to its end stays without an email. With a larger number, a coupon that is now too close to its end gets none, also when its email was still waiting.

Changing the time back does not bring those customers back. So choose the time with care, do not change it often, and do it in the daytime.

## What became of the emails

The last column shows how many emails were sent in the last 30 days, and why others were not. It shows numbers only, never who got one.

## If nothing is sent

- **The page says that automatic emails are switched off for this market:** the switches and times can be set, but nothing goes out until the technical team switches the market on.
- **The page asks for the business details:** fill them in under **Settings**, then **Business details**.
