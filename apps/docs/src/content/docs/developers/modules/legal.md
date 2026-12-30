---
title: legal
description: "Who agreed to what, and when: marketing, terms of buyers and terms of sellers."
reviewed: 2026-12-30
covers:
  - module:legal
sources:
  - apps/api/src/modules/legal/contracts/legal.facade.ts
  - apps/api/src/modules/legal/domain/marketing-consent.ts
  - apps/api/src/modules/legal/domain/seller-documents.ts
---

`legal` keeps **proof**. It can say that this person agreed to this version of this text at this moment. The texts themselves are pages of `storefront`.

## What it keeps

- <i class="i-mail"></i> **Marketing consent.** For email and for push, each on its own. No answer means no. Every change stays in the history.
- <i class="i-user"></i> **Terms of use.** The version a buyer accepted by signing up or ordering.
- <i class="i-store"></i> **Seller terms.** The version a store accepted, by whom, and when.

The histories only grow. The program has no right to change or delete a row, except where the law allows it for an application that never became a store.

## What talks to it

- The buyer changes the choice in [the account](/api/reference/legal/site/).
- `marketing` and `notifications` ask before every marketing message.
- `sellers` asks whether the newest seller terms are accepted.
- The admin panel shows the consent on the customer page.

## Example

A buyer ticks "Send me offers" on 3 March and takes it back on 10 May. The first list says no, and the second list has two rows. On 12 May somebody asks why the buyer got a mail on 1 April. The answer is there: on that day it was yes.

## When you change it

- Never set a consent from anything but a clear action of the person. No box is ticked before they come.
- A new channel is a new row, not a wider meaning of an old one.
- A new version of a text needs a new version number. Do not edit a text that somebody accepted.
- Legal pages are in English on every language of the site.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A store is asked again for the terms | A new version was published. That is right |
| A buyer still gets mails after saying no | Is it a marketing mail? A mail about an order needs no consent |
