---
title: GST status
description: See the GST status Mondapac uses for your store, and tell us when it changes.
reviewed: 2026-12-27
covers:
  - seller:/settings/gst
sources:
  - apps/seller/messages/en.json#gst-status
  - apps/seller/src/gst-status/**
  - apps/api/src/modules/sellers/domain/tax-report.ts
---

The tax on your orders follows your GST status: registered for GST or not. On this page you see the status we use, and you tell us when it changes.

- <i class="i-receipt"></i> **Where:** in the menu, select **Settings**, then **GST status**.
- <i class="i-users"></i> **Who can use it:** the owner of the store.

![The GST status page. The store told us about a new registration, and the report waits for a check](../../../../assets/seller/gst-status-page.webp)

## What you see

| Under **Your GST status** | What it means |
| --- | --- |
| **Confirmed** | The business register shows the same status, or we have checked your document |
| **Different in the business register** | The register shows something else. The page says until when to settle it |
| **Not confirmed yet** | Nobody has confirmed your answer yet |

In Australia we do not ask the business register yet. We check documents by hand for now.

## Report a change

1. Under **Report a change**, choose **Registered** or **Not registered**.
2. If your status changed, enter the date your registration started or ended.
3. Select **Send report**.
4. If the business register shows the same status, your new status counts from that moment. If it should start earlier, email us a document. If we had no status from you yet, we always ask for a document.
5. If not, the page says **Waiting for our check**. Select **Email a document**, and attach a document that shows the status, for example a letter from the tax office.

:::note[A report alone changes nothing]
Until the register shows the same status, or we have checked your document, the GST on your orders follows the old status. Orders you already have never change.
:::

You can have one open report at a time, and send three in 24 hours. If you made a mistake, select **Take report back**, then **Take back**, and send a new one.

## The answer to your report

| You see | What it means |
| --- | --- |
| **Accepted** | Your new status counts |
| **Not accepted** | The page says why: no document arrived, the document was not clear, or our check showed a different status. You can send a new report |
| **Taken back** | You took the report back, so nothing changed |

We do not send an email about the answer yet. Look at this page again after a few days.

## Example

Sara's store is not registered for GST. On 20 December her registration starts.

1. On 27 December she opens **GST status**, chooses **Registered** and enters 20 December.
2. The page says **Waiting for our check**. She emails the letter from the tax office.
3. The next day the page says **Accepted**, and "Registered for GST since 20 Dec 2026".

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "We already have this status, and it is confirmed." | You chose the status we use | Nothing |
| "You can send three reports in 24 hours." | You sent three already | Try again tomorrow, or email us |
| **GST status** is not in **Settings** | You are not the owner of the store | Ask the owner |

If you are not sure whether you must be registered, ask your accountant or tax adviser. Mondapac does not decide this for you. What the notice on the Dashboard means is in [Your GST status and buying](/seller/accounting/gst-status/).
