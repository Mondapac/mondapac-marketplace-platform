---
title: Offer review and emergency stop
description: Set which new offers wait for an admin, flag a category, and make every new offer wait in an emergency.
reviewed: 2026-12-30
covers:
  - admin:/settings/offer-review
  - admin:/settings/offer-review/categories
  - admin:/settings/emergency-stop
sources:
  - apps/admin/messages/en.json#offer-review-settings
  - apps/admin/messages/en.json#emergency-stop
  - apps/admin/src/offer-review-settings/**
  - apps/admin/src/offer-review-emergency-stop/**
---

When a seller offers a product, the offer can go on sale at once or wait for an admin. These pages set which of the two happens.

- <i class="i-list-checks"></i> **Where:** open **Settings**, then **Offer review** or **Emergency stop** under **Catalogue**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.offer-review.view`. To change it, it needs `settings.offer-review.manage`. The emergency stop needs `settings.offer-review.emergency-stop`. Each change asks for a two-step code.

![The first Offer review settings: the review mode, and offers with a certification badge](../../../../assets/admin/rest/offer-review.webp)

## Choose the review mode

| Mode | What happens |
| --- | --- |
| **Risk-based** | Offers that pass the automatic checks go on sale. Only risky ones wait |
| **Every offer** | All new offers wait for an admin |
| **No review** | Offers go on sale without an admin |

The mode does not weaken the certificates. A badge such as Halal is always checked against the certificate of the seller. **Offers with a certification badge** decides whether they also wait for an admin. With **No review** they do not wait.

With **Risk-based**, you also set what counts as a risk: how many first offers of a new seller wait, how far a first price may be from the usual price, and how many offers are checked after they went on sale. Those stay on sale during the check.

**Queue alert** tells the reviewers when too many offers wait or the oldest one waits too long.

## Flag a category

Open **Flagged categories**. For a category you can turn on **Always review** or **Review stop**. With both, new offers wait for an admin. The stop counts also when the mode is **No review**. Neither one keeps sellers from sending offers. A flag also counts for the categories under it. Enter a reason and your two-step code. **Always review** needs the permission `catalog.category-review.manage`, and **Review stop** needs `catalog.offer-review-stop.manage`.

## The emergency stop

Use it for a wave of fraud or an incident.

1. Open **Emergency stop** and enter a reason.
2. Select **Turn on emergency stop**, confirm, and enter your two-step code.

Every new offer now waits for an admin, also from sellers you trust. Some changes of live offers wait too, such as a new badge or description. **Offers that are already on sale stay on sale.** A red banner shows on every page of the admin panel. The stop does not end by itself, so turn it off when the incident is over. Sellers only see that their offer is in review.

## Example

On a Saturday, several new shops offer the same phone at a very low price. Tom turns on the emergency stop with the reason "Suspicious phone offers, checking". The team looks at the queue, pauses two shops, and turns the stop off after three hours.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Emergency stop is on" on every page | Somebody turned it on | Select **Open emergency stop** to see who and why |
| "Offer review stop is on" | A seller or a category has a stop of its own | Follow the link and check whether it is still needed |
| "Someone switched it a moment ago." | Two admins acted at once | Look at the state that is shown now |
