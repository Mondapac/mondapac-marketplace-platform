# Notifications: support contact (speed mode)

One setting so far: the Market's support email address.

- **Default:** `notifications.supportEmail` in `config/markets/<CODE>.json` (AU: set by the owner on
  2026-10-14). A Market without it shows no address until an admin sets one.
- **Change:** a platform admin on the admin panel's Settings page, `PUT
  notifications/admin/support-contact` with `{ email, expectedVersion }`. Needs the protected key
  `notifications.support-contact.manage` (Platform Administrator only); reading needs
  `notifications.support-contact.view` (Viewer role from seed version 9). A stale `expectedVersion`
  answers `notifications.conflict` (409), so a screen never overwrites a change it did not see.
- **Address rule:** lower-case printable ASCII (`[a-z0-9._+-]` before the "@", a dotted domain, a
  letters-only last label of two or more), at most 254 characters. No look-alike letters, and none
  of `? = & % #`, so a `mailto:` link built from it cannot carry extra parameters. An IDN domain is
  entered in punycode. The API and the database CHECK state the same rule.
- **Data:** `notifications.support_contacts`, insert-only: one row per version (address, address
  before, who, when). The current address is the highest version. It is part of the audit evidence:
  never grant UPDATE or DELETE. The audit action `notifications.support-contact.changed` records
  the version numbers only (the audit vocabulary has no text field).
- **UI:** admin Settings page, one card built from the shared `Card`, `TextField`, `Banner` and
  `Button`; screenshots at 375, 768 and 1280 px in both themes are in the project files
  (`frontend/support-email/`). Components exist already in the design system; nothing new to back-port.
- **Sign-in pages:** both panels read the address from the public route `GET /notifications/support-contact`
  (use case `notifications.view-public-support-contact`, rule `anonymous`, default rate-limit class, `no-store`,
  answer `{ email }` only, no version). If the API is unreachable or holds no address, the pages fall back to
  `PANEL_SUPPORT_EMAIL`, so that variable stays required.
- **Buyer site:** the storefront reads the same public route once per page view. The footer, the
  assistant's hand-over, the contact form's failure text, Settings (copy of my data, close my
  account), the email-change page and the checkout's "Need help?" all show that address; the
  built-in one (`footer.email` in the messages) stays as the fallback (24 Dec 2026).
- **Not yet:** a notice
  to the other Platform Administrators on each change; a recent-second-factor rule for the manage
  key (matches the other protected keys today).

## Contact form (footer pages phase 2, 8 Dec 2026)

- The storefront page `/help/contact` has a "Send us a message" form (name, email, order number
  optional, topic, message). It is a plain form posting to a server action, so it works without
  JavaScript. Like the page's text, it shows once an admin publishes the page (until then the route
  is "coming soon").
- The storefront server sends it to `POST notifications/support-messages` (use case
  `notifications.send-support-message`, rule anonymous; population `customer`, so the storefront
  origin only; rate class `anonymous-identity`). The API checks every field again and mails the
  message to the support address in force (the one set here, else the Market default) as an
  `account` mail; nothing is stored and nothing typed is logged. No address: 503
  `notifications.support-unavailable`; a mail failure: 503 `notifications.mail-unavailable`.
- `/help?order=REF` (the order page's "Get help with this order") shows the "Help with order" box:
  five reasons, each opening the form with the order number, its topic and the reason's words.
- Later (docs/future-enhancements): a photo on the form, a support queue in the admin panel, and
  filling name and email for a signed-in buyer; extra abuse guards (honeypot, inbox cap, direction
  characters, Reply-To).
