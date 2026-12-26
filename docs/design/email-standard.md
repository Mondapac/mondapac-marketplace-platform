# Mondapac email standard v1.0 (in this repository)

Owner of the look and structure: Mondapac Marketing (brand), 2026-12-05, requested by john.
Owner of the texts, templates and sending: the platform. **Every mail the platform sends, now or
later, follows this standard**: customer, seller and admin, transactional and marketing.

## How the platform applies it

- One layout for every mail: `apps/api/src/platform/mail/layout/`. The `MAIL_TRANSPORT` port every
  module gets is `LaidOutMailTransport`: it reads the composed plain text into the standard's
  parts (section 5 below), wraps the plain text in the MONDAPAC frame (section 7) and, when the
  Market's `mailLayout.html` is on, adds the HTML part (sections 2, 4 and 9) as
  multipart/alternative. A module never builds a frame or markup itself.
- A customer order mail, cart reminder or review request brings its own document, made from its typed
  parts (`docs/modules/notifications/mail-texts.md`), so its layout never depends on English words. The mapping rules of section 5
  are for the mails that have only a text.
- `MailMessage.mail` names the mail in the registry (`platform/mail/texts/mail-registry.ts`); a mail that is
  not registered does not compile.
- `MailMessage.family` (section 3) and `MailMessage.marketId` are required, so a new mail cannot be
  sent without choosing its family. Seller and admin mails are `account` (and English only, john
  11 Nov 2026).
- A mail text stays plain: heading line, paragraphs, "Label: value" lines, "Items:" list, the
  action as "View your … (you will be asked to sign in):" + URL or "Label: URL", the small print.
  A text that opens with a sentence gets its subject as the heading.
- Every value is HTML-escaped in the HTML part; only http(s) URLs on the Market's own origins
  (`mailLayout.linkOrigins`) become buttons or links (the tracking button also to the
  delivery companies in `mailLayout.trackingHosts`), any other URL stays plain text, and a raw URL
  is never shown there. The plain text keeps the platform's words unchanged.
- Tokens: `docs/design/tokens/email/email-tokens.json` (equal to
  `apps/api/src/platform/mail/layout/email-tokens.ts`, kept so by a spec). Logos:
  `apps/web/public/email/` (served by the storefront at `<mailLayout.assetBaseUrl>/…`).
- Market settings: `mailLayout` in `config/markets/<MARKET>.json` (`config/markets/README.md`):
  `html`, `assetBaseUrl`, `linkOrigins`, and the footer's `supportEmail`, `businessNumber` and
  `companyLine`, each left out while absent.
- Checks: `apps/api/test/email-standard.spec.ts` lays out every platform mail and checks the
  skeleton, the copy rules (brand "Mondapac", no unfilled slot) and the technical rules (escaping,
  no raw URL, size, light scheme, unsubscribe only on marketing); it also fails when a file outside
  `platform/mail` uses a provider adapter or builds HTML, or a locale file writes "MondaPac".
  `EMAIL_PREVIEW_DIR=<dir>` writes every laid-out mail there for review.

## Definition of done of a new or changed mail

1. Registered in `mail-registry.ts` and its id passed as `mail`; family chosen (section 3) and passed
   as `family`; seller and admin mails `account`. A new customer mail gets typed parts.
2. Text written to the mapping rules (section 5): one heading, at most one action, small print
   last; brand spelled "Mondapac"; subject without personal data, code, amount or reason.
3. Sent through `MAIL_TRANSPORT` only (never an adapter); no markup in the text.
4. The mail added to the list in `apps/api/test/email-standard.spec.ts`, which passes.
5. Marketing mail: consent checked at send time, the marketing footer and the one-click
   unsubscribe (`listUnsubscribe`).
6. Reviewed in the preview (light and phone width) by رضا (UI/UX); حسن (security) when it carries
   a link, token or header.
7. john approved the customer-facing text.

## Platform decisions on the standard's open points

- HTML part (section 9, HF13): sent where the Market's `mailLayout.html` is on (AU: on; john
  chose "HTML and plain text" on 5 Dec 2026; one config value turns it off).
- Footer company line: built from Settings › General › Business details (legal name, business
  number written by `mailLayout.businessNumber`, address) once a legal name is set there (footer
  management phase 4, port `MAIL_COMPANY_DETAILS` implemented by settings); until then, or when
  the store cannot be read, the configured `companyLine`. Support address: Market configuration.
