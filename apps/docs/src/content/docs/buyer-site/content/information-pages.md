---
title: Information and legal pages
description: Help, About, Terms, Privacy and the pages for sellers, and why some of them say that they are not ready.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - web:/about
  - web:/terms
  - web:/privacy
  - web:/cookie-policy
  - web:/help
  - web:/help/contact
  - web:/help/delivery
  - web:/help/returns
  - web:/help/certificates
  - web:/sell
  - web:/sell/guidelines
  - web:/sell/terms
  - web:/sell/plans
sources:
  - apps/web/src/info/**
  - apps/web/src/help/**
  - apps/web/src/sell/**
  - apps/web/src/shell/coming-soon-pages.ts
  - config/storefront-page-seeds/AU.json
  - docs/modules/storefront/storefront.md
---

These pages hold text that admins write. Until somebody publishes one, the buyer site says "We are still building this page". A draft is never visible to buyers.

- <i class="i-info"></i> **Where on the site:** the links in the footer.
- <i class="i-users"></i> **Who sees them:** everyone. Admins write them under **CMS**, **Pages**.

## The pages

| Page | Address | Who can publish it |
| --- | --- | --- |
| Help centre, Delivery, Returns, Certificate labels | `/help` and below | One admin |
| Contact support, with the form | `/help/contact` | One admin |
| About us, Seller guidelines | `/about`, `/sell/guidelines` | One admin |
| Terms of use, Privacy policy, Cookie policy, Seller terms | `/terms`, `/privacy`, `/cookie-policy`, `/sell/terms` | **A second admin**, with a two-step code |

Each page has a starting text for Australia. A place that still needs a decision is written as `{{…}}`, and a page with such a place cannot be published. Legal pages are in English in every language.

Two pages are not texts of an admin: `/cookies`, where a buyer chooses, and `/review-policy`, which is part of the code.

## The contact form

![The question What went wrong with five reasons to choose from](../../../../assets/buyer/order-help.webp)

1. From an order, **Get help with this order** asks for one of five reasons.
2. The form opens with the number of the order and the topic.
3. The message goes to the address in **Settings**, **Support contact**. The answer is an email.

The five reasons show only when the page **Help centre** is published, and the form when the contact page is. It asks for no card details. If a buyer writes some, do not copy them into a ticket.

## The pages for sellers

- `/sell` tells a new seller how it works. **While seller sign-up is off, it says "We're not taking new sellers right now".** When it is on, the seller can check a postcode, create an account or join the waiting list.
- `/sell/plans` compares the plans for sellers. It is not there until the page is published and a plan is on.

## Example

Before the opening, Tom goes through the footer and selects every link. **Returns** says that the page is still being built. He opens **CMS**, **Pages**, reads the starting text, changes one sentence and publishes it. A minute later the page is there, and the link was right all the time.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This page didn't load." | The text could not be read | Try again. If it stays, tell the technical team |
| **Publish** is refused | A `{{…}}` is left, or you wrote the draft of a legal page yourself | Fill the place, or ask a second admin |
