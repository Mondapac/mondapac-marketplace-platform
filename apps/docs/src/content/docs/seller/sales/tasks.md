---
title: Today's tasks
description: See everything that waits for your store, the most urgent first.
reviewed: 2026-12-26
covers:
  - seller:/tasks
sources:
  - apps/seller/messages/en.json#tasks
  - apps/seller/src/work-queue/**
---

**Today's tasks** collects the work that waits for you in one list, so you do not have to open every page to find it. Look at it when you open the store and again before you close.

- <i class="i-inbox"></i> **Where:** in the menu, select **Today's tasks**. The most urgent tasks are also on the **Dashboard**.
- <i class="i-users"></i> **Who can use it:** every member of your team. Each person sees only the tasks their role can do.

![The Today's tasks page. Each row names a task, the number of items and how late or how old it is](../../../../assets/seller/tasks.webp)

## What each task means

Every row is one kind of work. Select it to open the page where you do it.

| Task                                      | Level                                                | What to do                                                                                                |
| ----------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Orders past their delivery promise        | <i class="i-alert-circle"></i> **Urgent**            | Pack these orders first and mark them ready                                                               |
| Orders waiting for your answer            | <i class="i-alert-circle"></i> **Urgent**            | [Accept or reject each one](/seller/sales/orders/) before its time runs out                               |
| Disputed payments to contact us about     | <i class="i-alert-circle"></i> **Urgent**            | A customer has questioned a payment with their bank. Contact Mondapac and tell us what you know           |
| Payouts paused or not set up              | <i class="i-alert-circle"></i> **Urgent**            | Finish your [payout account](/seller/accounting/payout-account/), or you will not be paid                 |
| Orders to ship today                      | <i class="i-calendar"></i> **Today**                 | Pack them today                                                                                           |
| Pickups ready, not collected              | <i class="i-calendar"></i> **Today**                 | Keep the order ready. The order page shows the time until which the customer can collect it               |
| Payouts on hold, disputes included        | <i class="i-calendar"></i> **Today**                 | See the reason on [Earnings](/seller/accounting/earnings/)                                                |
| Reviews to answer                         | <i class="i-clock"></i> **When you have time**       | [Answer your customers](/seller/customers/reviews/)                                                       |

The **Status** column tells you how pressing a task is: **Due in** 40 minutes, **Overdue by** 1 hour, or **Oldest** 2 days.

## Work through the list

1. Open **Today's tasks**. It starts with the view **Needs you**, which holds only tasks that have something in them.
2. Select the first row. The list behind it opens.
3. Do the work, then come back and take the next row.
4. When you see "All clear: nothing needs you right now.", you are done.

The views at the top narrow the list: **Needs you**, **All tasks**, **Urgent**, **Today** and **When you have time**.

## Example: opening the shop

Mina opens a grocery at 8:30 and sees three tasks.

1. **Orders waiting for your answer**, 2 items, due in 25 minutes. Mina accepts both.
2. **Orders to ship today**, 5 items. Mina prints the packing slips and gives them to the packer.
3. **Reviews to answer**, 1 item. This one can wait until the quiet hour after lunch.

## If something goes wrong

| You see                              | Why                                                  | What to do                                                                       |
| ------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| "Couldn't load" beside one task      | That one number could not be read just now           | Reload the page. The other tasks are still right                                 |
| "Your tasks could not be loaded."    | Mondapac could not be reached                        | Try again. If it keeps happening, tell support                                   |
| "You can't see today's tasks"        | Your role has no access to any of the tasks          | Ask the owner of the store (role **Seller Owner**) to change your role           |
| A task you expected is missing       | It has no items, or your role cannot do it           | Select **All tasks**. If it is not there either, ask the owner about your role   |