- A mail without its own footer line gets "This is an automatic message from Mondapac. Replies are
  not read."; one whose text asks for a reply gets "This email was sent by Mondapac." instead.
- Seller and admin mails stay English only (john, 11 Nov 2026).

## Deferred (future-enhancements register)

- FE-20261205-email-provider-multipart-client-tests: the deployed provider's adapter sends the
  HTML part as multipart/alternative, and every family is tested in the clients of section 9
  before launch (today only the local Mailpit adapter exists).
- FE-20261205-email-plain-text-78-columns: wrap the plain text at 78 characters (section 7);
  today the platform's lines are sent as written.
- FE-20261205-email-seller-panel-button: about 22 seller mails say "Open your seller panel"
  without a link; give each a primary button to its panel page from the Market configuration.
- FE-20261205-email-self-hosted-font: the HTML part loads Manrope from Google Fonts, which tells
  Google when a mail is opened; serve the font from Mondapac's own domain or use system fonts.

---

The standard as received (v1.0, unchanged below; "the platform's templates today" refers to commit
`9f90262`):

Date: 2026-12-05. Owner: Mondapac Marketing (brand). Requested by john.
Audience: the Marketplace Platform project. **Every customer email the platform builds, now or
later, follows this standard.** The platform owns the templates, texts and sending; this document
owns the look and the structure. Nothing here is pushed to the platform repo.

Replaces the visual parts of "customer email design v0.2" (2026-10-25). Changes since v0.2:

- **No hero banner** (john, 2026-12-05). Emails go from the header straight to the title.
- Colours follow **palette B Bazaar Warm** (approved 2026-11-01), the same as the storefront:
  warm neutrals, orange primary button with navy label, navy footer.
- Brand name written **"Mondapac"** in all customer text (john, 2026-10-25). No tagline.
- Covers all 24 customer emails the platform has today (commit `9f90262`), and any new one.

Files in this folder: `tokens.json`, `html/00-components.html` (all parts), `html/01-08` (samples),
`previews/` (desktop 660 px and phone 375 px PNGs; `00-overview-samples.png`),
`plain-text/` (plain-text format), `assets/` (logo PNGs), `source/` (generator).

---

## 1. Principles

1. **One email, one message.** One heading, one main fact, at most one button.
2. **Text first.** The platform's words are the content; design only arranges them. Never add
   claims, prices, product photos or promotions that the platform text does not contain.
3. **Same skeleton every time.** A buyer recognises Mondapac by the frame, not by decoration.
4. **The family shows the kind of news** (pill colour), so a buyer can tell a refund from a
   security alert before reading.
5. **Works without images and without HTML.** Every email has a plain-text part that reads well
   on its own; images only for the logo.
6. **Accessible:** AA contrast, 16 px body, real text (never text in images), meaningful alt.

## 2. The skeleton (fixed order)

