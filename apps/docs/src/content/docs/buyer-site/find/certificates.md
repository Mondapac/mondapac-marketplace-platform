---
title: Certificates and badges
description: When the buyer site shows a badge, what the details say, and what the team never writes.
reviewed: 2026-12-31
sidebar:
  order: 5
covers:
  - web:/help/certificates
sources:
  - apps/web/src/certification/**
  - apps/web/messages/en.json#product
  - docs/features/08-certifications.md
  - docs/adr/0012-manufacturer-certification-and-claim-basis.md
---

A badge such as Halal is the promise of Mondapac to the buyer. No person and no text switches it on: the platform works it out from the approved certificates each time a page opens.

- <i class="i-shield-check"></i> **Where on the site:** on product cards, on the product page under **Certificates**, on the page of a store, and as a filter in the list of **Sellers**.
- <i class="i-users"></i> **Who sees it:** everyone.

![The part Certificates of a product page, with who issued the certificate and until when it is valid](../../../../assets/buyer/certificates.webp)

## When a badge shows

The offer needs a certificate of exactly this type that is approved and not expired. There are two ways:

- <i class="i-store"></i> **Of the store:** the seller holds it, and it covers this offer.
- <i class="i-package"></i> **Of the maker:** the factory holds it for this product. It counts only when the category allows it, the pack is sold closed, and the seller confirmed that for the offer. **This way is off by default** (`certification.manufacturerBasisEnabled` in the Market file).

If something cannot be checked, there is no badge. It is never "probably yes".

## A certificate or the seller's own word

For some types a seller can declare something without a certificate. The buyer then sees **seller's own declaration** beside the name, and in the details: "This is not a certificate from an outside body." Never call this certified when you write to a buyer.

## When a badge goes away

| What happened | When buyers see it |
| --- | --- |
| The certificate expired | At once, on the day after its last day |
| An admin suspended or revoked it | At once |
| The seller sent a new one | When an admin has approved it |

The offer goes off sale with it. It comes back when a certificate is valid again, or when the seller takes the badge off the offer.

## What you may say to a buyer

- You can say who issued the certificate and until when it is valid. It is on the page.
- Do not say that a product without a badge is halal, vegan or organic, also when the seller says so.
- Do not give a religious ruling. Mondapac reviews certificates and issues none.

## Example

A buyer writes: "Last week this lamb was Halal, now it is not. Did you sell me something else?" Omid opens the certificate of the store. It ended on Sunday, and the new one waits for review. Then he looks at the day of the order: it was Friday, before the last day. So he answers: on the day of the order the certificate was valid, the store has sent a new one, and we show the badge again when it is approved.

If the order was placed after the last day, he does not say that it was covered. He asks the team that checks the certificates.
