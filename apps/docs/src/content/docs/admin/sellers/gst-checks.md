---
title: GST checks
description: Find the sellers whose GST answer the business register does not confirm, and settle each one.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#sellers.list.tax-check
  - apps/admin/messages/en.json#sellers.list.filter.tax-check
  - apps/admin/src/sellers/sellers-cells.tsx
  - apps/admin/src/sellers/tax-report.tsx
  - apps/api/src/modules/sellers/domain/tax-check.ts
  - apps/api/src/modules/sellers/domain/register-recheck.ts
offByDefault:
  switch: The lookup in the business register
  where: sellers.registerLookup in config/markets/AU.json, and the access key of the register on the server
  before:
    - The access key for the business register (ABN Lookup) is set on the server
    - The words of the email to the seller are approved
    - The line "The warning is not in use yet" is taken out of the Seller terms
---

The tax on an order follows what the seller told us: registered for GST or not. The platform asks the business register about every approved seller **once a month** and compares the answers. **GST checks** lists the sellers where they do not agree, and the sellers who told us that their GST status changed.

:::note[Reports from sellers are in use]
The question to the business register is off for now. The reports that sellers send are not: they are in this list from the start.
:::

- <i class="i-layout"></i> **Where:** **Inbox**, **GST checks**. The number beside it is how many sellers wait. It is red when a date has passed.
- <i class="i-users"></i> **Who can use it:** Platform Administrators.

The page is the **Sellers** list with the filter **GST check**, so search, the other filters, saved filters and export work as always.

![The list of sellers whose GST answer the business register does not confirm, the most urgent first](../../../../assets/admin/gst-checks.webp)

## What you see

| In the column GST check | What it means |
| --- | --- |
| "Seller: Registered" and "Register: Not registered", or the other way round | The two answers are different |
| "Settle by" and a date | The day that the seller was told |
| **Overdue** | The time of that day has come and nothing was settled |
| **Seller sent a report** | The owner of the store told us about a change. It has no effect until you settle it |
| **Business number not active** | The register does not know the business number, or it was cancelled |

The most urgent seller comes first: one without a date, such as a business number that is not active or a report, then the earliest date.

## Settle a check

1. Select the seller. Its page opens at **GST**.
2. Look at the two answers, and at the document the seller sent by email.
3. Choose what is right:
   - **The seller is right:** select **Confirm with evidence** and add the document. The status stays as it is.
   - **The register is right:** select **Change status**, or **Fix** if the status was wrong from the start.
   - **The register was corrected meanwhile:** select **Check ABN now**.
4. The seller leaves the list.

## Settle a report from a seller

The owner of a store reports a change in **Settings**, **GST status** of the seller panel. If the register shows the same status, the report is settled at once. Every other report waits for you, and so does the first status of a seller who never gave one.

1. Select the seller. **GST** says "The seller sent a GST report", with the status and the date the seller gave.
2. Look for the document in the email of the seller.
3. Choose:
   - **The document shows it:** select **Review report**. The status and the date are filled in. Add the reason and the document, and save with your two-step code.
   - **There is no document, or it shows something else:** select **Turn down** and choose a reason. The seller reads the reason on its page **GST status** and can send a new report.

If you record another status than the seller reported, the report ends too, and the seller reads that our check showed a different status. A report the seller sends while you are recording stays open.

When the register agrees with a report, the new status counts from the day it agreed. If the seller gave an earlier date, **GST** says "The seller gave an earlier start date". If a document shows that date, select **Fix start date**. This is not in the list of GST checks: you see it when you open the seller.

## A business number that is not active

For a **business number that is not active**, email the owner and ask what happened. The address is in the column **Owner**. The seller leaves the list when the register shows the number as active again: select **Check ABN now** to ask it. The number of an approved seller cannot be changed in the panel yet.

## What happens by itself

- **The seller gets one email** when a difference is found, with the date to settle it by, and a warning on its **Dashboard**. A business number that is not active sends no email.
- **Buyers can still buy** from the store, also after the date. Whether a difference closes a store is a rule of the market. See [Sellers closed for buying](/admin/sellers/gst-status-and-buying/).
- **A check never changes a status.** Only an admin does.
- **No answer is not a difference.** If the register does not answer or does not show the GST status, nothing changes for the seller. The platform asks again a day later or at the next monthly check.

## Example

Leila's store is registered for GST. In March she cancels the registration and forgets to tell us. The monthly check on 12 March finds "Not registered". She gets an email: "Please check your GST status", to settle by 26 March.

1. You open **GST checks**. Her row says "Seller: Registered", "Register: Not registered" and "Settle by 26 Mar 2027".
2. You select her store. She has sent the letter of the tax office.
3. You select **Change status** and record "not registered" from the day in the letter. Her row disappears.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **GST checks** is not in the menu | Your role may not see the GST details of sellers | Ask a Platform Administrator |
| The list is always empty | No seller has sent a report, and this market has no register lookup yet or every answer agrees | Nothing. Open a seller: **GST** says "Not checked" when the register was never asked |
| A seller is still in the list after you settled the difference | The business number itself is not active | Email the owner. The seller stays in the list until the register shows the number as active |
