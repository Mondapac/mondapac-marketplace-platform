---
title: Store hours
description: Set when your store is open, close it for some days, or pause it for a while.
reviewed: 2026-12-26
covers:
  - seller:/settings/store-hours
sources:
  - apps/seller/messages/en.json#store-hours
  - apps/seller/messages/en.json#store-status
  - apps/seller/src/store-hours/**
offByDefault:
  switch: Store hours
  where: Admin panel, Settings, Order acceptance
  before:
    - Every API and worker server runs a version that counts order deadlines in store hours.
    - The open work on store hours in docs/future-enhancements is done.
---

Your opening hours tell customers when you can take and prepare an order. They also protect you: the time to answer an order counts only while you are open.

- <i class="i-clock"></i> **Where:** in the menu, select **Settings**, then **Opening hours**. To pause for a moment, use the store status at the top of every page.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them see opening hours. Changing them, and setting the store status, need their own permission.

![The Opening hours page. The hours of each day of the week, and a preview of the next seven days](../../../../assets/seller/store-hours.webp)

## What your hours change

- <i class="i-user"></i> Customers see "Open now" or your next opening time.
- <i class="i-zap"></i> Instant and Same day delivery are offered only while you are open.
- <i class="i-calendar"></i> Delivery windows and pickup times are only within your hours.
- <i class="i-clock"></i> Your time to accept an order counts only while you are open.

## Set your weekly hours

1. Turn on **Use your own opening hours**. Until you do, your store follows the usual hours of Mondapac.
2. For each day, choose **Open** or **Closed** and set the times. Select **Add hours** for a second period, for example after a lunch break.
3. Select **Copy to other days** to use the same hours again.
4. Check **Next 7 days**, then select **Save changes**.

An end earlier than the start means that you close after midnight.

## Add special days

Special days replace your weekly hours, for example on a public holiday.

1. Under **Special days**, select **Add from calendar** and tick the public holidays on which you close.
2. For other days, select **Add a day**. Choose the date, a name that customers see, and the hours if you are open.
3. Save your changes.

## Close for several days

Use this for a holiday, a renovation or stocktake.

1. Select **Close for days** and choose the first and the last day.
2. Write a message for customers, for example "Back on Monday 12 January".
3. The window lists orders that still need you. Closing does **not** cancel them. Finish them. If you cannot, [reject them or mark their items unavailable](/seller/sales/reject-or-unavailable/).
4. Confirm. When you are ready earlier, select **Open again**.

## Pause for a moment

Select the store status at the top of the page:

| Status                                       | Use it when                                    | What happens                                                                             |
| -------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| <i class="i-check"></i> **Taking orders**    | Everything is normal                           | Customers can order                                                                      |
| <i class="i-clock"></i> **Busy**             | You can still take orders, but slower          | Each new order gets more time to prepare. Customers see that it takes longer             |
| <i class="i-ban"></i> **Paused**             | You cannot take more for now                   | No new Instant or Same day orders until the pause ends. Customers can still order for later |
| <i class="i-calendar"></i> **Closed for days** | You close for a holiday                      | See above                                                                                |

![The menu of the store status, with Taking orders, Busy, Paused and Closed for days](../../../../assets/seller/store-status.webp)

Orders that you already have keep their times. Keep answering and preparing them.

## Example: the oven breaks on Friday

At 17:10 Omar's oven stops. He selects **Paused**, for 1 hour, with the reason **Equipment problem**. Only Mondapac sees the reason. Customers see when the store is back. The oven runs again at 17:50. He selects **End now**, and new orders come in.

## If something goes wrong

| You see                                                     | Why                                                     | What to do                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| "You can't open opening hours"                              | Mondapac has not opened them yet, or your role has no access | Ask the owner of the store                               |
| "Your store is closed for days. Choose Taking orders first." | A closing is active                                    | End the closing before you choose another status              |
| "Someone changed the opening hours."                        | A colleague saved first                                 | Reload the page and try again                                 |
| "You have reached the limit of … special days."             | The list is full                                        | Remove days that are over                                     |
