---
title: certification
description: Certificates of stores and makers, the bodies that give them, and the only decision about a certified badge.
reviewed: 2026-12-30
covers:
  - module:certification
sources:
  - apps/api/src/modules/certification/domain/claim-rule.ts
  - apps/api/src/modules/certification/contracts/certification.facade.ts
---

A badge such as "Certified halal" is a promise to the buyer. `certification` is the only module that may make it. It works for every kind of certificate, not only for halal: the kinds are data.

## Main ideas

- <i class="i-shield-check"></i> **Type.** Halal, kosher, organic and so on, with the questions a store answers and the words buyers read.
- <i class="i-briefcase"></i> **Issuer.** The body that gives a certificate. Only a body in our register counts.
- <i class="i-file"></i> **Seller certificate.** The store is certified. It is sent, checked and approved, and it ends on its date.
- <i class="i-package"></i> **Maker's certificate.** The maker of a product is certified. It can carry a badge only for goods that the store sells sealed.
- <i class="i-sliders"></i> **Claim policy.** Which kind of proof a category needs. Without a policy the strict answer counts: the store's own certificate.

## One question, one answer

Other modules ask `evaluateClaims`: may **this offer** show **this badge** now? The answer is yes or no with a reason. It looks at the type, the policy, the certificate, its issuer and its dates, each time.

No certificate, a wrong issuer or an error all mean **no badge**. There is no way to switch a badge on by hand.

## What talks to it

- The [seller panel](/api/reference/certification/seller/) to send a certificate, and the [admin panel](/api/reference/certification/admin/) to check one.
- `catalog` keeps the badge of each offer and asks again when a certificate changes.
- `search` hears that a certificate ended and updates the results.

## Work in the background

A job looks for certificates that end soon, warns the store at set times before, and ends them on their date in the time zone of the store.

## Example

A butcher has a halal certificate until 30 June. In May the store gets a warning. It sends the new one, and a reviewer checks the number with the issuer and approves it. The badge never disappears. If the store had done nothing, all its halal badges would go at midnight of 30 June, Brisbane time, and come back when a new certificate is approved.

## When you change it

- The security tester reviews every change on the way to a badge.
- Never store "is halal" anywhere else, also not for speed.
- Loosening a rule needs two admins. Making it stricter needs one.
- Nothing that an AI model wrote may be an input here.
- Test with two types and two Markets. A rule that only works for halal in Australia is a mistake.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A badge is missing | Ask for the reason in the answer of `evaluateClaims`. It names the first thing that failed |
| A badge ended a day too early or late | The time zone of the store |
| A file cannot be opened | The file store, or the encryption key of the store |
