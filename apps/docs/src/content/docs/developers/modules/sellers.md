---
title: sellers
description: The business file of a shop, its public profile, its hours and whether buyers can buy from it.
reviewed: 2026-12-30
covers:
  - module:sellers
sources:
  - apps/api/src/modules/sellers/contracts/sellers.facade.ts
  - apps/api/src/modules/sellers/domain/buying-gate.ts
  - apps/api/src/modules/sellers/domain/seller-status.ts
---

`sellers` knows everything about a shop as a business: who runs it, where it is, when it is open and what the public sees of it. It does not know its products (`catalog`), its orders (`ordering`) or its money (`commission-payouts`).

## Main ideas

- <i class="i-file"></i> **Business file.** What the shop tells us: number in the business register, tax registration, address, activities. Every sending makes a frozen **revision**, so a reviewer decides on exactly what was sent.
- <i class="i-check"></i> **Status.** What the shop sees, worked out from the file and from the access state of `identity`: for example details incomplete, ready to submit, awaiting review, changes needed or approved.
- <i class="i-lock"></i> **Buying gate.** An approved shop can still be closed for buying, for example because its tax registration is not settled. It can go on working in the panel, and it is paid for the orders it has.
- <i class="i-clock"></i> **Hours and status.** The weekly hours, special days, and a shop that is busy, paused or closed for some days.
- <i class="i-map-pin"></i> **Service area.** The parts of a city where Mondapac takes shops and delivers. Areas are data that an admin edits, never code.
- <i class="i-star"></i> **Health.** A score from cancellations, lateness, ratings, lost disputes and reports. The lowest part decides. The score only informs; nothing punishes a shop by itself.

## What talks to it

- The seller panel: [its own file, profile, hours and settings](/api/reference/sellers/site/).
- The admin panel: [review, tax registration, service areas and health](/api/reference/sellers/admin/).
- The buyer site: [stores and their pictures](/api/reference/sellers/site/).
- Almost every module that shows or sells something asks `sellingEligibility`: may this shop sell now? That is the only place with the answer.

## Work in the background

Jobs check the numbers again in the business register, count the health once a day, look at the buying gate every few minutes, and delete applications that nobody finished. The Market decides how long an application is kept.

## Example

A butcher in Brisbane signs up. `identity` makes the account and says so in an event. `sellers` hears it and creates an empty file. The owner fills in the three steps (business, store, address) and sends. A reviewer sees revision 1 with the answer of the register beside it, and asks for a better photo of the shop. The owner sends revision 2, and the reviewer approves it. Both revisions stay.

## When you change it

- A new field of the business file needs four things: a draft part, a setup step, the frozen revision, and the reviewer's screen. The type check names what you forgot.
- Personal fields are encrypted with the key of that seller. Never copy one into an event, a log or another module.
- Never write "approved, so it may sell" in another module. Ask `sellingEligibility`.
- Hours are in the time zone of the shop, not of the Market.

## If something goes wrong

| You see | Look at |
| --- | --- |
| An approved shop has no Add to cart | The buying gate and the shop's hours, on the seller's page in the admin panel |
| The register check has no answer | The register's key under **Settings › Connections**. An admin can check by hand |
| A shop cannot finish step 3 | Its address is outside every service area that takes sellers |
