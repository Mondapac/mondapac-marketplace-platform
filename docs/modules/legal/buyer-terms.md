# legal: the Terms version a buyer accepted (lawyer's answer 24, 27 Dec 2026)

- Table `legal.buyer_terms_acceptances`: which customer accepted which published version of the Terms
  of use, by which act (`sign-up` or `order`), when, and for an order which one. Insert-only (trigger);
  one row per customer and version, so the act that is recorded first stands (of two orders paid
  out of turn that can be the later one; the version is right either way). Ids only: no name,
  email or address. The rows stay after an account deletion, as proof of the contract.
- `BUYER_TERMS_FACADE`, in-process, rule `system`: `recordBuyerTerms` (the version published at the
  instant of the act, not at the moment of writing) and `buyerTermsChange` (the published version when
  it replaced another one; null for the first).
- Called by `customers` (`presentation/subscribers/buyer-terms.subscriptions.ts`) after
  `identity.customer-registered`, `identity.sign-up-repeated` (the holder of an address that somebody else had
  signed up with, or a second try before the email was confirmed) and `ordering.order-paid`. The time of an order is the time it was
  placed. A guest without an account has no row. Without a published version nothing is written.
- Customers from before this release are not filled in: which version they saw is not known. They get a
  row at their next order.
- An admin sees the newest record under the consent of the customer (`terms` in
  `customers/admin/customers/:id/consent`, same key as the consent).

## The email about a new version

`notifications.send-terms-notices` (job `notifications.terms-notices`, every 15 minutes), only while the
law rule `buyer-terms-notice` (ADR-0076) says `email`; the starting value is `not-told`, and an
unreadable rule sends nothing.

- A version is announced from 24 hours until 30 days after it was published, to active customers with a
  confirmed email address who signed up before it. The first version is never announced, nor one
  whose text is the one read 24 hours before it (a slip that was put right).
- The day in the mail: `domain/terms-notice.ts`. The same day for everyone, later for a mail that leaves
  late, and always at least `noticeDays` full days after the mail.
- `notifications.terms_notices` holds one row per customer and version and is not purged: it proves that
  the buyer was told, and `applies_from` which day the mail named. A crash between the mail and its row, or a mail
  provider that answers too late, can send one mail twice.
- Every run reads all customers of the Market in pages, also when all were told; it stops 30 days after the version.
- The mail is about the account: no marketing consent, no weekly limit.
- Checkout shows a new version at once, also before the day in the mail.
