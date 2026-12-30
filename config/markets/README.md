# config/markets

Market configuration as code (ADR-0003 decision 5): one `<CODE>.json` file per Market,
validated when the API starts. A Region Stack serves only the Markets listed in its
`HOSTED_MARKETS` variable, and refuses to start if one of them has no file here.

Fields today: `code`, `status` (`planned` | `soft_launch` | `active` | `suspended`),
`defaultLocale`, `supportedLocales`, `defaultCurrency`, `settlementCurrency` and `timezone`.
`defaultLocale` and `supportedLocales` are bare language codes (`en`, `fa`, `ar`; ADR-0057): the
key of every text. The tag `Intl` formats with is built from the language and `code` (`en-AU`).
`timezone` is only a fallback (ADR-0005): sellers, locations and addresses carry their own zone.

Adding a Market also needs its text in `config/locales/` (see that folder's README). In
particular, the Market's `defaultLocale` needs an `assistant.json` with at least one buyer
assistant quick prompt (`assistant.quick-prompt.1`): the API refuses to start without it, even
while the assistant is off.

- `pricesIncludeTax` (required boolean; true for AU): the Market's price display convention
  (ADR-0007 decision 4). When true, prices are entered and shown tax-inclusive and tax is
  extracted from them; when false (the synthetic Market), tax is added on top. Read by pricing,
  cart, tax, the storefront and invoices; no module defaults it.
- `maxLineQuantity` (required whole number, 1 to 999; 99 for AU, 50 for the synthetic Market):
  the most units of one Offer in a cart line and the ceiling of an Offer's per-customer cap
  (inventory design 3.3, cart design 4).

- `payments` (optional section; Phase 5 packages 3 and 6c): `connectedAccountCountry` (ISO 3166
  country of the seller's connected account), `bankChangeCoolingOffHours` (the waiting period after
  a bank change; the code clamps it to 24 h to 14 d), `payoutSchedule` (`daily`), and, for the
  transfers payments sends to sellers, all required with no core default:
  `maxTransferAmount` (`{ "amountMinor", "currency" }`; AU 500000 AUD, the most one transfer may be;
  a seller owed more is paid in several transfers after one admin approval, and a larger transfer is
  refused unless an admin permitted that one), `dailyTransferAlertThreshold` (the same shape; AU 2000000 AUD, the day's
  executed total above which payments raises an alert) and `transferSendLeaseSeconds` (30 to 900; AU
  120, how long a send is in flight before a lookup may decide it was not made). Both amounts must be
  in the Market's `defaultCurrency`: loading fails for another currency.

- `requestLimits`: the generic per-origin rate limiter (`apps/api/src/platform/rate-limit/`;
  identity design 6.8). `anonymousIdentityPerMinute` (sign-up, sign-in and reset requests;
  20 for AU) and `publicMediaPerMinute` (the anonymous buyer photo route; 1500 for AU),
  `publicSearchPerMinute` (the storefront product and store search, `GET search/products` and
  `GET search/stores`; 120 for AU), `publicCataloguePerMinute` (the buyer-site translation
  catalogue, `GET languages/catalogue/...`; 120 for AU), `publicShowcasesPerMinute` (the
  storefront showcases read, `GET search/showcases`; 240 for AU) and `defaultPerMinute`
  (every other market-scoped route; 300 for AU). The counter
  of an origin is shared by every Market of the Region Stack; the request's Market chooses
  only the limit.
- `identity`: the identity policy section (identity design 8.5 and 15). `password.minLength`
  (at least 15), the optional `password.customerMinLength` (at least 10 and at most
  `minLength`; a lower minimum for customers only, 10 for AU) and `password.maxLength` (64 to 128), counted in code points after Unicode
  NFKC (identity design 6.5); `existingAccountNoticeHours` (1 to 168; 24 for AU), the least
  time between two "you already have an account" notices to one account (identity design 6.7).
  Slice 2 adds `sessions.customer` (`idleTimeoutMinutes` and `absoluteLifetimeMinutes`, idle at
  most absolute; identity design 6.1), `signInThrottles` (`accountOrigin`, `account`, `origin`)
  and `mailThrottles` (`account`, `origin`), each a `limit`, a `windowMinutes` and a
  `blockMinutes` (0: no block, the window alone refuses; identity design 6.8), and
  `signInRecordRetentionDays` (how long sign-in records are kept, 30 to 730; data design 3.6; **a starting value only**,
  ADR-0076, like `erasedEmailMarkDays` and `unverifiedAccountRetentionDays` below: once an admin changed the rule on
  Settings > Rules, the line is not read). Marketing 3.2
  adds `erasedEmailMarkDays` (how long the one-way mark of an erased customer's address is kept, so
  that the same person gets no second welcome or friend reward). Slice 3
  adds `links.lifetimeMinutes` (per link purpose; `verify-email` 1 to 1440, 1440 for AU;
  identity design 3.7), `links.targets` (per population, the storefront page of each mail: `verify-email`, where
  the token is appended as the URL fragment, and `sign-in`; an https URL, plain http only for a
  loopback host such as `localhost`, with no fragment and no credentials; the AU hosts are `.test` placeholders until D2),
  `unverifiedAccountRetentionDays` (1 to 30; 7 for AU: an account never verified is deleted
  after this; identity design 3.1, 12.2) and `mail` (`fromAddress` and `fromName`, the sender of
  identity's mail; identity design 9). The mail text itself is in `config/locales/`, in the
  Market's `defaultLocale`. Slice 5 adds `sessions.seller` (the seller side's default session,
  12 hours idle and 24 absolute for AU; identity design 6.1), `keepSignedInSessions.seller`
  ("keep me signed in", opt-in at seller sign-in: 14 days idle and 30 absolute for AU; a
  population absent here is never offered it) and `links.targets.seller` (the seller
  panel's pages, as for the customer). A Market without `sessions.seller` or
  `links.targets.seller` offers no seller sign-up: it answers `access.unavailable`. The optional `sellerSignUp`
  (`{ "open": true | false }`; closed for AU) is whether seller sign-up starts open (seller sign-up
  journey PR 0.4), in force until an admin first changes the switch in Settings, Seller sign-up; from then
  on the stored switch wins. Only `open: true` opens it, so a Market without it starts closed and `POST
  identity/seller/sign-up` answers `seller-sign-up.closed` (403). It stops new accounts only:
  sign-in, email confirmation and an admin's "Add seller" invitation work either way.
  `scripts/dev-panels-market.mjs` opens it in the local copy. Slice 4
  adds `links.lifetimeMinutes.reset-password` (required, and exactly 60 in every Market: SEL-05
  and ACC-04 fix it) and the `reset-password` page in `links.targets.customer` and
  `links.targets.seller` (the page of the reset mail; the token goes into its fragment). The
  reviewer notice (identity design 8.7, request R-3) adds `links.targets.admin` with one page,
  `seller-review-queue`: the admin panel's "Awaiting review" queue, the only link of the
  reviewer notice (a fixed page URL, never a seller id or a query built from data). Each
  population has its own pages, so this page exists only for `admin`. It is required whenever
  `links.targets.seller` is present (boot fails without it), and its origin and host name must
  differ from those of every `seller` and `customer` page (the admin panel is a host of its own;
  another port on the same host is refused too). Slice 7b adds admin sign-in with its second
  factor, all optional and configured whole or not at all (a Market without `sessions.admin`
  offers no admin sign-in, and `sessions.admin` refuses to load without the others):
  `sessions.admin` (at most 30 minutes idle and 12 hours absolute; 30 and 720 for AU; there is
  no `keepSignedInSessions.admin`: an admin session is never persistent),
  `links.lifetimeMinutes.enrol-second-factor` (1 to 60; 60 for AU), the four admin pages
  `sign-in`, `accept-invitation`, `enrol-second-factor` and `reset-password` in
  `links.targets.admin` (all four or none, each on the same origin, scheme, host and port, as
  `seller-review-queue`, so an admin token is only mailed to the admin panel),
  `invitations.lifetimeMinutes` per kind (`admin` at most 72 hours, `seller-owner` and `staff`
  at most 7 days; 4320, 10080 and 10080 for AU; also the age at which a never-dispatched
  invitation is purged), `challenges` (`maxAttempts` 1 to 5, `lifetimeSeconds` 30 to 300; 5 and
  300 for AU), the optional `emailCode` of the customer email sign-in code (buyer sign-in
  phase 1; it requires `challenges`, whose attempts and lifetime the code uses): `resendSeconds` 30
  to 300, `signUpWindowMinutes` 5 to 60, `failedThrottle` (`limit` 1 to 10, `windowMinutes` and
  `blockMinutes` 1440 to 10080), `hourlyCap` (codes per hour in the Market; the admins are told at
  half, at 80% and when it is reached) and `popupSharePercent` (1 to 80: the part of `hourlyCap`
  that the sign-up popup may use); 45, 30, 10/1440/1440, 500 and 40 for AU; a Market without it answers
  `email-code.unavailable`, the optional `sellerSignUpCode` of seller sign-up with an emailed code
  (ADR-0071 decision 6; it requires `challenges` too, and is separate from the buyers' `emailCode`):
  `resendSeconds` 30 to 300, `passwordWindowMinutes` 5 to 60 (how long a right code stays good for
  setting the password), `failedThrottle` as above and `hourlyCap` (seller sign-up codes per hour in the
  Market); 45, 30, 10/1440/1440 and 100 for AU; without it those routes answer `access.unavailable`,
  and `secondFactorThrottles.account` (`limit` 1 to 10, `windowMinutes` and
  `blockMinutes` 1440 to 10080, never 0: the block is the lock; 10, 1440 and 1440 for AU;
  identity design 6.8, HF2). The optional `signOutOthersThrottle` (`limit` 1 to 20,
  `windowMinutes` 10 to 1440, `blockMinutes` 0 to 1440; 5, 60 and 0 for AU) limits how often an
  account signs out its other sessions; without it that action fails closed. It also checks that `keepSignedInSessions.seller.absoluteLifetimeMinutes` is greater than
  `sessions.seller.absoluteLifetimeMinutes` (1-B). Slice 9 adds two optional keys: the
  `accept-invitation` page in `links.targets.seller` (the page of the Seller Owner invitation
  mail; a Market without it issues no seller invitation and answers `access.unavailable`) and
  `sellerReapplyLimit` (1 to 10; 3 for AU, identity design 3.3: a rejected seller may re-apply
  while fewer than this many re-applications were made since its last approval; a Market
  without it answers `access.unavailable` to re-apply and reports `reapplyLimitReached` as
  null). Slice 10 adds the optional `customRoleLimits` (`{ "seller": 1 to 200, "platform": 1 to 500 }`, both
  required when present; 20 and 50 for AU: the custom roles a seller, and the Market's platform
  scope, may hold; a Market without it answers `access.unavailable` to creating a role). Slice 12 adds two optional keys for the Seller Owner's confirmation of a second-factor reset an admin started: `links.lifetimeMinutes.confirm-second-factor-reset` (1 to 1440; 1440 for AU, identity design 3.7, HF15) and the `confirm-second-factor-reset` page in `links.targets.seller`; a Market without either answers `access.unavailable` to starting such a reset. Slice 11 adds the optional `sellerMemberLimit` (integer 2 to 500; 25 for AU: the active members and pending Staff invitations of one seller together; a Market without it answers `access.unavailable` to inviting Staff). Social sign-in adds the optional `socialSignIn.google.redirectUri` (an https page URL, http only for loopback: the identity callback `.../identity/customer/social/google/callback` as the browser reaches it, registered with Google exactly); Google sign-in is on for a Market only with it and a client: the one saved in the admin panel (Settings > Connections) or else the server's `GOOGLE_SIGN_IN_CLIENT_ID` and `GOOGLE_SIGN_IN_CLIENT_SECRET` (AU: `https://www.mondapac.com.au/api/identity/customer/social/google/callback`, john 4 Dec 2026; still off until one of the two holds the Google values; mondapac.com.au must redirect permanently to www, and the www host must be listed in the storefront's `STOREFRONT_HOSTS`). `socialSignIn.facebook.redirectUri` is the same for Facebook (`.../social/facebook/callback`, a "Valid OAuth Redirect URI" of the Facebook app exactly), with the app saved in Connections or the server's `FACEBOOK_SIGN_IN_APP_ID` and `FACEBOOK_SIGN_IN_APP_SECRET`; its admin switch (Settings > Buyer sign-in) is off by default. `socialSignIn.google.oneTap` (optional, true or false; missing is false, and false for AU) switches Google One Tap for guests on, on top of everything Google sign-in needs. Later identity slices add their values here.
- `allowedOrigins`: one list per route population, `{ "admin": [...], "seller": [...],
"customer": [...] }`, all three keys required (identity design 6.4, HF14; ADR-0034 decision
  3). Each list holds at most 20 exact browser origins (`scheme://host[:port]`, no path, none
  twice) that may send a request with an unsafe method to that population's routes; an admin
  route checks only `admin`, a seller route only `seller`, a customer route only `customer`. A
  request whose `Origin` is not on its route's list, or whose `Sec-Fetch-Site` is not
  `same-origin`, is refused with `request.csrf`; an empty list refuses every request that
  carries `Origin` (fail closed). Admin and seller routes also refuse a request without both
  headers (a rule in code, not here); customer routes pass a client that sends neither. Origins
  are https, plain http only for a loopback host (`localhost`, `*.localhost`, `127.0.0.1`,
  `[::1]`, the same rule as the link pages). Start-up refuses: two populations' lists sharing a
  host name (another port or scheme on the same host counts); a list sharing a host name with
  another population's `identity.links.targets`; a non-empty list that lacks the origin of one
  of its own population's link pages. AU has three empty lists until the panel and storefront
  hosts are decided (D2, Kazem fills the admin and seller lists).

- `tax` (optional section, owned by `tax`): the built-in tax rates, in force until the first rate
  version of an admin starts. `categoryRatesBps` gives the rate of every tax category of
  `catalog.taxCategories` in basis points (0 to 5000; AU `taxable` 1000 and `gst_free` 0): the API
  refuses to start when a category has no rate, or a rate names a category the catalog lacks. While a
  strategy taken over from before the rate versions is in force, add no category: a full version must have
  started first.
  `defaultRateBps` (AU 1000) is the rate of a line in no category, such as a delivery. Without the
  section tax is unavailable and checkout fails closed. The AU values wait for the tax adviser.
  `adviserLetterRetentionDays` (optional): how long a letter of the tax adviser is kept after its last
  answer ended, 365 to 7305 days (AU 1827, five years). Left out, letters are kept for good.

Payment, carrier, certification-issuer and legal-entity settings are added by the modules
that own them, after their readiness gates (ADR-0013).

## Where a module's Market values go (Ali ruling 2026-10-17, ADR-0003 decision 5)

A module's Market values go in its own section of this file: one section per module, owned and
validated by that module. A separate folder `config/<module>-<topic>/<MARKET>.json` is allowed
only for table-shaped data (lists of records with codes and labels, such as
`config/service-areas/` or `config/certification-review/`), never for scalar settings, and only
if all of these hold:

- only the owning module's infrastructure reads it, and the folder has a README;
- start-up fails if the folder is missing, a file is invalid, a file's `market` differs from
  its name, or a Market in `HOSTED_MARKETS` has no file (no warn-and-continue, no null policy);
- it holds no secrets and no ADR-0026 editable setting (those are seeded from a section here);
- it is versioned and reviewed like this file.
  Seed data folders (`config/catalog-seed/`, `config/certification-seed/`,
  `config/certification-issuer-seed/`) are seed input, not Market configuration, and are outside
  this rule.

## `sellers` section (optional)

Owned by the `sellers` module (`docs/design/domain/sellers.md` 4.1). A Market without it is valid
but cannot take seller addresses. It starts with what slices 1 and 2 need; later slices add the rest of
4.1 here.

- `minimumOrderMax` (required; sellers design 18): the largest minimum order a seller may set, a whole
  number of minor units of the Market's `defaultCurrency` (AU 100000 = AUD 1,000.00). The use case
  checks it; a seller's minimum is also > 0. This is the starting value: an admin changes it in the panel
  (Settings, Delivery rules), and from the first change on the file is not read for it.
- `taxEvidenceRetentionDays` (optional; ADR-0073 decision 10.4): how long the evidence files of a
  seller's tax registration are kept after the period they prove has ended, 1827 to 7305 days (AU 1827,
  five years). Left out, they are kept for good. **A starting value only** (ADR-0076), like `tax.invoice.limitsMinor`
  and `tax.yearStartMonth`: once an admin changed the rule on Settings > Rules, this line is not read.
- `tax.platformDiscountEffect` (ADR-0073, addendum of 2026-12-26): `does-not-reduce` or `reduces`, whether a discount that
  Mondapac pays lowers the seller's taxable amount. Also a starting value only, of the rule `platform-discount-tax`.
  Left out, and with no rule set by an admin, checkout refuses an order with such a discount.
- `tax.ownCostsTax` (optional; ADR-0076, tax section PR 3.6): whether Mondapac claims back the tax inside its courier
  invoices (`courierInvoices`) and Stripe's fees (`cardFees`): `claimed` or `not-claimed`. A starting value only, of the
  rule `own-tax-costs`: change the choice only through the rule, because another value here also changes the figures
  of past days. Left out, Analytics > Tax shows the tax on those costs as unknown.
- `tax.sellerRegistrationWarning` (optional; ADR-0073 decision 6, tax section PR 4.2): when a seller who is not registered
  for tax is told that its sales come near the limit to register: `thresholdMinor` (sales in 12 months without tax, minor
  units), `warnFromPercent` (50 to 100), `refunds` (`not-subtracted` or `subtracted`) and `projectionDays` (30 to 365, the
  last days the next 12 months are worked out from). Left out, nobody is told. **A starting value only**, as above.
- `applicationRetention` (optional; ADR-0071): how many whole months without any work the application of a seller
  that was never approved is kept: `unfinishedMonths` and `rejectedMonths`, each 1 to 84 (AU 6 and 12). A starting
  value only, as above. `purge` says whether `sellers.purge-abandoned-files` deletes them after that, for good.
  **It is `true` in AU and ZZ.** It also opens drafting before approval: without the clean-up nothing would ever
  delete what a seller that is never approved saved. What must be true before another Market sets it:
  docs/modules/sellers/notes.md, "The purge of abandoned applications".
- `areaWaitingList` (optional; seller sign-up journey PR 1.4): the storefront pages the mails of the sellers' waiting
  list open, `listPage` (`/sell/waiting-list`) and `signUpPage` (`/sell`), whole URLs of the Market's storefront
  origin. Left out, the Market has no waiting list and its routes answer 503. How long an address is kept is the
  law rule `area-waiting-list` (ADR-0076), 12 months to start with.
- `taxRegistrationGate` (optional; ADR-0073 decision 3): `enforced` says whether a seller whose GST status is not settled is
  closed for buying. **Left out, it is ON.** AU and ZZ say `false`. What must be true first:
  docs/modules/sellers/notes.md, "Closed for buying until the GST status is settled".
  `difference` says what a later difference with the register does to a settled seller after its deadline (decision 3.8):
  `warn` (also when left out; AU and ZZ, the lawyer's answer of 26 Dec 2026) or `close`.
- `storeHours` (required; ADR-0064 decision 10): the limits of a store's opening hours and status:
  `periodsPerDayMax` periods a day, `specialDaysMax` special days up to `daysAheadMax` days ahead, the
  longest busy time or pause `pauseMaxMinutes` (AU 4320, three days), the extra minutes a busy store
  chooses from `busyStepsMinutes`, and the longest closing `closedDaysMax` in days (at most 46: 14 under
  the 60 days a schedule is walked), and `pickupDaysAheadMax` (AU 7, at least 7): a closed store still takes a
  pickup order when it opens within that many local days. Starting values: an admin changes all but `daysAheadMax` in Settings ›
  Orders › Order acceptance, and the saved value wins. `pauseMaxMinutes` is whole hours.
- `specialDayCalendar` (required, lists may be empty; seller panel upgrade PR 1.4): what a store picks
  its special days from. `holidays` are public holidays: `date`, `name` (it becomes the public name of
  the special day), an optional `note` only the store reads, and the IANA `zones` whose stores see it.
  Take dates only from the official publication and add the next year when it is out. `occasions` are
  names without a date, for days whose date moves: the store enters it. AU holds Queensland (launch area,
  source: https://www.qld.gov.au/recreation/travel/holidays/public, read 2026-12-24, until 26 Jan
  2028); stores of other states see the occasions only (FE-20261224-store-hours-other-states-holidays).
- `reviewAnswer` (required; ADR-0071 decision 5): when an application is answered. `days` business days
  (AU 2; a starting value, an admin changes it in Settings › Sellers › Seller sign-up), the `weekdays`
  reviewers work (1 is Monday) and the `cutOff` on the clock of the Market: on a business day, an
  application sent then or later counts as sent the next day. The holidays are those of
  `specialDayCalendar` for the Market's own `timezone`. **After the last one listed no answer time is
  promised**, because a holiday nobody entered would count as a business day: add the next year in time.
- `approvalRequired` (required; sellers slice 1): `true` makes a self-registered seller start
  `pending` until an admin approves it, `false` makes it start `approved`; true for AU
  (identity design 3.3, SEL-03). It moved here from `identity.sellerApprovalRequired`, which no
  longer exists. It seeds the ADR-0026 setting `sellers.approval-required`; `identity` and
  `sellers` both read it from this path. A Market with no `sellers` section gets the safe value
  `true` from both.
- `address`: the `fields` of an address in order (`key`, `labelKey`, `required`, `maxLength` up to
  120), which of them is the `postcodeField` and the optional `regionField`, the
  `postcodePattern` (a regular expression) and the `regions` list. `regionField` and a non-empty
  `regions` go together.
- `timezones`: `countries` lists the ISO 3166-1 countries whose zones the Market may use (the
  Market code is not always a country); `byRegion` names, for exactly the regions of
  `address.regions`, a `default` IANA zone (the zone a saved address starts with) and the closed
  `selectable` list the seller may choose from; `default` is one of `selectable`. Boot fails when a
  zone is not in the runtime's `Intl` zone list (which refuses `Etc/*`, offsets, abbreviations and
  most `backward` links such as `Australia/NSW`), when it belongs to none of `countries`
  (`Intl.Locale.getTimeZones`, so `Asia/Tokyo` cannot be listed for an Australian region), or when
  a list repeats a zone. The list is in ICU's spelling, which is not always tzdb's (`Asia/Calcutta`
  rather than `Asia/Kolkata` on Node 24): a Market whose zones differ between the two needs a look
  when the runtime moves. Never an offset (ADR-0005). The seller chooses within the list (sellers
  spike 3 record, mini-review 2026-10-08); there is no postcode-exception table and no
  Google-derived data. The lists are reviewed like any config change.
- `businessIdentifier` (required; sellers slice 3): `scheme` is the lower-case token of the
  identifier scheme the Market uses (`abn` for AU), the name of an adapter in
  `sellers/infrastructure/identifier-schemes/`; it matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, at most
  32 characters, and `sellers` refuses a scheme without an adapter at start-up. `required` says
  whether a seller must give an identifier before submitting (true for AU, SEL/Q3); `labelKey` is
  the translation key of the label ("ABN" for AU). A value valid in one scheme is not accepted for
  another (enforced by `sellers`, not by this schema).
- `registerLookup` (required; sellers slice 4a): the business register the Market checks a seller
  against. `adapter` is the lower-case code of a file in `sellers/infrastructure/register-lookups/`
  (`none` for a Market with no register; `abr`, the Australian Business Register, for AU, which is as
  `none` while the Market has no key in Settings > Connections nor in `ABR_LOOKUP_GUID`; `fake` only
  where a development or test start is explicit). `enabled` (optional, missing means `false`) is only
  the start value of the switch "Check ABNs automatically" in Settings > Seller sign-up: once an admin
  has saved it, the panel's value counts. AU has no `enabled`, so it is off until an admin turns it on. `sellers` refuses an adapter it does not have at start-up (Hassan L3), the
  schema cannot. `manualLinkTemplate` is the register's public search page: https, no credentials, `{identifier}` exactly once and never in
  the host. `maxResultAgeDays` (1 to 365), `perAccountLimit` (new identifier values per account per
  24 h), `perOriginLimit` (lookups per client address per 24 h) and `marketDailyBudget` (lookups
  per Market per 24 h) are whole numbers; `legalSuffixes` are dropped from business names before
  they are compared (the list may be empty). With `none` the numbers are unused but still
  validated. `showRegisteredName` (optional, missing means `false`; AU `false`) lets the Seller
  Owner see the registered name of their own number and confirm it as the business name (ADR-0071 decision 3). It is
  a switch of its own: neither the adapter nor its key turns it on. The reviewer limit and the re-check interval of design 4.1 join with the slices that
  use them.
- `reservedWords` (required; sellers slice 2b): `slugs` are whole shop slugs that are never held (site
  routes, platform names) and `claimWords` are the words a seller may not claim (certification
  words and the platform's own name). A `slugs` entry is lower-case letters, digits and single
  hyphens; a `claimWords` entry is lower-case letters only (no digit or hyphen, because it is
  compared with folded tokens), at least one entry, none repeated, each at most 50 characters. In a
  slug a claim word as a hyphen-separated token makes it `slug.reserved`. In a store name the
  name is split on anything that is not a letter or digit and each token is folded (accents,
  look-alike letters and digits) before the comparison, and a claim word of five letters or more is also looked for inside the joined tokens (`HalalMart`); a hit is a reviewer flag that also
  blocks the automatic approval. The lists are Market data, not literals in `sellers`' code
  (sellers design 3.5, Ali change 3); the claim group moves to a `certification` port later.

## `inventory` section (optional)

Owned by the `inventory` module (`docs/design/domain/inventory.md` 8). The module checks at
start-up that every hosted Market has it; the schema keeps it optional so a Market that does not
host inventory yet still loads. Every key is required.

- `maxSourcesPerSeller` (required, 1 to 4; 4 for AU): the most sources a seller may have, the
  Default included (inventory design 3.4). The ceiling of 4 keeps the re-key of a moved Offer
  (design 3.6) under the lock helper's 1,000-item cap with 100 variants per product (800 items
  plus held ones); raising it is a design change with a re-check.
- `defaultLowStockThreshold` (required, 0 to 99; AU 10): "only N left" is shown at or below it
  when the seller set no threshold of their own.
- `reservationMinutes` (required, 1 to 240; AU 15): how long a checkout reservation holds stock
  (inventory design 4.2).
- `defaultCustomerCap` (required, 1 to 999; AU 10): the per-customer cap `D` of a line whose
  Offer sets no limit (inventory design 5.1); the Market's `maxLineQuantity` still caps it.
- `unpaidHoldSharePercent` (required, 1 to 100; AU 50): while a sell unit is low on stock, the
  units held by unpaid (not yet authorised) reservations of all customers together reach at most
  this share of the stock not yet paid for (anti-hoarding gap 5, option 5A). A line above it is
  refused with the reason `held`.
- `unpaidHoldCountMinutes` (required, 1 to `reservationMinutes`; AU 5): how long, from its
  placement, an unpaid hold counts towards that share; a hold waiting on 3D Secure blocks others
  only this long. Measured from each hold's own placement, so changing `reservationMinutes` does
  not move it.
- `holdCoolDownAbandonCount` (required, 1 to 20; AU 3) and `holdCoolDownHours` (required, 1 to
  48; AU 24): an account that abandoned holds of the same item this many times within the hours
  cannot hold that item again until the hours have passed since the last of them (anti-hoarding
  gap 5, option 5B; reason `cooling-down`).

## `catalog` section (optional)

Owned by the `catalog` module (`docs/design/domain/catalog.md` 7.1). The module checks at
start-up that every hosted Market has it; the schema keeps it optional so a Market that does not
host the catalog yet still loads. It starts with what slice 4 needs; later slices add the
conditions, review reasons, photo limits, import limits and the rest of 7.1.

- `taxCategories` (required, 1 to 20 entries, no code repeated): `code` (lower-case letters,
  digits and `_`) and `labelKey`. The AU values wait for the tax adviser (ADR-0007 decision 5).
- `sensitiveChanges` (required, every flag required): `platformCategories`, `taxCategory`,
  `name`, `primaryImage`, `anyImage`, `variantRemoved`, `gtinChanged` (a GTIN set,
  changed or cleared on a published variant), `axisAdded` (a second variant axis added to a
  published product). A change in a field marked `true` sends
  the revision to review (design 4.3). `anyImage` must be `true`: an added or replaced
  image always goes to review (Hassan H1), so a Market cannot switch it off.
- `maxVariantsPerProduct` (required, 1 to 100; AU 100): the most non-retired variants one
  product may hold. The ceiling of 100 keeps the re-key of a moved Offer (inventory design 3.6)
  under the lock helper's 1,000-item cap with 4 sources.
- `maxCategoryDepth` (required, 3 to 4; AU 4, ZZ 3): the deepest level of the platform category
  tree (department, group, category, subcategory). Products sit on levels 3 and 4, so fewer than
  3 is refused; the start-up stops on a value outside the range. The category editor reads it and
  never a literal.
- `maxCategoryChangeTags` (required, 1 to 200,000; AU 50,000): the most certification tags one
  move, merge or archive of platform categories marks `rechecking` in its unit (catalog design
  4.6, Q-K4). Above it the change is refused with `category.impact-too-large`, and the admin moves
  the subcategories in parts.
- `maxCategoryImportRows` (required, 1 to 5,000; AU 1,000): the most data rows one category tree
  import file may hold (categories C7). More is refused before any row is read.
- `maxCategoryImportBytes` (required, 1 KiB to 10 MiB; AU 5 MiB): the largest category tree import
  file. The platform-wide import ceiling (10 MiB, 5,000 rows) still applies above it.
- `maxProductsBeforeApproval` (optional, 0 to 50; AU 20, ZZ 2; missing means none): the most
  products a seller may hold while its application waits for a decision (ADR-0071 decision 2, seller
  sign-up PR 3.1b). Exact: one seller's creates are serialised by a lock. The approval ends the limit.
- `maxPendingCategoryProposals` (optional, 1 to 50; AU 5, ZZ 3; default 5): the most category
  proposals one seller may have waiting (CAT-54). Exact: one seller's proposals are serialised by a
  lock.
- `maxVariantAttributes` (required, 1 to 5; AU 2): the most variant (option) attributes one
  configurable product may vary on (attributes plan A2). A product whose feature set marks more
  option attributes is refused by the configurable type's variant check
  (`variants.too-many-option-attributes`).
- `units` (required; attributes A3): the units a number-with-unit attribute may offer in this
  Market, as `{ "code", "labels": { locale: text } }`. A code is one the platform knows (`g`, `kg`,
  `ml`, `l`, `mm`, `cm`, `m`, `count`), no code repeats, and the four base units `g`, `ml`, `mm` and
  `count` must all be listed (stored values are in base units). The label is what a seller and a
  buyer see per locale ("kg", "L"); an administrator picks among these and cannot add one.
- `productTypes` (required, 1 to 20 entries, no code repeated): the product type codes the Market
  offers (lower-case letters, digits and `-`, as the registry's codes are). A type that is not
  listed, or is listed but not registered, is refused at product creation (`product.type-not-offered`,
  `product.type-unknown`). AU: `simple`, `configurable`. There is no start-up check that a listed
  type is registered; a typo shows as a refusal.
- `defaultFamily` (required): the seeded attribute family code a new product starts in (design 4.1).
  A family that is not seeded gives `product.family-unavailable` at creation (AU has none until its
  attribute seed lands).
- `conditions` (required, 1 to 20 codes, no repeats): the condition codes an Offer may carry
  (design 7.1). AU: `new`, `used`; ZZ: `new`.
- `sellFromCatalogue` (required): whether a seller may create an Offer on a PLATFORM product
  (OFR-03); the interim home of the ADR-0026 setting `catalog.sell-from-catalogue`.
- `sellerCanCreateProduct` (required): whether a seller may create a new SELLER product (OFR-01);
  the interim home of the ADR-0026 setting `catalog.seller-can-create-product`.
- `approvalRequired` (required): true when a new revision of a published product waits for review
  unless it is minor and nothing is pending (design 4.2 row 1); the interim home of the ADR-0026
  setting `catalog.approval-required` until its store lands (catalog slice 10).

## `pricing` section (optional)

Owned by the `pricing` module (`docs/design/domain/pricing.md` 4.6, 15). The module builds the
policy of every hosted Market at start-up and refuses to start when the section is missing or a
value does not make a safe policy (`createPricingPolicy`); the schema keeps it optional so a
Market that does not host pricing yet still loads. No value has a default. The currency of the
policy is the Market's `defaultCurrency`.

- `maxUnitPriceMinor` (required, whole, 1 to 2^53 - 1): the most one unit may cost, in minor
  units of the Market currency (AU 500000 = $5,000).
- `jumpThreshold` (required): `numerator` and `denominator`, whole numbers with
  0 < numerator <= denominator <= 2^31. A price change of more than this fraction against the
  anchor goes to review (AU 1/2).
- `jumpDirections` (required): `up`, `down` or `both` (AU `both`).
- `jumpWindow` (required): an ISO 8601 duration of days, hours and minutes, between one hour
  and 90 days (AU `P7D`).

## `notifications` section (optional)

Owned by `notifications`. Four optional keys. `customerOrderPage`: the storefront page the order
confirmation mail links to (an absolute https URL without a fragment; http only for a loopback host);
the order id is appended as one path segment, and a Market without it sends no customer order mail.
`supportEmail`, the Market's support address (an email address, at
most 254 characters). It is only the default: a platform admin can change the address at run time on
the admin panel's Settings page (`notifications.support-contact.manage`), and the stored value then
wins. Every change is a new row in `notifications.support_contacts` (who, when, the address before)
and an audit row. A Market without the section shows no address until an admin sets one.
`unsubscribePage`: the storefront page a marketing mail's unsubscribe link opens, as
`<page>?token=<token>` (same URL rules). `oneClickUnsubscribeUrl`: the API's one-click route of this
Market, `.../notifications/unsubscribe/<MARKET>`, sent in the `List-Unsubscribe` header (RFC 8058)
as `<url>?token=<token>`. A Market without both sends no marketing mail (personalization 1b).
`emailKinds.enabled`: whether a customer chooses the kinds of marketing email in Settings (offers,
news, cart reminders, review invitations; read by `legal`). Off (AU) or absent, there is one choice
for all; the kinds a customer already chose are respected either way (marketing plan PR 5.1).
`customerPush.enabled`: whether a customer can turn marketing notifications on for a phone or computer
(marketing plan PR 5.5). Off (AU) or absent, no device is added or confirmed; turning one off always
works. The server also needs its Web Push keys (`WEB_PUSH_VAPID_*`).
`marketingMail`: the daily quiet hours of every marketing mail, `quietFrom` and `quietUntil`, `HH:mm`
in the Market's time zone (AU 20:00 to 09:00; the window may pass midnight). None leaves in them, and
a Market without this section sends no marketing mail at all (marketing plan PR 5.3). **A starting value only**
(ADR-0076), like `promotions.wasPrice`: once an admin changed the rule on Settings > Rules, it is not read.
`sellerMissingDetailsPage`: the seller panel's Products page the "Email sellers" mail of the
attributes report links to (same URL rules; the mail adds `?filter=missing-details`). A Market
without it sends no such mail (attributes package A4-4).

## `customers` section (optional)

Owned by `customers` (the buyer's delivery address book). `addressBookLimit` (required, whole, 1 to
50): the most addresses one customer keeps (AU 20). `address` (required): `countryCode`, the ISO
3166 country every address of the Market is in (AU `AU`); `postcodePattern`, the anchored pattern a
postcode must match (same grammar as the `sellers` address format; AU four digits); `regions`, the
closed list of regions (AU states and territories), or an empty list for a Market whose addresses
carry no region. Without the section the address book routes answer `customers.unavailable` (503).
`adminActionLimits` (required; security review of #969, L2/L3): per admin account and fixed hour,
`passwordResetsPerHour` (AU 20) "send password reset" actions on the customer page and
`piiRevealsPerHour` (AU 60) reveals of a customer's personal data, the sign-in address and the
delivery address sharing one count; a further attempt answers 429 `request.throttled`.
`piiRevealAlertAt` (AU 40, at most `piiRevealsPerHour`) is the reveal count from which each reveal
records a security event, kept as one live security-centre alert per admin (`admin-bulk-pii-reveal`). Each 1 to 1000. Without the
section those admin actions answer `access.unavailable` (503).

## `guestSignUpForms` section (optional)

Owned by `storefront`. `enabled`: whether sign-up forms (a popup that lets a guest make an account)
may be shown in this Market. Off (false or absent) approving and resuming one are refused, one approved
before is hidden, and the panel says why; writing, previewing and sending one for approval still work. AU:
`false`. Turn it on only after everything under "Before a sign-up form is approved" in
`docs/modules/storefront/storefront.md` is done: bot control at the edge, the hourly cap of code mails,
the Privacy policy text and the Cookie policy text.

## `search` section (optional)

Owned by `search`. One key: `textSearchConfig`, the built-in PostgreSQL text search configuration
that the product index is built and queried with (`english`, `french`, `simple`, ...; a closed
list in the schema). AU uses `english`. Without the section a Market uses `simple`, which folds
case and splits words for any language. After changing it, run the `search.rebuild-index` job
(it runs at worker start) so existing documents are rebuilt with the new configuration.

`ratingBoost` (optional, buyer reviews and ratings package 5) is the staged rating boost of the text
search and the `top-rated` sort, behind its own switch: `enabled` (AU `false`), `weightBps` (whole,
0 to 1000: the most the boost moves a result's relevance, 1000 is 10 %), `priorCount` (whole, 1 to
1000: the imaginary ratings every product starts with) and `priorMeanTimes100` (whole, 100 to 500:
their mean in hundredths of a star, 400 is 4.00). Without it, or with `enabled` false, search ranks
by text relevance only and `sort=top-rated` is refused. It also needs reviews switched on in the
Market, or there are no ratings to read.

## `certification` section (optional)

Owned by the `certification` module (`docs/design/domain/certification.md` 5.1, 8.6). The module
checks at start-up that every hosted Market has it and that it makes a usable expiry policy; the
schema keeps it optional so a Market that does not host certification yet still loads. Every key
is required; no value has a default. The review checks and reasons are table-shaped and stay in
`config/certification-review/`.

- `expiryWarningThresholdsDays` (required, 1 to 10 distinct whole days, each 1 to 366; AU
  `[30, 14, 1]`, CERT-14): a seller is warned once per threshold, from 00:00 local on the day
  that many days before the certificate's boundary day. When several are due at once only the
  smallest is sent.
- `renewalSubmitByDays` (required, whole, 0 to 366; AU 7, the synthetic Market 2): the warning
  names the date this many days before the expiry date by which a renewal should be submitted
  (brief s4 c 2), or "now" once that date is not ahead of the warning.
- `manufacturerBasisEnabled` (required, boolean; AU `false`, the synthetic Market `true`;
  ADR-0012, cto ruling): whether a claim policy row `SELLER_OR_MANUFACTURER` may open the
  manufacturer basis in this Market. Off, or unreadable, the row is read as `SELLER_REQUIRED`
  (fail closed) and no product certificate is read. AU stays off until the halal authority and
  legal agree.
  Switching it off for a Market that has manufacturer-basis tags (Hassan L4): the change is a
  configuration release, which publishes no certification event, so no tag is re-asked at once.
  Until a re-ask of each affected type (`claim-policy-changed` cause) or the daily reconciliation
  runs (within 24 h), those tags keep their manufacturer badge. Queue the type re-ask with the
  release, or accept the reconciliation window.

## `shipping` section (optional)

Owned by `shipping` (SHP-02/03, `docs/modules/shipping/carrier-mondapac-drive.md`). Two keys,
`realTimeCarrier` and `fleets`; a Market without it, with
`realTimeCarrier.enabled: false`, or without both carrier secrets (admin panel, Settings > Connections, or
`MONDAPAC_DRIVE_API_KEY` and `MONDAPAC_DRIVE_WEBHOOK_SECRET` on the server), has no real-time carrier and
every seller ships as in SHP-01.

- `fleets` (optional, delivery models package 3): the fleets a Market lists, by fleet code
  (`mondapac_drive`, `uber_direct`, `zoom2u`, `doordash_drive`, `auspost`; `fake_test` is for tests and is not
  registered in production). Each entry has `enabled` (default true), `displayName`,
  `serviceAreas` (city areas where both ends of a trip must fall) or `outsideCityAreasOnly: true`
  (the drop-off must be in no city area; Australia Post), `methods` (`instant`, `same_day`,
  `scheduled`), `temperatures`, `maxItemWeightGrams`, `maxItems`, `maxOrderValueMinor`,
  `prohibitedClasses` and the adapter's own non-secret `settings`. A fleet that is absent or
  `enabled: false` is OFF in that Market. With no `fleets`, `realTimeCarrier` declares Mondapac
  Drive alone. Listing a fleet is a launch decision: AU lists none here yet and Brisbane stays OFF.
- `enabled` (required): the Market switch; ship `false`. Saving the carrier's keys never moves it.
- `carrier` (required): `mondapac-drive`, the only carrier.
- `displayName` (required, 1 to 60 letters, digits, spaces and `.&'-`): the carrier name the
  customer and the seller see on the shipment (AU "Mondapac Drive").
- `baseUrl` (required): the carrier API (https; http only for a loopback host).
- `serviceAreas` (required, 1 to 50 codes of `config/service-areas`): a paid seller order goes to
  the carrier only when its pickup and its drop-off each fall in one of them (AU
  `greater-brisbane`).
- `parcel` (required): `weightGrams`, `volumeLitres` and `temperature` (`ambient`, `chilled`,
  `frozen`) of every booking until offers carry their own sizes.
- `mode` (required): `on_demand` or `scheduled`.
- `timeoutMs`, `maxAttempts`, `backoffMs`, `circuitBreaker.failureThreshold` and
  `circuitBreaker.cooldownSeconds` (required): one attempt's timeout, attempts per call (a 5xx,
  timeout, network fault or 429 is retried, but a quote is not retried after a 429; any other 4xx never), the first backoff (doubled per
  retry), and the failures in a row that stop calls for the cooldown (AU 2500 ms, 2, 250 ms, 5,
  30 s). The whole call must fit in 6 s.
- `quoteBounds.minMinor` and `quoteBounds.maxMinor` (required): the range, in minor units of the
  Market's currency, a live quote must fall in to be charged at checkout; outside it the seller's
  flat fee is charged (AU 500 to 10000, that is 5 to 100 AUD). Starting values: an admin changes both in the
  panel (Settings, Delivery rules), like `fleetFallbackAbsorbCapMinor` and `limits.maxOrderValueMinor`
  of `uberDirect`, `zoom2u`, `doordashDrive` and `auspost` below. From the first change of a value on, the
  file is not read for it. The highest value each may have, here and in the panel, is in
  `modules/shipping/domain/delivery-limits.ts`.

### `shipping.uberDirect` (optional, Phase 6 package 5b)

The external fleet Uber Direct. Off unless `enabled` is `true` AND the Region Stack holds all three
credentials for the Market (`UBER_DIRECT_CUSTOMER_ID`, `UBER_DIRECT_CLIENT_ID`,
`UBER_DIRECT_CLIENT_SECRET`); the adapter then answers `carrier.not-configured` and sends nothing.
Its API hosts are fixed in the adapter. The country sent to Uber is `customers.address.countryCode`.
Status comes by Uber's signed webhook, `POST /shipping/carriers/uber-direct/webhook/<MARKET>`
(`x-uber-signature`, secret `UBER_DIRECT_WEBHOOK_SECRET`); the route answers 404 while the fleet is
off. Zoom2u and Australia Post have no webhook the platform can verify, so the worker job
`shipping.poll-fleet-status` polls their open bookings.

- `enabled` (required): the Market switch; ship `false`.
- `serviceAreas` (required) and `modes` (required, `on_demand` and/or `scheduled`):
  what the fleet serves (`on_demand` gives the instant and same-day methods, `scheduled` the
  buyer's window, which is sent to Uber as the drop-off window). `temperatures` (required): the
  temperature classes it carries (AU `ambient`).
- `limits` (required): `maxItemWeightGrams`, `maxItems` and `maxOrderValueMinor` (minor units of
  the Market's default currency; AU 20000 g, 8 items, 50000 = A$500).
- `prohibitedClasses` (required, may be empty): kinds of goods the fleet refuses, as lower-case slugs.
- `timeoutMs`, `maxAttempts`, `backoffMs`, `circuitBreaker.*` (required): as for `realTimeCarrier`.

### `shipping.zoom2u` (optional, Phase 6 package 5c)

The external fleet Zoom2u. Off unless `enabled` is `true` AND the Region Stack holds
`ZOOM2U_API_KEY` for the Market; the adapter then answers `carrier.not-configured` and sends
nothing. Its API hosts are fixed in the adapter (`environment` picks the set; Zoom2u documents one
host and a TEST flag on the key until "Go Live", so both currently point at it). Prices come
without a currency: they are read in the Market's default currency.

- `enabled` (required): the Market switch; ship `false`. `environment` (required): `sandbox` or
  `production`.
- `serviceAreas` (required) and `modes` (required, `on_demand` and/or `scheduled`): what the fleet
  serves. `on_demand` gives the instant method on the `instantSpeed` service (`VIP` or `3 hour`)
  and the same-day method on `Same day`; `scheduled` the buyer's window. `supportsWindow`
  (required): whether the fleet may be offered a buyer's window; its start is sent as the pickup
  time (`ReadyDateTime`). `temperatures` (required): the temperature classes it carries (AU `ambient`).
- `limits` (required): `maxItemWeightGrams`, `maxItems` and `maxOrderValueMinor` (minor units of
  the Market's default currency; Zoom2u allows 30 kg a parcel).
- `prohibitedClasses` (required, may be empty): kinds of goods the fleet refuses, as lower-case slugs.
- `timeoutMs`, `maxAttempts`, `backoffMs`, `circuitBreaker.*` (required): as for `realTimeCarrier`.
  A booking is sent once whatever `maxAttempts` says: Zoom2u documents no idempotency key.

### `shipping.doordashDrive` (optional)

The external fleet DoorDash Drive (Drive v2 API; available in AU, NZ, US and CA). Off unless
`enabled` is `true` AND the Region Stack holds `DOORDASH_DEVELOPER_ID`, `DOORDASH_KEY_ID` and
`DOORDASH_SIGNING_SECRET` for the Market (`MARKET=value` pairs, names only in `.env.example`); the
adapter then answers `carrier.not-configured` and sends nothing. The API host is fixed in the
adapter. Every call carries a short-lived HS256 JWT signed with the key's secret. The seller
order id is DoorDash's `external_delivery_id`, so a booking is idempotent (a 409 on create is
"already booked" and the delivery is read back).

- `enabled` (required): the Market switch; ship `false`.
- `serviceAreas` (required) and `modes` (required, `on_demand` and/or `scheduled`): what the fleet
  serves. `on_demand` gives the instant and same-day methods; `scheduled` the buyer's window.
  `temperatures` (required): the temperature classes it carries (AU `ambient`).
- `limits` (required): `maxItemWeightGrams`, `maxItems` and `maxOrderValueMinor` (minor units of
  the Market's default currency).
- `prohibitedClasses` (required, may be empty): kinds of goods the fleet refuses, as lower-case slugs.
- `timeoutMs`, `maxAttempts`, `backoffMs`, `circuitBreaker.*` (required): as for `realTimeCarrier`.

### `shipping.auspost` (optional, Phase 6 package 5d)

The external fleet Australia Post (MyPost Business, Shipping and Tracking API): scheduled,
multi-day parcels only, for addresses the city fleets do not serve. Off unless `enabled` is `true`
AND the Region Stack holds `AUSPOST_API_KEY`, `AUSPOST_API_PASSWORD` and `AUSPOST_ACCOUNT_NUMBER`
for the Market (`MARKET=value` pairs, names only in `.env.example`); the adapter then answers
`carrier.not-configured` and sends nothing. Its API hosts (production and the documented testbed)
are fixed in the adapter; `environment` picks one. Prices come in the Market's default currency.

- `enabled` (required): the Market switch; ship `false`. `environment` (required): `testbed` or
  `production`.
- `outsideCityAreasOnly` (required): when `true` the fleet serves every address OUTSIDE the areas
  in `serviceAreas` (the city fleets' areas), not only inside them; this is how a wildcard
  "outside the city areas" is modelled as configuration. `serviceAreas` (required, may be empty).
- `modes` (required): `scheduled` (an `on_demand` trip is refused without a call, whatever
  this says).
- `productId` (required): the Australia Post product code shipments are priced and created with.
- `limits` (required): `maxItemWeightGrams` (AU 22000, Australia Post's 22 kg parcel limit),
  `maxItems` and `maxOrderValueMinor` (minor units of the Market's default currency).
- `prohibitedClasses` (required, may be empty): kinds of goods the fleet refuses, as lower-case
  slugs; perishable, chilled and frozen goods are not carried (a parcel whose temperature is not
  ambient is refused without a call).
- `timeoutMs`, `maxAttempts`, `backoffMs`, `circuitBreaker.*` (required): as for `realTimeCarrier`.
  A shipment is created once whatever `maxAttempts` says: no idempotency key is documented.

- `aiBudget` was removed in AI Gateway G4: the caps are the `settings` module's AI Gateway settings
  (`ai-cap-*`, Settings › AI Gateway › Limits; docs/design/domain/platform-ai.md section 7). A
  Market file that still has the section fails validation.

- `aiRouting` (optional section; AI Gateway G3, docs/design/domain/platform-ai.md section 6,
  ADR-0052 decision 4): `dataResidency` is `in-market-region` (a route is usable only when its
  catalogue row's processing region is in `regions`) or `none` (no condition expressed: AI stays
  off until an ADR records the value). AU is `in-market-region` with Sydney (`ap-southeast-2`) and
  Melbourne (`ap-southeast-4`). The saver model and its threshold are settings since G4b
  (`ai-saver-<task>`, `ai-saver-percent`); a Market file that still has `saverModel` or
  `saverAtPercent` fails validation. Absent section: no route is usable and every AI capability is
  off. Read by `platform/ai` until INTL-53.
- `mailLayout` (optional section; Mondapac email standard v1.0, docs/design/email-standard.md):
  the frame every mail of the Market gets from `platform/mail`. `html` (required boolean) sends
  the HTML part (multipart/alternative) beside the plain text; `assetBaseUrl` (required, an https
  page URL, http only for loopback) is where the logo PNGs are served
  (`<base>/logo-horizontal-fullcolour@2x.png`, `<base>/logo-horizontal-reverse@2x.png`; the
  storefront serves them from `apps/web/public/email/`); `supportEmail` (optional) is the footer's
  "Need help?" address. The footer's company line is built from Settings › General › Business
  details (legal name, business number, address) once a legal name is set there (only in a Market
  with a `mailLayout`: without one a mail stays plain text with no company line; the details are
  read at most once a minute per Market, and a failed read is logged and keeps `companyLine`);
  `businessNumber` (optional: `label` such as "ABN" and digit `groups` such as [2, 3, 3, 3]) says
  how the number is written, and it is left out while absent. `companyLine` (optional, plain text
  up to 200 characters) is the line used only while Business details has no legal name. Each is
  left out of the footer while absent. A marketing mail is refused until Business details hold the
  legal name, the business number and the whole postal address and `businessNumber` is set; the
  configured `companyLine` does not count (marketing plan PR 5.3).
  `linkOrigins` (required, 1 to 20 origins without a path) lists the Market's own origins: only a
  URL on one of them becomes a button or a link in the HTML part, any other URL is shown as plain
  text (Hassan, PR 1685: text that reaches a mail cannot become a phishing button). It must hold
  the origin of every identity link page and every `notifications` page, or the Market fails
  validation. `trackingHosts` (optional) lists the hosts of delivery companies, each with its
  subdomains (so never a public suffix such as `com.au`): only the tracking button of the shipped mail may link there, over https. Add the host of
  a new carrier when it is switched on; without it the HTML part has no tracking button and the plain text keeps the link. AU sends the
  HTML part with logos from `https://www.mondapac.com.au/email`; its support address and company
  line wait for john. Absent section (ZZ): plain text in the standard's frame, no HTML part.
- `sellerMap` (optional section; ADR-0074 decision 2, owned by `dashboard`): the admin panel's seller
  map. `countryName`, `postcodeLabel` and the optional `councilLabel` are texts per language (`en`
  required). `regions` (`label` and `names`, one name per region code) is present exactly when
  `shipping.postcodeRegions` is, and names the same regions, or the Market fails validation.
  `coverage` is `unit` (`km` or `mi`) with two whole distances, `near` less than `far`.
  `mapboxEnabled` (default **false**) lets the page show the Mapbox street map, which sends the
  admin's IP address and the viewed area to Mapbox: a new Market turns it on only after its legal
  check is recorded. Absent section: the Market has no seller map. A change of
  `shipping.postcodeRegions` also needs `node scripts/market-map/build-market-map.mjs <MARKET>`.
