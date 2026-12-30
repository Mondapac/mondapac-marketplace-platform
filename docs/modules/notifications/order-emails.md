# Notifications: order emails (Phase 6 package 1)

Two of the four simple emails of owner decision Q10 (2026-10-08). The other two (shipped, refund)
come with their own packages.

- **Trigger:** `ordering.order-paid.v1`, written to the ordering outbox in the same unit that
  confirms the order. Payload: ids only (`orderId`, `sellerOrderIds`, `sellerIds`); the Market is
  the envelope's. No email, name, address or amount is in the event or in any log line.
- **Customer, "Order confirmation"** (`notifications.order-confirmation-mail`): subject and label
  are exactly "Order confirmation", never "Tax invoice". Body: order reference, lines (product
  name, quantity), the line "This is not a tax invoice." under the button (the tax adviser's answer of
  26 December 2026; all three confirmation mails, locked, so nobody edits or removes it; until a
  language has a Reviewed translation of the line, that language's confirmation is sent in English),
  and a link `<notifications.customerOrderPage>/<order id>` from the Market
  config. The page needs sign-in; the URL holds the order id only. A Market without
  `customerOrderPage` sends no customer mail (the delivery is marked as skipped).
- **Seller, "New order"** (`notifications.seller-new-order-mail`): one mail per seller order to the
  seller's Owner: reference (the seller order id), that seller's own lines. No customer data and no
  link. The order does not store a recipient name or address yet, so none is sent.
- **Reading at send time:** the order from `ordering.orderNotice`, product names from
  `catalog.offerNames`, the address from `identity.contactEmailOf` (active, verified accounts only;
  otherwise nothing is sent). All three are `system` use cases of the facades.
- **Text only:** `MAIL_TRANSPORT` sends plain text (no HTML ever, HF13), so seller-entered product
  names cannot become markup; they are flattened to one line without control characters and cut at
  120 characters. If HTML mail is added later, escape every name in the template.
- **Failure:** the mail is sent after the payment committed, from the outbox delivery. A send
  failure throws inside the subscriber, so the dispatcher retries; it never reaches
  confirm-payment. Idempotency is the inbox row per (event, subscriber). Mail is at least once: a
  retry after one seller's send failed may repeat the mail to a seller that already got it.
- **Sender:** the Market's `identity.mail` sender. Language: English for now.
- **Data:** new tables `ordering.outbox` and `notifications.inbox` (migration
  `20261015190000_ordering_order_paid_outbox`).

## "Shipped" email (Phase 6 package 3)

- **Trigger:** `ordering.order-shipped.v1`, written to the ordering outbox in the same unit in
  which the seller records the shipment (`POST /ordering/seller/orders/:id/ship`, permission
  `ordering.seller-order.ship`, own seller orders only). One event per seller order. Payload: ids
  only (`orderId`, `sellerOrderId`, `sellerId`); no carrier, tracking number or address. A refused
  outbox write rolls the shipment back (the seller sees 409 and tries again).
- **Customer, "Shipped"** (`notifications.order-shipped-mail`): order reference, carrier, tracking
  number (line omitted when the seller gave none) and the same order link as the confirmation. No
  `customerOrderPage` in the Market config means no mail. Carrier and tracking number are
  validated on entry (carrier 1 to 60 characters; a `/` or a dot followed by two letters, which
  reads as a link, is refused; tracking 1 to 80 characters of letters, digits and `space . _ # -`,
  no `/`) and flattened to one line in the mail.
- **Reading at send time:** `ordering.shipmentNotice` (system rule, ids plus carrier and tracking
  number), then `identity.contactEmailOf`. No schema change: the outbox and inbox tables already
  exist.

## "Part of your order is unavailable" email (order detail decision 6)

- **Trigger:** `ordering.refund-succeeded.v1`, written when Stripe confirms a refund. Only a refund
  with reason `item-unavailable` (the seller marked units unavailable before the order was ready,
  `POST /ordering/seller/orders/:id/unavailable`) sends; every other reason is skipped as
  `refund.not-unavailable`. Off with the Market switch `tax.refundCredit.enabled`, since no such
  refund can succeed while it is off.
- **Customer** (`notifications.item-unavailable-refund-mail`): order reference, how many units were
  not supplied, the amount refunded (shipping included when it went back with the last units),
  that it goes back to the card used, and the order link. No product, seller or card data. No
  `customerOrderPage` in the Market config means no mail.
- **Reading at send time:** `ordering.refundNotice` (system rule; ids, reason, who asked, amount,
  unit count; only a succeeded refund of that order), then `identity.contactEmailOf`. The amount is
  formatted from exact minor units with the currency's exponent. No schema change.

## Templates (Phase 6 package 4)

- **The customer's mails moved** (email texts plan PR 0.1): their texts are typed parts in
  `platform/mail/texts/parts/`, see [mail-texts.md](mail-texts.md). So did the seller's two ("New order", "Payment dispute", PR 2.2), in
  `english-parts/`. The lines below are about the few messages left.
- **Templates:** the texts of these messages are data in `domain/message-templates.ts` (`{name}`
  slots, filled in one pass, so a value holding `{x}` is never expanded). The Market's
  `defaultLocale` picks the text: exact tag, then the language part, then English. A new language
  is a new entry per template; no flow changes. Today only English exists, and the three mails read
  exactly as before.
- **Text messages:** not built (owner decision 2026-10-16: provider "later", phone-number storage is its own identity package).

## Buyer mail in the buyer's language (language module phase 9, ADR-0057)

- Every buyer mail (order confirmation, accepted, ready, shipped, refund and cancel mails, cart
  reminders and the marketing footer) is written in the language the customer kept on the profile.
  Read **at send time**: `identity.customerLanguageOf` (system rule) gives the language, and
  `languages.translationCatalogue` gives its Reviewed texts when the language is Published
  (system actors read through `languages.read-mail-catalogue`, the same texts the site gets).
- English (the code's texts) is sent when: no language is chosen, it is the Market's default
  language, it is not Published, the read fails, or the text of that mail is missing. A mail never
  mixes two languages: a translated mail needs all its parts, or its body and subject.
  A failed read never loses a mail.
- Keys are `notifications.<template id>.subject` and one key per part ([mail-texts.md](mail-texts.md)), or
  `.subject|body` for a mail without parts (the manifest); slots are the same
  `{name}` slots, filled in one pass. Seller and admin mails stay English only (john, 11 Nov 2026).
- Not yet translatable: the refund reason words and amount style (see FE-20261206-language-mail-*).

## Which emails a buyer was sent (accounting PR 3.1, 2026-12-27)

`notifications.buyer_order_mails` keeps one row per order email that was handed to the mail provider: the event, the order, the
seller order, the kind and the time; no address and no text. It is written in the same inbox unit as the send, so a skipped mail
has no row. Only the evidence pack of a dispute reads it (`notifications.list-buyer-order-mails`, admins). Emails sent before
this release have no row, so a missing row never proves that nothing was sent.