| #   | Part        | Rule                                                                                                                       |
| --- | ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| S1  | Top bar     | 6 px orange (#FE7002), full width                                                                                          |
| S2  | Header      | Horizontal full-colour logo, 160 px wide, left, 22 px padding; 1 px border below. No links, no menu                        |
| S3  | Family pill | One of the six families (section 3)                                                                                        |
| S4  | H1          | The platform's heading, verbatim                                                                                           |
| S5  | Lead        | The platform's first paragraph                                                                                             |
| S6  | Modules     | 0 to 3 content modules (C4 to C9), in the order the text gives them                                                        |
| S7  | Action      | At most one button (C10) with its note                                                                                     |
| S8  | Small print | Account line, "ignore this", in that order (C11)                                                                           |
| S9  | Footer      | Navy band (C12): reverse logo, platform footer line, support, company line; marketing variant adds consent and unsubscribe |

No hero banner, no illustration, no social icons, no tagline.

## 3. Families (every customer email belongs to exactly one)

| Family        | Pill label / colours                     | Platform templates today                                                                                                                                                                                 |
| ------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Account**   | YOUR ACCOUNT · #E9EDF4 / navy            | confirm-email, existing-account, confirm-email-change                                                                                                                                                    |
| **Security**  | SECURITY · #FFF7D6 / #6E5300             | sign-in-code, credit-confirmation-code, reset-password, password-changed, email-change-requested, email-changed                                                                                          |
| **Order**     | YOUR ORDER · #FFEFE2 / #B04A00           | order-confirmation, -accepted, -awaiting, order-accepted, order-ready, order-ready-pickup, order-shipped                                                                                                 |
| **Refund**    | REFUND · #E8F4EA / #226030               | item-unavailable-refund, order-refunded, part-rejected, part-expired, part-not-ready, part-not-collected, part-cancelled-by-customer                                                                     |
| **Cancelled** | CANCELLED · #FCEBE9 / #9E2B20            | order-cancelled (whole order)                                                                                                                                                                            |
| **Marketing** | YOUR CART (or topic) · #FFEFE2 / #B04A00 | cart-reminder-first, cart-reminder-second, review-request-first, review-request-second, welcome, welcome-offer, coupon-ending, coupons-ending, win-back (topic `offers`); any future newsletter or offer |

A marketing mail may name its topic for the pill (`MailMessage.marketingTopic`, a closed list in `MARKETING_TOPIC_LABEL`: `cart` = Your cart, the default; `order` = Your order, used by the review request mails).

A new template picks its family by what the buyer learns: money back → Refund; anything that
signs in, changes credentials or contact → Security; progress of an order → Order; promotion →
Marketing. Seller and admin mails use the same skeleton with the Account pill, no Marketing.

## 4. Components

| ID  | Component    | Used for                                                                | Spec                                                                                                                     |
| --- | ------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| C1  | Top bar      | all                                                                     | S1                                                                                                                       |
| C2  | Header       | all                                                                     | S2                                                                                                                       |
| C3  | Title block  | all                                                                     | Pill 700 12/18 caps; H1 800 28/36 navy (phone 24/32); lead 16/26 #2A2420                                                 |
| C4  | Key facts    | "Label: value" lines (reference, carrier, tracking, items not supplied) | Bordered card, label 14 muted left, value 14 bold right                                                                  |
| C5  | Items list   | "Items:" + lines                                                        | Subtle card, "ITEMS" caption, name left, "× qty" right, one line per item                                                |
| C6  | Amount block | "Refunded:" / "Refunded in full:"                                       | Green tint card, label 13 bold green, amount 800 30/38, the refund-to-card sentence under it                             |
| C7  | Code block   | sign-in code                                                            | Navy tint card, monospace 36/44, letter-spacing 10 px, centred, exactly as sent                                          |
| C8  | Count tile   | "Items in your cart: N"                                                 | Orange tint, number 800 34/40 navy, the next line beside it                                                              |
| C9  | Notice       | conditions, warnings, "never share", "other sellers go on as before"    | Tinted card with 4 px bar: info (navy), security (amber), success (green), error (red)                                   |
| C10 | Button       | "View your order", "Confirm email", "Choose a new password"…            | 48 px, 13×28, radius 10, 800 16/22. Primary: orange #FE7002, **navy** label (never white). Secondary: white, navy border |
| C11 | Small print  | account line, ignore line, "requested on {time}" details                | 13/20 muted                                                                                                              |
| C12 | Footer       | all                                                                     | Navy #00255C band, reverse logo 120 px, white 12/19 text, company line #B8C4D6                                           |

## 5. Mapping rules: platform text → components

Apply these to the composed plain text, in this order. A template that does not fit them is a
design question for Mondapac Marketing, not a reason to invent a new layout.

1. First line (heading) → H1. Subject stays the platform's subject.
2. First paragraph → lead. Further plain paragraphs → lead paragraphs (max 3).
3. Lines "Label: value" → C4 rows. "Refunded…: {amount}" → C6 instead.
4. "Items:" + list → C5.
5. "Items in your cart: {n}" → C8.
6. A line that is only the code → C7.
7. "View your … (you will be asked to sign in):" + URL → C10 labelled "View your …", note
   "You will be asked to sign in." under it. "Label: URL" (account mails) → C10 with that label.
   The raw URL is never shown in HTML.
8. Sentences with "never share", "do not share", "If this wasn't you", "contact … support
   straight away" → C9 security.
9. Conditions and side facts ("If a seller cannot…", "If your order has other sellers…",
   "From now on this part can no longer be cancelled…") → C9 info.
10. Account line and "ignore this" → C11. Platform footer line → C12.
11. Optional lines the platform leaves out (e.g. no tracking number) → leave the row out.

## 6. Tokens

Full list in `tokens.json`. Core:

| Token                | Value                                                                         | Use                                                             |
| -------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| navy                 | #00255C                                                                       | H1, button labels, footer band                                  |
| orange               | #FE7002                                                                       | Top bar, primary button fill. Never text, never white on orange |
| orangeText           | #B04A00                                                                       | Pill text (Order, Marketing), links in body                     |
| page / surface       | #FBF7F2 / #FFFFFF                                                             | Outer background / email card                                   |
| border               | #ECE4DA                                                                       | Card borders, dividers                                          |
| text / text2 / muted | #2A2420 / #4A403A / #6B5F57                                                   | Body / secondary / labels and small print                       |
| tints                | navy #E9EDF4, orange #FFEFE2, success #E8F4EA, warning #FFF7D6, error #FCEBE9 | Pills, cards, notices                                           |

Type: Manrope via Google Fonts link, fallback Segoe UI, Helvetica, Arial (Gmail and Outlook show
the fallback; that is fine). Monospace only for codes. Layout: 600 px container, 16 px radius,
1 px border, 32 px side padding (20 px on phones), 8 px spacing grid, cards radius 12.

## 7. Plain-text format (always sent; today the only part sent)

```
MONDAPAC
--------------------------------------------

{platform text, unchanged}

--------------------------------------------
{platform footer line}
Need help? {contactEmail}            (marketing: the platform's marketing footer)
[Business name] · ABN [..] · [Postal address]
```

Example: `plain-text/06-part-rejected.txt`. Max line length 78 where the platform controls it.

## 8. Copy rules

- Spell the brand **Mondapac** (platform locale files and API code still say "MondaPac" in many places:
  change them).
- Subjects: short, no personal data, no codes, no amounts, no reasons (platform rule kept).
- Headings: plain statements, sentence case. "Good news:" and "Sorry:" openers as the platform
  writes them. No exclamation marks, no superlatives, no emoji.
- Amounts as the platform formats them (A$24.00), GST wording only when the platform has it.
- English today; other languages reuse the same layout (RTL languages mirror it: `dir="rtl"`).

## 9. Technical rules (HTML part, when the platform adds one)

- `MAIL_TRANSPORT` sends plain text only today (HF13). Adding HTML is the platform's decision:
  send multipart/alternative, keep the plain text, **HTML-escape every slot** (product names,
  carrier, tracking, reason), never put seller text into attributes or URLs.
- Table layout, inline CSS, 600 px; one phone media query; `lang` and `dir` on `<html>`.
- Images: hosted PNG @2x with width, height and alt; no SVG, no data URIs, no background images.
- Light colour scheme declared; no dark-mode swaps (the navy footer and logo survive inversion).
- HTML under 100 KB (Gmail clips larger). Preheader = lead sentence.
- Test before launch in Gmail (web, iOS, Android), Apple Mail and Outlook (Windows, web).

## 10. Compliance (careful review done, project rule 3)

- Account, security and order mails are transactional: no promotion, product suggestions or
  offers in them, otherwise they become commercial messages under the Spam Act 2003.
- Marketing mails: consent checked at send time, sender identified (business name, ABN, postal
  address, contact), working one-click unsubscribe (List-Unsubscribe headers), as the platform
  already does.
- Prices and refunds: show the amounts the platform computes; no "was/now" or discount language
  without john's approval.
- No halal, health, allergy or religious wording unless it is the platform's certified data.
- Nothing is sent to customers from the Marketing project; any new customer-facing email text
  needs john's approval before going live.

## 11. Checklist for a new email

- [ ] Family chosen (section 3) and pill set.
- [ ] Skeleton S1 to S9 in order; no banner.
- [ ] Every line mapped by section 5; at most one button.
- [ ] Brand spelled "Mondapac"; subject has no personal data.
- [ ] Plain-text part in the section 7 format.
- [ ] Slots escaped; tested in the clients of section 9.
- [ ] Marketing mail: consent, unsubscribe, sender identification.
- [ ] john approved the customer-facing text.

Open items for john: business name, ABN and postal address for the footer; support address
domain.
