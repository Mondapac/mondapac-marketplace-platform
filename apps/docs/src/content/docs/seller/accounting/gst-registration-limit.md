---
title: The warning near the GST limit
description: Why your Dashboard says that your sales are close to the GST registration limit, how we count, and what to do.
reviewed: 2026-12-27
sources:
  - apps/seller/messages/en.json#registration-warning
  - apps/seller/src/registration-warning/**
  - apps/api/src/modules/reporting/domain/registration-warning.ts
---

A business in Australia usually has to register for GST when its sales in 12 months, without GST, are $75,000 or more. If we have no record that you are registered, we tell you when your sales on Mondapac come close to that limit. The notice is **information, not tax advice**. It changes nothing in your store or your orders.

- <i class="i-layout"></i> **Where:** a notice at the top of the **Dashboard**.
- <i class="i-users"></i> **Who can see it:** people in your team who can see your orders. Buyers do not see it, and Mondapac's admins have no list of the sellers who get it.

![The notice on the Dashboard of a store whose sales are close to the limit](../../../../assets/seller/gst-registration-limit.webp)

## When you see it

The tax office looks at two periods, so we do too. You see the notice when one of them reaches $60,000, which is 80% of the limit:

| Period | How we count |
| --- | --- |
| **Last 12 months** | Your sales on Mondapac in the 12 months that end today |
| **Next 12 months** | What you would sell in a year if you keep selling as in the last 90 days. If you started later, we use the days since your first sale, and at least 30 days |

We can change these numbers when the law or our tax adviser says so. The notice always shows the limit we use now.

## What we count

- <i class="i-check"></i> Your sales on Mondapac without GST, also goods that have no GST, such as fresh food.
- <i class="i-check"></i> The part of a discount that Mondapac paid, because you are paid that part.
- <i class="i-info"></i> Refunds and cancelled orders are **not** taken off, so the real amount can be lower.
- <i class="i-info"></i> If we did not know your GST status when you sold something, the GST on that sale is still in the amount.
- <i class="i-info"></i> The delivery fee is not counted. Mondapac supplies the delivery.
- <i class="i-info"></i> We cannot see what you sell in your shop, at a market or on another site. The limit is for all sales of your business: add them yourself.

## What to do

1. Add what you sell in other places to the amounts in the notice.
2. Ask your accountant or the tax office whether you have to register, and by when. The tax office gives you only a short time to register once you have to: [Registering for GST](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/registering-for-gst).
3. When you are registered, email us a document that shows it. Select **Email** with our address at the end of the notice. We check it and record it, and the notice disappears. Your next orders then carry GST.

## Example

Leila sells home-made sweets and is not registered for GST. In the last 12 months she sold $31,200 on Mondapac. Her sales grew in the last 90 days, and at that pace she would sell $82,400 in the next 12 months. Her **Dashboard** says "Your Mondapac sales may get close to the GST registration limit of $75,000, or pass it, in the next 12 months". She also sells $10,000 a year at a market, so she asks her accountant now.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| The notice, but you are registered for GST | We have not recorded your registration | Email us a document that shows it |
| No notice, but you think you are close to the limit | We count only Mondapac sales, and a missing notice does not mean that you are below the limit | Add up all your sales and ask your accountant |
| The notice disappeared | Your sales or your pace fell, we changed the numbers we use, or we recorded your registration. It does not mean that you are below the limit | Look at [your GST status](/seller/accounting/gst-status/), and ask your accountant if you are not sure |
