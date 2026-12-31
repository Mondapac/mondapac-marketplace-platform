---
title: Activity
description: Find out who did what and when, in every part of the platform.
reviewed: 2026-12-31
sidebar:
  order: 3
covers:
  - admin:/security/activity
sources:
  - apps/admin/messages/en.json#activity-log
  - apps/admin/src/activity-log/**
---

Whenever somebody changes something, the platform writes a record. This page lists those records for the whole market, so you can answer a question like "who changed this commission, and what was it before?".

- <i class="i-lock"></i> **Where:** open **Audit Logs**, then **Activity**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `security.audit-log.view`. Only a Platform Administrator can give it to a role.

Nobody can change or delete a record, here or anywhere else in the panel.

## Read the list

| Column | What it says |
| --- | --- |
| **When** | The time, in your own time zone. The newest is first |
| **Who** | The team member. **System** means that the platform did it by itself |
| **Action** | What was done. Select it to open the record |
| **On** | What it was done to, such as a seller or an order |
| **Changed** | The names of the fields. The values are in the record |
| **Area** | The part of the platform |

Customers and people of a seller's team are never named here. Their rows say **A customer or a seller's team**.

The list starts with the last 30 days. Remove **When** above the list to search everything that is kept. With page numbers, the list says "more than 10,000" above that number and does not count further.

## Find a record

- **Views:** **People**, **System**, **Money**, **Access and security**, and **Views and exports**.
- **Search:** write a word of the action, such as "commission". You can also paste an ID or an order number.
- **Filter:** by time, person, area, module, action, seller, record or request. More conditions make the list shorter.
- **Save filter…** keeps the filters under a name for next time. The search text is not saved. To share a filter with the team, the role also needs `security.audit-log-saved-filter.share`.

The address in the browser follows your view and filters. Send it to a colleague who may open this page, and they see the same records. The search text and the sort order are not in the address, and days follow the time zone of the reader.

## Open it from another page

If your role may open this page, other pages have a link **Audit log** that shows only the records you need, over all time:

- **An order:** at the top for the order itself, on the part of each store, and on each refund.
- **A seller:** in the menu **More actions**. It shows every record that names the store.
- **An admin:** in **Settings**, **Admins**, in the actions of a person. It shows what that person did.
- **A security alert:** at the top for the alert, and **Audit log of this account** when the alert is about an account.

On the **Activity** tab of a seller, select an action to open its record.

## Read one record

Select an action. The record opens beside the list.

- **Before** and **After** show the value of each field. **Not recorded** means that this side was not written down.
- **With two-step code** means that the person gave a code from their app for this action.
- **Sealed** means that the record is part of the chain that shows whether somebody tampered with the log. A new record is sealed after about 5 minutes.
- **Same request:** one click can write more than one record. **Show them** lists the others.
- **Show all by this person** and **Show all on this record** filter the list.
- **Technical details** holds the action code and the IDs, for the technical team.

An amount or a rate is shown only when your role may also see it on its own page. Otherwise you read **Your role can't see this value**.

Looking is recorded too: once an hour for the list, and once an hour for each record you open.

## Export records to a file

You can take records out as a CSV or XLSX file, for example for an accountant or a lawyer. Your role needs `security.audit-log.export`. Only a Platform Administrator can give it to a role.

1. Select the records you want. For everything the filters match, select all on the page, then **Select all matching**.
2. Select **Bulk action**, then **Export**.
3. Choose **CSV** or **XLSX**, then select **Export**.
4. Enter the code from your authenticator app.

- **What is in the file:** the columns you see, the values from before and after, whether a two-step code was given, and the IDs.
- **Before** and **After** use the names of the log. For example, `rateBps: 1200` is a rate of 12%. Money is written as an amount, such as `20.00 AUD`.
- **Times** are in UTC, so a file reads the same everywhere.
- **Values your role can't see** stay out here too. The cell says so.
- **On** can be empty when a name was not available. The record ID is always there.
- **Limits:** up to 200 records that you select one by one, or up to 10,000 records that match the filters. If more match, you get no file. Choose a shorter time and export in parts.

Every export is recorded with your name, the format and the number of records.

The file no longer has the protection of the log: anybody who holds it can read or change it. Keep it in a safe place, and delete it when you are done.

## Example

Green Valley Foods asks why its minimum order went from $20 to $30. Nadia opens the page of the store and selects **Audit log** under **More actions**. She finds "Changed a seller's minimum order" and selects it. The record says that Tom did it on Monday at 10:12, with both amounts. She asks Tom for the reason and answers the seller.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **No records match** | The time or the filters are too narrow | Remove **When**, or select **Clear all** |
| **This record was not found** | The link is wrong, or the record belongs to another market | Ask for the link again |
| **You opened many records in the last hour.** | There is a limit of 300 records an hour for each admin | Wait a while. The list itself still works |
| **Bulk action** is not there | Your role can't export records | Ask a Platform Administrator for `security.audit-log.export` |
| **Too many records to export** | More than 10,000 records match | Choose a shorter time or add a filter |
| **The file could not be made** | A part of the platform did not answer | Try again in a minute |
| A reason is missing | The log says that a reason was given, not what it says | Open the page of the seller or the order and read it there |
