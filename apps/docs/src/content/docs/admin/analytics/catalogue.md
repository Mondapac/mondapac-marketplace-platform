---
title: Catalogue
description: See whether there is enough to sell, whether certificates are in order, and what shoppers searched for and did not find.
reviewed: 2026-12-30
covers:
  - admin:/analytics/catalogue
sources:
  - apps/admin/messages/en.json#analytics.catalogue
  - apps/admin/messages/en.json#dashboard.kpis.searches
  - apps/admin/src/analytics/catalogue.tsx
---

The **Catalogue** page under **Analytics** shows whether shoppers find what they look for. Four counts are of this moment. Only the searches follow the period.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Catalogue**.
- <i class="i-users"></i> **Who can use it:** admins who may see products or certificates. Each card shows only what your role can open.

![Catalogue analytics: active listings, out of stock, certificates expiring, lapsed certificates and searches with no results](../../../../assets/admin/rest/analytics-catalogue.webp)

## The cards

| Card | What it shows | What to do |
| --- | --- | --- |
| **Active listings** | Offers a shopper can buy now | Watch that it grows |
| **Out of stock** | Active listings with nothing left | Talk to the sellers with the most of them |
| **Certificates expiring** | Approved certificates that end soon | Remind the sellers. Open **Certification** |
| **Lapsed certificate** | Listings that still carry a certification tag after the certificate ended | It should be 0. If not, open **Work queue** the same day and find **Certified listings without a valid certificate** |
| **Searches with no results** | The ten texts shoppers searched most without finding anything | Look for a seller or a product |

When **Lapsed certificate** is not 0, it says **Incident**. Open **Work queue** and find **Certified listings without a valid certificate**. It counts the same listings.

## Searches and privacy

A text is shown only on days when at least 10 signed-in shoppers searched it. So nobody can read what one person typed. That is why the list can be empty while shoppers do search.

## Example

"Camel milk" stands at the top with 9 days and 140 shopper-days. That means shoppers searched it on 9 days, and 140 is the shoppers of each day added up. No seller has it. The team asks two dairy sellers whether they can offer it.
