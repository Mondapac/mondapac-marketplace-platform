// The panel server's relay to the API (ADR-0034 decision 3). Pure functions over `Request` and
// `Response`, so they are tested without a server. The relay forwards an allowlist of paths and
// headers, sets `x-market-id` from the request host, and refuses an unsafe request that is not
// same-origin, because the API's own origin check is fail-open when the headers are absent.

import 'server-only';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac/panel-server/signer';
import type { PanelConfig, PanelHost } from './config.ts';

/**
 * A page number of any list, up to the last page the API serves (`MAX_LIST_PAGE`, 40,000). The API
 * checks the range itself; a smaller pattern here cuts a long list short of its last rows.
 */
const PAGE_NUMBER = /^[1-9][0-9]{0,4}$/;

/** The paths this panel may reach, by method (its own population's identity routes). */
const ALLOWED: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set([
    'identity/seller/session',
    'identity/seller/status',
    // The team list (query: `after`) and the roles the team screens offer.
    'identity/seller/team',
    'identity/seller/roles',
    // "Update team access": what the shop's ready-made roles would gain (the owner only).
    'identity/seller/team-access-update',
    'sellers/my-file',
    'sellers/own-zone',
    // The seller's own health (Performance page): the card, the trend and the Refresh state.
    'sellers/own-health',
    // The store profile page: the About text, the logo and banner references (slice 12 part 2).
    'sellers/store-profile',
    // "View history" of the store profile (query: `after`, `limit`): when, who by display name and
    // which part changed, from the audit log.
    'sellers/store-profile/history',
    'sellers/my-file/form-descriptors',
    // Whether the Market takes new stores at a postcode (query: `postcode`): a public read, said
    // while the address is filled in; the save decides.
    'sellers/onboarding-area',
    // The stock locations, read again after a stale write (the list and its version).
    'inventory/seller/sources',
    // The store's settings (delivery terms; the minimum order is in the same answer).
    'sellers/store-settings',
    // How the shop rings for a new order, and its history (query: `after`, `limit`).
    'sellers/store-settings/order-alerts',
    'sellers/store-settings/order-alerts/history',
    // The store's opening hours and special days (ADR-0064): read again after a stale save.
    'sellers/store-hours',
    // The store's GST status and the owner's newest report about it (tax section PR 4.1).
    'sellers/own-tax-registration',
    // What the store is doing now: open, busy, paused or closed for days (ADR-0064).
    'sellers/store-status',
    // The store's business activities and its change requests (sellers, business activities v2).
    'sellers/own-activity-requests',
    // The seller's reviews (query: `cursor`), read again for "Show more".
    'reviews/seller',
    // The seller's reviews as a super list (reviews; query: `view`, `reply`, `minRating`,
    // `maxRating`, `q`, `from`, `to`, `sort`, `direction`, `paging`, `page`, `pageSize`) and its
    // export as a file (the chosen ids or the list's own query).
    'reviews/seller/list',
    'reviews/seller/export',
    // The numbers on top of the Reviews page (reviews v2 phase 7) and the shop's saved reply texts.
    'reviews/seller/stats',
    'reviews/seller/reply-templates',
    // The saved filters of the seller lists that use the generic routes (lists; query: `listKey`).
    'lists/seller/saved-filters',
    'payments/seller/payout-account',
    'ordering/seller/orders',
    // The shop's invite link and its sign-up count (customers phase 4a).
    'customers/seller/invite-link',
    // Refer a seller (marketing plan PR 3.8): the store's code and the shops it brought, and its own
    // way to the goal when another shop brought it.
    'marketing/seller/referrals',
    'marketing/seller/referral',
    // The extra points the shop gives and pays for (loyalty, marketing plan PR 6.8).
    'loyalty/seller/shop-points',
    // The seller's own promotions (query: `type`, `limit`): the exclusive discount and cashback are two of them.
    'promotions/seller/promotions',
    // The Discounts super list with its tab counts and its export as a file, and what the form of a
    // discount says before a save (marketing plan PR 0.6).
    'promotions/seller/list',
    'promotions/seller/list/counts',
    'promotions/seller/list/export',
    'promotions/seller/form-options',
    // The shared campaigns a seller may join and what it receives from a sale in one (PR 0.7).
    'promotions/seller/campaigns',
    'promotions/seller/payout-preview',
    // The Offer list (list mode: tabs, search, filters, sort and page; the API validates every value).
    'catalog/seller/offers',
    // The Offers export (file): the list's selector, the format, the columns and the selected ids.
    'catalog/seller/offers/export',
    // The prices and the stock of one page of the Offer list, for its price and stock cells
    // (query: `offerIds`, at most 100; Offer page PR 8). The API answers only the seller's own.
    'pricing/seller/offer-prices',
    'inventory/seller/offer-stock',
    // How many orders wait for the shop's answer, and until when: what the panel rings for.
    'ordering/seller/orders/waiting',
    // Those orders on the Counter screen: products and deadlines, no customer and no amount.
    'ordering/seller/orders/counter',
    // The export of the order list as a CSV file (ordering): the list's own filter.
    'ordering/seller/orders/export',
    // The dashboard's daily figures of the shown period or custom range as CSV or XLSX (reporting;
    // query: `period`, `from`, `to`, `format`; keys ordering.seller-order.view and
    // reporting.seller-report.export, judged by the API). A bad value refuses, never the default.
    'reporting/seller/daily/export',
    // The saved views of the order list (ordering; query: `listKey`).
    'ordering/seller/saved-filters',
    // The Today's tasks counts, read by the menu badge (needs-action v2 phase 2).
    'dashboard/seller/tasks',
    'commission-payouts/seller/ledger',
    // The lower commission on the shop's exclusive customers and what it saved (no query).
    'commission-payouts/seller/exclusive-commission',
    // The estimated next payout, the payout history (query: `limit`, `cursor`) and the money on
    // hold (commission-payouts, package 6d). The seller id is the session's, never a parameter.
    'commission-payouts/seller/payouts/next',
    // The earnings list (super list 33; query: the keys in QUERY_KEYS) and the same rows as a
    // file (CSV or XLSX, an attachment).
    'commission-payouts/seller/payouts',
    'commission-payouts/seller/payouts/export',
    'commission-payouts/seller/payout-holds',
    // The topbar bell (in-app notifications package 2): the list (query: `show`, `before`) and
    // the unread count it polls.
    'notifications/seller/notices',
    'notifications/seller/notices/unread-count',
    // Phone notifications (Web Push): the member's own devices and the key to subscribe with.
    'notifications/seller/push',
    // The seller import (catalog design 14c): the templates, and the latest import of the seller.
    'catalog/seller/imports/template',
    'catalog/seller/imports/current',
    // The tags a product may carry (catalog topics; query: `search`, `afterId`, `limit`).
    'catalog/seller/topics',
    // The Brand field of the product form (brands v2 phase 4; query: `search`, `limit`): active
    // brands only, and the brand the typed text would be linked to. The API checks the edit key.
    'catalog/seller/brand-picker',
    // The seller's own brand proposals and where each stands (brands v2 phase 4; no query).
    'catalog/seller/brands',
    // The Products list (list mode; query: view, q, status, categoryId, paused, typeCode, sort,
    // direction, page, pageSize). The keyset parameters (`afterId`, `limit`) are read by the
    // panel's server pages only and do not cross.
    'catalog/seller/products',
    // The seller's own value and tag suggestions as super lists (query: status, q, sort,
    // direction, page, pageSize, paging). The keyset parameters do not cross.
    'catalog/seller/attribute-suggestions',
    'catalog/seller/topic-suggestions',
    // This month's background removal of the seller (photo studio phase 2d): the Photos section.
    'catalog/seller/photo-studio/quota',
    // Whether "Read from label photo" of the Food facts card is offered now (DA3 part 5b).
    'catalog/seller/food-facts/label-read',
    // The allergen presets of the product's categories, a starting point for the Food facts card
    // (query: `categoryIds`, at most 10; DA3 part 5b).
    'catalog/seller/food-facts/category-presets',
    // The category choices of the product form (catalog, categories C5a): levels 3 and 4, no hidden node.
    'catalog/seller/products/category-picker',
    // "Add offer": the published platform products the seller may sell, and a pasted barcode list
    // (query: q, barcodes, page, notSelling; the API validates every value and the seller's category scope).
    'catalog/seller/products/platform-search',
    // "Add offer": the shop's create settings (conditions and the like); the dialog reads them
    // before it lets the seller create a draft. The API checks `catalog.own-product.edit`.
    'catalog/seller/products/options',
    // The Products list as a file (CSV or XLSX): the list's selector plus format, columns and the
    // selected product ids; the answer is an attachment.
    'catalog/seller/products/export',
    // The saved filters of the Products list (query: `listKey`).
    'catalog/seller/saved-filters',
    // The seller's category proposals, shelves and whether proposing is on (categories C9b).
    'catalog/seller/category-proposals',
    // The seller assistant panel (seller assistant phase 0): whether it takes messages, the team's
    // month usage and the features. The API checks the permission, the plan and the switches.
    'assistant/own/seller-assistant',
    // The Today card at the top of the panel (seller assistant phase 3): counts the API reads from
    // the seller's own Offers and stock. No model, nothing written.
    'assistant/own/seller-assistant/today',
    // Whether "Write with AI" is on for this seller, and the Market zone its daily limit resets in
    // (catalog, AIS-03). Never the key or the model: those are admin settings.
    'catalog/own/description-writer',
    // The seller's own certificates (certification design 7.2): the types with their form
    // settings and issuers, and the list (query: `afterId`, `limit`).
    'certification/seller/certificate-options',
    'certification/seller/certificates',
  ]),
  PUT: new Set([
    // The extra points the shop gives and pays for, off included (loyalty, marketing plan PR 6.8).
    'loyalty/seller/shop-points',
    // The signed-in member's own display name (profile).
    'identity/seller/profile/display-name',
    // The signed-in member's own time zone and language (profile).
    'identity/seller/profile/preferences',
    'sellers/my-file/general',
    // The GST answer of the application (seller sign-up PR 0.3).
    'sellers/my-file/tax-registration',
    'sellers/my-file/activities',
    'sellers/my-file/address',
    'sellers/my-file/slug',
    'sellers/my-file/identifier',
    'inventory/seller/sources-order',
    // The whole Store profile page in one save (text, logo and banner), and the single parts.
    'sellers/store-profile',
    // The About text, the logo and the banner of the store (slice 12 part 2).
    'sellers/store-profile/about',
    'sellers/store-profile/logo',
    'sellers/store-profile/banner',
    // The seller's own monthly sales goal (dashboards v2, phase 2): the session's seller only,
    // key reporting.seller-goal.manage, refused in an acting-as session (judged by the API).
    'reporting/seller/monthly-goal',
    // The minimum order of the store (sellers UX 3.1a): its own key, a two-step code when guarded.
    'sellers/store-settings/minimum-order',
    // The allergens handled on site (diet and allergen plan, decision P2): the whole list.
    'sellers/store-settings/handled-allergens',
    // How the shop rings for a new order (panel sound, phase 1): key sellers.store-settings.edit.
    'sellers/store-settings/order-alerts',
    // The opening hours and special days, whole (ADR-0064): key sellers.store-hours.manage.
    'sellers/store-hours',
  ]),
  DELETE: new Set(['sellers/store-profile/logo', 'sellers/store-profile/banner']),
  POST: new Set([
    // Close the store for days, after the open orders of those days; end a closing or a pause
    // (ADR-0064): key sellers.store-status.manage.
    'sellers/store-status/closing/preview',
    'sellers/store-status/closing',
    'sellers/store-status/end',
    // The store status control (PR 1.5): busy, or a short pause, from now.
    'sellers/store-status/busy',
    'sellers/store-status/pause',
    // Read a food label photo into a draft of the Food facts card (DA3 part 5b; photo-sized body).
    'catalog/seller/food-facts/label-read',
    // Propose the seller's own brand (catalog brand package; brands v2 phase 4 shows it): name,
    // optional summary and origin country. The API checks the key, the own-brand product and the limit.
    'catalog/seller/brands',
    // Save a reply text (reviews v2 phase 7).
    'reviews/seller/reply-templates',
    // A draft Offer on a platform product ("Sell this"): product, SKU, condition and description.
    'catalog/seller/offers',
    // The Customers list (a JSON body: view, search, filters, sort, page) and its export as a file
    // (the body names at most 1,000 codes, or the list's selector). Reads, but the filters are a document.
    'customers/seller/customers/list',
    'customers/seller/customers/export',
    // Draws a new invite link; the old one stops working. No body.
    'customers/seller/invite-link/refresh',
    // Draws a new code for a new shop; the old one stops working. No body.
    'marketing/seller/referrals/link',
    // A new shop names the shop that invited it, before its first approval (seller sign-up PR 4.3).
    'marketing/seller/referral',
    // Anonymous: who invites and what for, by the invite code in the body.
    'marketing/seller-referral-codes/open',
    // A seller promotion (the exclusive discount is of type CUSTOMER_GROUP, the cashback of type CASHBACK).
    'promotions/seller/promotions',
    // "You receive" of the discount form: prices a sample sale and saves nothing.
    'promotions/seller/preview',
    // The packing slips of a selection of orders (up to 50 ids in the body; a read).
    'ordering/seller/orders/documents',
    // One message to the seller assistant: conversation id and text in, checked plain sentences and
    // fixed notice codes out (seller assistant phase 0). The model changes nothing.
    'assistant/own/seller-assistant/messages',
    // A price list (pasted table, or a CSV or XLSX file as base64) read and matched, with the
    // price and stock suggestions for the Offers already sold (seller assistant phase 1, PR 6):
    // the larger body cap of a price list file, see bodyLimitFor. Nothing is saved.
    'assistant/own/seller-assistant/price-lists',
    // A picture or PDF of a price list read into a table the seller checks (phase 4): the same
    // larger body cap as a price list file. Nothing is matched or saved.
    'assistant/own/seller-assistant/price-files',
    // The seller's own Continue on a bulk edit of more than 200 Offers the assistant asked about
    // (seller assistant phase 2): the confirmation card in, a change set of suggestions out. No
    // model; nothing is saved.
    'assistant/own/seller-assistant/change-sets/bulk-edits',
    // What saving the price list's suggested prices would do (accepted, held for review, refused):
    // the pricing dry-run of PR 4a, shown beside each suggestion (PR 7). Writes no price.
    'pricing/seller/regular-price-previews',
    // A description draft from the "Write with AI" modal (catalog, AIS-03): the form's title,
    // product id, category label, details, keywords and note in; plain text out. Only the draft's
    // fingerprints are kept with the product (review provenance); never the text.
    'catalog/own/description-writer/drafts',
    // The signed-in member's other sessions are ended; this one stays (profile).
    'identity/seller/profile/sessions/sign-out-others',
    // Sign-up with an emailed code (ADR-0071 decision 6). Anonymous: the one-time reference is in
    // the body of `open`, which answers with the sign-up cookie the other three read.
    'identity/seller/sign-up/code',
    'identity/seller/sign-up/code/open',
    'identity/seller/sign-up/code/resend',
    'identity/seller/sign-up/code/verify',
    'identity/seller/sign-up/code/password',
    'identity/seller/confirm-email',
    'identity/seller/verification-email',
    'identity/seller/sign-in',
    'identity/seller/sign-in/second-factor',
    'identity/seller/second-factor/enrolment',
    'identity/seller/second-factor/enrolment/confirm',
    'identity/seller/second-factor/remove',
    'identity/seller/second-factor/recovery-codes',
    // Anonymous: the one-time token of the owner's reset link is in the body (slice 12, A11).
    'identity/seller/second-factor/reset/confirm',
    // Anonymous: the token of a reminder mail's link is in the body (seller sign-up PR 4.1).
    'sellers/application-reminders/stop',
    'identity/seller/sign-out',
    // Anonymous: the one-use secret of the admin panel's button is in the body (SEL-08, ADR-0088).
    'identity/seller/support-session',
    'identity/seller/team/invitations',
    // The owner's one confirmation of "Update team access"; body `{revision}`.
    'identity/seller/team-access-update',
    // A code for one guarded action (`second-factor.required`); the panel then repeats the request.
    'identity/seller/step-up/verify',
    // Anonymous: the one-time token of the invitation link is in the body.
    'identity/seller/accept-invitation',
    'identity/seller/password-reset-email',
    'identity/seller/reset-password',
    'identity/seller/change-password',
    'sellers/my-file/slug-check',
    // The address step: what is typed, and the picked address in the form that may be saved.
    'shipping/seller-address-search/streets',
    'shipping/seller-address-search/keep',
    'sellers/my-file/submit',
    // The owner accepts a new version of the Seller terms (Settings › Seller terms).
    'sellers/own-terms-request/accept',
    'sellers/my-file/withdraw',
    'sellers/my-file/register-name/confirm',
    // Report a change of the GST status, and take an open report back (its id is in the body).
    'sellers/own-tax-registration/report',
    'sellers/own-tax-registration/report/withdraw',
    // Ask for another set of business activities; nothing changes until an admin approves.
    'sellers/own-activity-requests',
    'inventory/seller/sources',
    'catalog/seller/products',
    // Saves the Products list's tab, search, filters and sort under a name.
    'catalog/seller/saved-filters',
    // The import's upload: a base64 CSV or XLSX file in a JSON body, checked and saved as nothing but a record.
    'catalog/seller/imports',
    // Each asks for a second-factor code in the body and answers with a one-time Stripe address.
    'payments/seller/payout-account',
    'payments/seller/payout-account/link',
    'notifications/seller/notices/read-all',
    // Turn this browser's phone notifications on, or confirm them when the panel opens.
    'notifications/seller/push/devices',
    // Save the order list's current view as a tab (ordering): a closed body, always for the member.
    'ordering/seller/saved-filters',
    // Save the current view of a generic seller list (reviews): a closed body, for me or the store.
    'lists/seller/saved-filters',
    // Propose a category (a shelf of the seller's shop; categories C9b).
    'catalog/seller/category-proposals',
    // Start a certificate of one type, and "My issuer isn't listed" (a typed name and one file:
    // the larger body cap of a certificate file, see bodyLimitFor).
    'certification/seller/certificates',
    'certification/seller/issuer-requests',
  ]),
};

/**
 * Paths with one resource id (`:id`, a UUID), by method. Still exact: each segment must match
 * the template, and the id must be a UUID, so no other path shape reaches the API.
 */
const ALLOWED_WITH_ID: Readonly<Record<string, readonly string[]>> = {
  PUT: [
    // Join a shared campaign, or leave it before it starts (marketing plan PR 0.7).
    'promotions/seller/campaigns/:id/opt-in',
    // A saved filter of a generic seller list: its name and who can use it (lists).
    'lists/seller/saved-filters/:id',
    // A saved view of the order list: its name (ordering).
    'ordering/seller/saved-filters/:id',
    'inventory/seller/sources/:id',
    // "This is my own brand" on one product (brands v2 phase 4): `{ ownBrand }`, saves at once.
    'catalog/seller/products/:id/own-brand',
    'catalog/seller/products/:id/draft',
    // Which version of a photo the shop shows: the studio version or the Original (photo studio 1d).
    'catalog/seller/products/:id/images/:id/studio-choice',
    'catalog/seller/offers/:id',
    // Rename a saved filter of the Products list and set who can use it.
    'catalog/seller/saved-filters/:id',
    // The SKU and the selling switch of the sell units of an offer (variants V5).
    'catalog/seller/offers/:id/sell-units',
    // How the goods of an offer are handled: a new draft starts with the last offer's (or Sealed
    // original), and the edit page changes it (Offer page PR 5). The API judges key and state.
    'catalog/seller/offers/:id/handling',
    // Put an Offer on one of the seller's shelves, or take it off (categories C9b).
    'catalog/seller/offers/:id/shelf',
    'inventory/seller/offers/:id/variants/:id/sources/:id/stock',
    'pricing/seller/offers/:id/variants/:id/regular-price',
    'pricing/seller/offers/:id/variants/:id/special-price',
    // The private Cost of one size (Offer page PR 7-UI); the API checks the price edit and Cost keys.
    'pricing/seller/offers/:id/variants/:id/cost',
    // Save the whole draft of an own certificate (query: `withdrawPending`).
    'certification/seller/certificates/:id',
  ],
  POST: [
    // "This wasn't me" about one change of the payout account, and taking it back (payments); each has
    // a second-factor code in its body.
    'payments/seller/payout-account/changes/:id/report',
    'payments/seller/payout-account/changes/:id/withdraw',
    'identity/seller/team/invitations/:id/resend',
    'identity/seller/team/invitations/:id/revoke',
    'identity/seller/team/accounts/:id/role',
    'identity/seller/team/accounts/:id/remove',
    // Ends every sign-in of a member, for example of a shop tablet that went missing.
    'identity/seller/team/accounts/:id/sign-out',
    'catalog/seller/products/:id/submit',
    // Turn a Simple product into one with sizes, once (catalog, variants V9).
    'catalog/seller/products/:id/add-sizes',
    // Ask for a value a select field does not offer (catalog, attributes A5).
    'catalog/seller/products/:id/attribute-suggestions',
    // Ask for a tag the list does not have (catalog, product tags T5).
    'catalog/seller/products/:id/topic-suggestions',
    'catalog/seller/products/:id/images',
    // Confirm the food facts are still correct (DA3 part 5b; body `{ factsHash }`).
    'catalog/seller/products/:id/food-verification/confirm',
    // Ask for the background removal of one photo (photo studio phase 2d; no body).
    'catalog/seller/products/:id/images/:id/remove-background',
    'catalog/seller/offers/:id/submit',
    // What would happen on Submit (a read, nothing changes): live at once or to review, and why.
    'catalog/seller/offers/:id/submit-preview',
    // Add a certification badge (a tag of one certificate type) to an offer, and sell without a
    // suspended one (Offer page, badges). The API judges the type, the certificate and the state.
    'catalog/seller/offers/:id/tags',
    'catalog/seller/offers/:id/tags/:type/sell-without-badge',
    // Ask for a size a platform product does not have (catalog, variants V7).
    'catalog/seller/offers/:id/variant-requests',
    // Withdraw a waiting category proposal (categories C9b).
    'catalog/seller/category-proposals/:id/cancel',
    // The seller import: confirm, retry the rest, cancel a check, and one photo of the photo step.
    'catalog/seller/imports/:id/start',
    'catalog/seller/imports/:id/resume',
    'catalog/seller/imports/:id/discard',
    'catalog/seller/imports/:id/photos',
    // The seller's steps on an order: accept it, mark ready, hand over a pickup, mark delivered.
    'ordering/seller/orders/:id/accept',
    'ordering/seller/orders/:id/ship',
    'ordering/seller/orders/:id/ready',
    'ordering/seller/orders/:id/confirm-pickup',
    'ordering/seller/orders/:id/deliver',
    // Mark units unavailable and refund them (protected: step-up), and add a note to the order.
    'ordering/seller/orders/:id/unavailable',
    // Reject a new order with a reason from the fixed list (protected: step-up; refunds in full).
    'ordering/seller/orders/:id/reject',
    // The same two answers from the Counter screen; what comes back holds no customer or amount.
    'ordering/seller/orders/counter/:id/accept',
    'ordering/seller/orders/counter/:id/reject',
    'ordering/seller/orders/:id/notes',
    'pricing/seller/offers/:id/variants/:id/special-price/withdraw',
    'notifications/seller/notices/:id/read',
    // One public reply per review, and a report of a review (buyer reviews, package 4c).
    'reviews/seller/:id/reply',
    'reviews/seller/:id/report',
    // "Refresh now" of the seller's health (queues a recount; 15-minute cooldown).
    'sellers/own-health/refresh',
    // Withdraw the store's open request to change its business activities.
    'sellers/own-activity-requests/:id/withdraw',
    // Pause and resume one of the seller's own promotions.
    'promotions/seller/promotions/:id/pause',
    'promotions/seller/promotions/:id/resume',
    // Submit and withdraw an own certificate; add one file to its draft (query: `withdrawPending`;
    // the larger body cap of a certificate file).
    'certification/seller/certificates/:id/submit',
    'certification/seller/certificates/:id/withdraw',
    'certification/seller/certificates/:id/documents',
  ],
  PATCH: [
    'reviews/seller/:id/reply',
    'reviews/seller/reply-templates/:id',
    'promotions/seller/promotions/:id',
  ],
  DELETE: [
    // Discard a change set of the seller assistant (the seller's own; PR 6).
    'assistant/own/seller-assistant/change-sets/:id',
    // A saved reply text of the shop (reviews v2 phase 7).
    'reviews/seller/reply-templates/:id',
    // Turn one of the member's own devices off (phone notifications).
    'notifications/seller/push/devices/:id',
    // A saved filter of a generic seller list (lists); the list key is in the query.
    'lists/seller/saved-filters/:id',
    'catalog/seller/offers/:id',
    // Take an active badge off an offer (Offer page, badges).
    'catalog/seller/offers/:id/tags/:type',
    // Delete a draft product that was never sent for review (sign-up PR 3.1b).
    'catalog/seller/products/:id',
    'catalog/seller/products/:id/images/:id',
    'catalog/seller/saved-filters/:id',
    // A saved view of the order list (ordering).
    'ordering/seller/saved-filters/:id',
    // Delete a never-submitted draft; take one file off a draft (query: `withdrawPending`).
    'certification/seller/certificates/:id',
    'certification/seller/certificates/:id/documents/:id',
  ],
  // A product photo for the panel's <img> tags: the API serves a JPEG it wrote itself.
  GET: [
    // A change set of the seller assistant (30 minutes): the rows as suggestions (PR 6).
    'assistant/own/seller-assistant/change-sets/:id',
    // One own product, read by "Copy from another product…" of the Food facts card (DA3): the
    // API answers only the seller's own products.
    'catalog/seller/products/:id',
    // The last verified date of an own product's food facts: "Still correct?" (DA3 part 5b).
    'catalog/seller/products/:id/food-verification',
    // The photos of an own product, asked again while a studio version is being made.
    'catalog/seller/products/:id/images',
    'catalog/seller/products/:id/images/:id/:size',
    // The revisions of an own product, for its History (revision history phase 4; query:
    // `before`, `limit`).
    'catalog/seller/products/:id/revision-history',
    // The thumbnail of a PLATFORM product (Offer list, "On the platform"): a published photo from
    // the API's public image route. Only the thumb size, and only the Market of this panel's host
    // (`:market`): the API takes that route's Market from the path, not from `x-market-id`.
    'catalog/public-images/:market/:id/:id/thumb',
    // The medium size of the same photo: the order page's photo view (PLATFORM scope only).
    'catalog/public-images/:market/:id/:id/medium',
    'sellers/store-profile/images/:id/:size',
    // An import (polled) and its CSV report (query: `kind`).
    'catalog/seller/imports/:id',
    'catalog/seller/imports/:id/report',
    // One own payout, what each order gave it (a super list), its export and the payout's
    // statement, both as files (commission-payouts).
    'commission-payouts/seller/payouts/:id',
    'commission-payouts/seller/payouts/:id/orders',
    'commission-payouts/seller/payouts/:id/orders/export',
    'commission-payouts/seller/payouts/:id/statement',
    // One of the shop's customers by code (query: `page`, `pageSize` of their orders).
    'customers/seller/customers/:code',
    // "You receive (est.)" of the offer page (query: `lines`; Offer page PR 4).
    'pricing/seller/offers/:id/receive-estimates',
    // The private Cost of every size of an offer, read on "Show costs" only (Offer page PR 7-UI).
    'pricing/seller/offers/:id/costs',
    // The range other businesses sell each size of one own Offer in (Offer page PR 9); no query.
    'pricing/seller/offers/:id/typical-prices',
    // The size names of an Offer whose sizes are opened in the Offer list (Offer page PR 8).
    'catalog/seller/offers/:id/sell-units',
    // One own certificate with its draft and files; one of its files, as an attachment only
    // (see ATTACHMENT_TEMPLATES).
    'certification/seller/certificates/:id',
    'certification/seller/certificates/:id/documents/:id',
    // One of the seller's own discounts, read again after a change of it.
    'promotions/seller/promotions/:id',
  ],
};

/** The only GET paths whose query string crosses to the API, and the keys that may cross. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/;
/** The earnings list's filters and sort (commission-payouts validates every value again). */
const OWN_PAYOUT_SELECTOR: Readonly<Record<string, RegExp>> = {
  status: /^(scheduled|awaiting-approval|on-its-way|paid|not-sent|failed|settled)$/,
  // A payout id, exact.
  q: UUID,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  minAmount: /^[0-9]{1,15}$/,
  maxAmount: /^[0-9]{1,15}$/,
  // Default slot (the payout day), as the API.
  sort: /^(slot|created|amount)$/,
  direction: /^(asc|desc)$/,
};
/** Up to 100 Offer ids, comma separated: one page of the Offer list (the API checks them again). */
const OFFER_PAGE_IDS =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i;
/** Up to 10 category ids, comma separated: the categories of one product (the API checks again). */
const PRESET_CATEGORY_IDS =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,9}$/i;
/** Per GET target, the query keys passed on and, where set, the shape each value must have. */
/** The seller lists on the generic saved-filter routes of `lists`. */
// Any seller list key (dotted, lower case); the API owns the registered keys and answers an unknown
// one with its own 400. A closed list here silently dropped the key of every other list (BUG-008).
const GENERIC_LIST_KEY = /^seller(\.[a-z][a-z0-9-]*){2,3}$/;
/** The Discounts list's filters: the types a seller has, a display status, the budget warning. */
const OWN_DISCOUNT_TYPE =
  '(SELLER_SALE|FLASH_SALE|BUY_X_GET_Y|MULTI_BUY|BUNDLE|CART_DISCOUNT|CART_CODE|STORE_FOLLOWER|CUSTOMER_GROUP|CASHBACK|GIFT_WITH_PURCHASE)';
const OWN_DISCOUNT_FILTERS: Readonly<Record<string, RegExp | null>> = {
  // Free text up to the API's 100 characters (it refuses control characters itself).
  q: null,
  type: new RegExp(`^${OWN_DISCOUNT_TYPE}(,${OWN_DISCOUNT_TYPE}){0,10}$`),
  status: /^(ACTIVE|SCHEDULED|PAUSED|PENDING_APPROVAL|REJECTED|ENDED|BUDGET_USED_UP)$/,
  budget: /^warning$/,
};
const OWN_DISCOUNT_SELECTOR: Readonly<Record<string, RegExp | null>> = {
  ...OWN_DISCOUNT_FILTERS,
  view: /^(all|active|scheduled|paused|waiting|ended)$/,
  sort: /^(created|name|starts|ends|uses)$/,
  direction: /^(asc|desc)$/,
};

const QUERY_KEYS: Readonly<Record<string, Readonly<Record<string, RegExp | null>>>> = {
  'sellers/onboarding-area': { postcode: /^[A-Za-z0-9 -]{1,16}$/ },
  // "View history" of the store profile: the older pages ("Show older changes"). The cursor is
  // the last change's id.
  'sellers/store-profile/history': { after: UUID, limit: /^([1-9]|[1-4][0-9]|50)$/ },
  // The page mode and the filters of the orders list (the API validates every value).
  'ordering/seller/orders': {
    limit: null,
    cursor: null,
    page: null,
    pageSize: null,
    sort: null,
    direction: null,
    paging: /^(pages|prev-next)$/,
    q: null,
    status: null,
    from: null,
    to: null,
  },
  'catalog/seller/attribute-suggestions': {
    status: /^(open|approved|mapped|rejected)$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    q: null,
    sort: /^(created|status|label)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^(25|50)$/,
    paging: /^(pages|prev-next)$/,
  },
  'catalog/seller/topic-suggestions': {
    status: /^(open|approved|mapped|rejected)$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    q: null,
    sort: /^(created|status|label)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^(25|50)$/,
    paging: /^(pages|prev-next)$/,
  },
  'reporting/seller/daily/export': {
    period: /^(today|7d|30d|month|custom)$/,
    from: /^\d{4}-\d{2}-\d{2}$/,
    to: /^\d{4}-\d{2}-\d{2}$/,
    format: /^(csv|xlsx)$/,
  },
  'ordering/seller/orders/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(delivery|items|currency|subtotal|shipping|tax|total|carrier|tracking|ready|shipped|delivered)(,(delivery|items|currency|subtotal|shipping|tax|total|carrier|tracking|ready|shipped|delivered)){0,11}$/,
    // At most 100 selected seller order ids, one list page.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    status: /^(to-ship|shipped|delivered)$/,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{8,16}Z$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{8,16}Z$/,
  },
  // The seller's own promotions list: the type filter and the page size.
  'promotions/seller/promotions': {
    // Only what the Exclusive perks page asks for: the discount and the cashback.
    type: /^(CUSTOMER_GROUP|CASHBACK)$/,
    limit: /^[0-9]{1,3}$/,
  },
  'promotions/seller/list': {
    ...OWN_DISCOUNT_SELECTOR,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/seller/list/counts': OWN_DISCOUNT_FILTERS,
  // One unit at a price in a shared campaign; `discountBps` of the API is not used by the panel.
  'promotions/seller/payout-preview': {
    priceMinor: /^[1-9][0-9]{0,12}$/,
    promotionId: UUID,
    offerId: UUID,
    variantId: UUID,
  },
  // The Discounts export: the ids of the ticked rows (at most 200) or the list's selector.
  'promotions/seller/list/export': {
    ...OWN_DISCOUNT_SELECTOR,
    format: /^(csv|xlsx)$/,
    columns:
      /^(type|status|runs|uses|budget|created)(,(type|status|runs|uses|budget|created)){0,5}$/,
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
  },
  'ordering/seller/saved-filters': { listKey: /^seller\.ordering\.orders$/ },
  'commission-payouts/seller/ledger': { limit: null, cursor: null },
  // The own certificates list: the API's page request (`afterId`, a numeric `limit`).
  'certification/seller/certificates': { afterId: UUID, limit: /^[0-9]{1,3}$/ },
  // The earnings list: page numbers with a total, or Previous/Next with the API's own cursor
  // (the sort it walks, slot or created, then epoch milliseconds of that date and the payout id).
  'commission-payouts/seller/payouts': {
    limit: /^[0-9]{1,3}$/,
    cursor: /^(slot|created)\.[0-9]{1,15}\.[0-9a-f-]{36}$/,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    ...OWN_PAYOUT_SELECTOR,
  },
  // The export: the list's selector (no page), the format, the extra columns and the chosen ids
  // (at most 200, see QUERY_VALUE_MAX_FOR).
  'commission-payouts/seller/payouts/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(gross|netted|created|updated)(,(gross|netted|created|updated)){0,3}$/,
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    ...OWN_PAYOUT_SELECTOR,
  },
  'identity/seller/team': { after: UUID },
  'sellers/store-settings/order-alerts/history': { after: UUID, limit: /^[0-9]{1,2}$/ },
  'catalog/seller/topics': { search: null, afterId: UUID, limit: /^[0-9]{1,3}$/ },
  'catalog/seller/brand-picker': { search: null, limit: /^[0-9]{1,2}$/ },
  'catalog/seller/products/platform-search': {
    q: null,
    barcodes: /^[0-9A-Za-z ,;-]{1,4000}$/,
    page: PAGE_NUMBER,
    notSelling: /^(true|false)$/,
  },
  'catalog/seller/offers': {
    view: /^(all|drafts|in-review|changes-needed|live)$/,
    q: null,
    status: /^(draft|pending-first-publish|changes-needed|published)$/,
    listed: /^(true|false)$/,
    sort: /^(created|sku|status)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^(25|50|100)$/,
    paging: /^(pages|prev-next)$/,
    afterId: UUID,
    limit: /^[0-9]{1,2}$/,
    // The Offers of one page of the seller assistant's bulk edit review (at most 100).
    offerIds: OFFER_PAGE_IDS,
    // The Offers of the products a discount names (at most 100 a read).
    productIds: OFFER_PAGE_IDS,
  },
  // At most 100 Offer ids, one list page (Offer page PR 8; see QUERY_VALUE_MAX_FOR).
  'catalog/seller/food-facts/category-presets': { categoryIds: PRESET_CATEGORY_IDS },
  'pricing/seller/offer-prices': { offerIds: OFFER_PAGE_IDS },
  'inventory/seller/offer-stock': { offerIds: OFFER_PAGE_IDS },
  'catalog/seller/offers/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(sku|product|status|code|listed|created|type)(,(sku|product|status|code|listed|created|type)){0,6}$/,
    offerIds:
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    view: /^(all|drafts|in-review|changes-needed|live)$/,
    q: null,
    status: /^(draft|pending-first-publish|changes-needed|published)$/,
    listed: /^(true|false)$/,
    sort: /^(created|sku|status)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/seller/products': {
    view: /^(all|drafts|live|inactive|in-review)$/,
    // Free text up to the API's 100 characters (it refuses control characters itself).
    q: null,
    status: /^(draft|unpublished|published|matched|retired)$/,
    categoryId: UUID,
    paused: /^(true|false)$/,
    typeCode: /^[A-Za-z0-9_.-]{1,64}$/,
    sort: /^(name|updated|created)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^(25|50|100)$/,
  },
  // The export takes the list's selector (no page), the file format, the columns shown and the
  // ids of the selected rows (at most 100, see QUERY_VALUE_MAX_FOR).
  'catalog/seller/products/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(product|status|category|code|updated|created|offers|type)(,(product|status|category|code|updated|created|offers|type)){0,7}$/,
    productIds:
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    view: /^(all|drafts|live|inactive|in-review)$/,
    q: null,
    status: /^(draft|unpublished|published|matched|retired)$/,
    categoryId: UUID,
    paused: /^(true|false)$/,
    typeCode: /^[A-Za-z0-9_.-]{1,64}$/,
    sort: /^(name|updated|created)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/seller/saved-filters': { listKey: /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,3}$/ },
  'lists/seller/saved-filters': { listKey: GENERIC_LIST_KEY },
  'notifications/seller/notices': { show: /^(unread|read|all)$/, before: UUID },
  'reviews/seller/list': {
    view: /^(all|unanswered|answered|low)$/,
    reply: /^(none|published)$/,
    minRating: /^[1-5]$/,
    maxRating: /^[1-5]$/,
    // Free text up to the API's 100 characters, or a review, order, Offer or product id.
    q: null,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(published|rating)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'reviews/seller/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(review-id|order-ref|product-id|offer-id|locale|reply|replied)(,(review-id|order-ref|product-id|offer-id|locale|reply|replied)){0,6}$/,
    // At most 200 review ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|unanswered|answered|low)$/,
    reply: /^(none|published)$/,
    minRating: /^[1-5]$/,
    maxRating: /^[1-5]$/,
    // Free text up to the API's 100 characters, or a review, order, Offer or product id.
    q: null,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(published|rating)$/,
    direction: /^(asc|desc)$/,
  },
  // The API's own opaque cursor (epoch milliseconds of the publication, an underscore, the review id).
  'reviews/seller': { cursor: /^[0-9]{1,15}_[0-9a-f-]{36}$/ },
};
/** Up to 20 `variantId:priceMinor` pairs, comma separated (the API checks every value again). */
const RECEIVE_LINES =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[1-9][0-9]{0,12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[1-9][0-9]{0,12}){0,19}$/i;
/** The orders of one payout: the view, the search, the filters and the sort. */
const PAYOUT_ORDER_SHAPES: Readonly<Record<string, RegExp | null>> = {
  view: /^(all|refunded|other)$/,
  // No shape: the API refuses what is no reference or id, and never answers every order.
  q: null,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  minAmount: /^[0-9]{1,15}$/,
  maxAmount: /^[0-9]{1,15}$/,
  sort: /^(paid|net|sales|commission|refunds)$/,
  direction: /^(asc|desc)$/,
};
/** Per GET template with ids, the query keys passed on (same rules as {@link QUERY_KEYS}). */
const QUERY_KEYS_WITH_ID: Readonly<Record<string, Readonly<Record<string, RegExp | null>>>> = {
  // The studio version of an own photo, for the before and after view (photo studio 1d).
  'catalog/seller/products/:id/images/:id/:size': { version: /^(studio|original)$/ },
  'customers/seller/customers/:code': { page: PAGE_NUMBER, pageSize: /^[0-9]{1,3}$/ },
  'catalog/seller/imports/:id/report': { kind: /^(errors|full)$/ },
  'catalog/seller/products/:id/revision-history': {
    before: /^([2-9]|[1-9][0-9]{1,8})$/,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
  },
  // "You receive (est.)" of the offer page (Offer page PR 4): up to 20 `variantId:priceMinor`.
  'pricing/seller/offers/:id/receive-estimates': { lines: RECEIVE_LINES },
  'commission-payouts/seller/payouts/:id/orders': {
    ...PAYOUT_ORDER_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'commission-payouts/seller/payouts/:id/orders/export': {
    ...PAYOUT_ORDER_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: /^(paid|rate|other|order-id)(,(paid|rate|other|order-id)){0,3}$/,
    // At most 200 seller order ids, see QUERY_VALUE_MAX_FOR.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
  },
  'commission-payouts/seller/payouts/:id/statement': { format: /^(csv|xlsx)$/ },
};
/** The seller's confirmation that a certificate change withdraws its pending submission. */
const WITHDRAW_PENDING = /^(true|false)$/;
/** DELETE templates whose query crosses: the list key of a generic saved filter. */
const DELETE_QUERY_KEYS_WITH_ID: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  'lists/seller/saved-filters/:id': { listKey: GENERIC_LIST_KEY },
  // Taking a file off a pending certificate withdraws the submission: the seller's confirmation.
  'certification/seller/certificates/:id/documents/:id': { withdrawPending: WITHDRAW_PENDING },
};
/**
 * PUT and POST templates whose query crosses, by method. Only the certificate writes that may
 * withdraw a pending submission take one: the seller's confirmation `withdrawPending`.
 */
const WRITE_QUERY_KEYS_WITH_ID: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, RegExp>>>>>
> = {
  PUT: { 'certification/seller/certificates/:id': { withdrawPending: WITHDRAW_PENDING } },
  POST: {
    'certification/seller/certificates/:id/documents': { withdrawPending: WITHDRAW_PENDING },
  },
};
const QUERY_VALUE_MAX = 512;
/** A longer value for a key that carries a list: 100 ids of 36 characters and 99 commas. */
const QUERY_VALUE_MAX_FOR: Readonly<Record<string, number>> = {
  'catalog/seller/products/export:productIds': 3700,
  // 200 ids of 36 characters and 199 commas.
  'commission-payouts/seller/payouts/export:ids': 7400,
  'commission-payouts/seller/payouts/:id/orders/export:ids': 7400,
  'reviews/seller/export:ids': 7400,
  'ordering/seller/orders/export:ids': 3700,
  'catalog/seller/offers/export:offerIds': 3700,
  'catalog/seller/offers:offerIds': 3700,
  'catalog/seller/offers:productIds': 3700,
  'promotions/seller/list/export:ids': 7400,
  'pricing/seller/offer-prices:offerIds': 3700,
  'inventory/seller/offer-stock:offerIds': 3700,
  // 20 pairs of a 36-character id, a colon and up to 13 digits, and 19 commas.
  'pricing/seller/offers/:id/receive-estimates:lines': 1020,
};

/**
 * Exports whose query is checked strictly: a known key whose value is out of shape or too long
 * refuses the request (400), instead of being dropped. Dropping a filter of an export would send
 * a wider file than the one asked for, and dropping `ids` would send every payout.
 */
const STRICT_QUERY_TARGETS: ReadonlySet<string> = new Set([
  // A bad period or day refuses: the file is never the default period when a range was asked.
  'reporting/seller/daily/export',
  'commission-payouts/seller/payouts/export',
  // The list too: a dropped search or filter would answer every order of the payout.
  'commission-payouts/seller/payouts/:id/orders',
  'commission-payouts/seller/payouts/:id/orders/export',
  'commission-payouts/seller/payouts/:id/statement',
  'promotions/seller/list/export',
]);

/** The first known key of a strict target whose value cannot cross, or null. */
function strictQueryRefusal(
  method: string,
  path: readonly string[],
  requestUrl: string,
): string | null {
  const { keys, template } = queryRules(method, path);
  const target = template ?? path.join('/');
  if (method !== 'GET' || !STRICT_QUERY_TARGETS.has(target)) return null;
  const source = new URL(requestUrl).searchParams;
  for (const [key, shape] of Object.entries(keys ?? {})) {
    const value = source.get(key);
    if (value === null) continue;
    // A repeated key refuses too: the file must match the request exactly.
    if (source.getAll(key).length > 1) return key;
    const max = QUERY_VALUE_MAX_FOR[`${target}:${key}`] ?? QUERY_VALUE_MAX;
    if (value.length > max || (shape !== null && !shape.test(value))) return key;
  }
  return null;
}

/** The query rules of one request, and the template it fits when its path carries ids. */
function queryRules(
  method: string,
  path: readonly string[],
): {
  readonly keys: Readonly<Record<string, RegExp | null>> | undefined;
  readonly template: string | null;
} {
  const fits = <T>(table: Readonly<Record<string, T>>) =>
    Object.entries(table).find(([item]) => matches(item, path, null));
  if (method === 'DELETE') return { keys: fits(DELETE_QUERY_KEYS_WITH_ID)?.[1], template: null };
  if (method === 'PUT' || method === 'POST') {
    return { keys: fits(WRITE_QUERY_KEYS_WITH_ID[method] ?? {})?.[1], template: null };
  }
  if (method !== 'GET') return { keys: undefined, template: null };
  const fixed = QUERY_KEYS[path.join('/')];
  if (fixed !== undefined) return { keys: fixed, template: null };
  const found = fits(QUERY_KEYS_WITH_ID);
  return { keys: found?.[1], template: found?.[0] ?? null };
}

/** The query keys that cross for a request: what bff-client-calls.spec.ts holds the pages to. */
export const relayedQueryKeys = (method: string, target: string): readonly string[] =>
  Object.keys(queryRules(method, target.split('/')).keys ?? {});

/** The allowed keys of the request's query, capped in length; everything else is dropped. */
function upstreamQuery(method: string, path: readonly string[], requestUrl: string): string {
  const target = path.join('/');
  // The template a path with ids fits: a longer value cap may be set per template.
  const { keys, template } = queryRules(method, path);
  if (keys === undefined) return '';
  const source = new URL(requestUrl).searchParams;
  const kept = new URLSearchParams();
  for (const [key, shape] of Object.entries(keys)) {
    const value = source.get(key);
    const max =
      QUERY_VALUE_MAX_FOR[`${target}:${key}`] ??
      (template === null ? undefined : QUERY_VALUE_MAX_FOR[`${template}:${key}`]) ??
      QUERY_VALUE_MAX;
    if (value === null || value.length > max) continue;
    if (shape === null || shape.test(value)) kept.set(key, value);
  }
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

/** The picture sizes the panel may ask for: a product photo's three, and a store image's small. */
/** A customer code as the shop knows it (`XXXX-XXXX`); a typed start is shorter, so this is only the shape. */
const CUSTOMER_CODE = /^[0-9A-Za-z-]{1,12}$/;

/** A certification type code in a path: the shape the API gives its types (the API checks it exists). */
const TYPE_CODE_PART = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const PHOTO_SIZES: ReadonlySet<string> = new Set(['thumb', 'card', 'medium', 'large', 'small']);

/**
 * True when `path` fits `template`. `marketId` is the Market of the request's panel host, which a
 * `:market` part must equal; a caller without a host passes null, and a `:market` part then never
 * fits (fail closed).
 */
function matches(template: string, path: readonly string[], marketId: string | null): boolean {
  const parts = template.split('/');
  return (
    parts.length === path.length &&
    parts.every((part, index) =>
      part === ':market'
        ? marketId !== null && path[index] === marketId
        : part === ':id'
          ? UUID.test(path[index] ?? '')
          : part === ':size'
            ? PHOTO_SIZES.has(path[index] ?? '')
            : part === ':code'
              ? CUSTOMER_CODE.test(path[index] ?? '')
              : part === ':type'
                ? TYPE_CODE_PART.test(path[index] ?? '')
                : part === path[index],
    )
  );
}

function isAllowed(method: string, path: readonly string[], marketId: string): boolean {
  if (ALLOWED[method]?.has(path.join('/')) === true) return true;
  return (ALLOWED_WITH_ID[method] ?? []).some((template) => matches(template, path, marketId));
}

/** The largest request body the relay passes on: 16 KiB, but a photo upload may carry 5.8 MiB. */
const MAX_BODY_BYTES = 16 * 1024;
const MAX_PHOTO_BODY_BYTES = 5800 * 1024;
const PHOTO_UPLOAD = 'catalog/seller/products/:id/images';
/** One label photo of the Food facts card is a product photo's base64 body, to a fixed path. */
const LABEL_READ = 'catalog/seller/food-facts/label-read';
/** The import upload carries a base64 file of at most 10 MiB (14 MiB of text), the API's own limit. */
const MAX_IMPORT_UPLOAD_BODY_BYTES = 14500 * 1024;
const IMPORT_UPLOAD = 'catalog/seller/imports';
/** A price list file is at most 5 MiB (7 MiB of base64 text, the API's own limit for this route). */
const MAX_PRICE_LIST_BODY_BYTES = 7200 * 1024;
const PRICE_LIST_UPLOAD = 'assistant/own/seller-assistant/price-lists';
const PRICE_FILE_UPLOAD = 'assistant/own/seller-assistant/price-files';
/** One photo of the import's photo step is a product photo: the same base64 body. */
const IMPORT_PHOTO = 'catalog/seller/imports/:id/photos';
/** The whole-profile save carries the text and up to two such pictures: twice the photo body. */
const MAX_PROFILE_SAVE_BODY_BYTES = 2 * MAX_PHOTO_BODY_BYTES;
const STORE_PROFILE_SAVE = 'sellers/store-profile';
const STORE_IMAGE_UPLOADS: ReadonlySet<string> = new Set([
  'sellers/store-profile/logo',
  'sellers/store-profile/banner',
]);

/**
 * A certificate file is a base64 JPEG, PNG or PDF of at most 10 MiB (13.4 MiB of text, the API's
 * own limit), with a typed issuer name beside it on an issuer request. Only these two writes take
 * it; every other certificate route stays at 16 KiB.
 */
const MAX_CERTIFICATE_FILE_BODY_BYTES = 13700 * 1024;
const CERTIFICATE_FILE_UPLOAD = 'certification/seller/certificates/:id/documents';
const ISSUER_REQUEST = 'certification/seller/issuer-requests';

function bodyLimitFor(method: string, path: readonly string[]): number {
  if (method === 'PUT' && path.join('/') === STORE_PROFILE_SAVE) return MAX_PROFILE_SAVE_BODY_BYTES;
  if (
    method === 'POST' &&
    (path.join('/') === ISSUER_REQUEST || matches(CERTIFICATE_FILE_UPLOAD, path, null))
  ) {
    return MAX_CERTIFICATE_FILE_BODY_BYTES;
  }
  if (method === 'PUT' && STORE_IMAGE_UPLOADS.has(path.join('/'))) return MAX_PHOTO_BODY_BYTES;
  if (method === 'POST' && path.join('/') === IMPORT_UPLOAD) return MAX_IMPORT_UPLOAD_BODY_BYTES;
  if (
    method === 'POST' &&
    (path.join('/') === PRICE_LIST_UPLOAD || path.join('/') === PRICE_FILE_UPLOAD)
  ) {
    return MAX_PRICE_LIST_BODY_BYTES;
  }
  if (
    method === 'POST' &&
    (matches(PHOTO_UPLOAD, path, null) ||
      matches(IMPORT_PHOTO, path, null) ||
      path.join('/') === LABEL_READ)
  ) {
    return MAX_PHOTO_BODY_BYTES;
  }
  return MAX_BODY_BYTES;
}

/**
 * The public photo route (a PLATFORM product's thumbnail): anonymous on the API, so the seller's
 * session cookie and CSRF token never travel with it (Hassan, PR 1351), and its answer is cached
 * by this browser only, never by a shared cache on the panel's host.
 */
const PUBLIC_IMAGE_PREFIX = ['catalog', 'public-images'] as const;
const isPublicImage = (path: readonly string[]): boolean =>
  path[0] === PUBLIC_IMAGE_PREFIX[0] && path[1] === PUBLIC_IMAGE_PREFIX[1];
/** Public reads: the API reads no session there, so the seller's cookie stays here. */
const isPublicRead = (path: readonly string[]): boolean =>
  isPublicImage(path) || path.join('/') === 'sellers/onboarding-area';
const PUBLIC_IMAGE_CACHE = 'private, max-age=300';
/** What the API sends with a photo (a sandboxing policy); kept on an image answer only. */
const IMAGE_ANSWER_CSP = 'content-security-policy';

/**
 * Reads whose answer is a file the seller sent (a certificate scan). The browser must only ever
 * save it, never show it on the panel's origin: the relay sets `attachment` and a sandboxing
 * policy itself, whatever the API sent, so a file can never run as a page of the panel.
 */
const ATTACHMENT_TEMPLATES: readonly string[] = [
  'certification/seller/certificates/:id/documents/:id',
];
const isAttachment = (method: string, path: readonly string[]): boolean =>
  method === 'GET' && ATTACHMENT_TEMPLATES.some((template) => matches(template, path, null));

/** Request headers that cross to the API. Everything else is dropped. */
const FORWARDED_REQUEST_HEADERS = [
  'cookie',
  'content-type',
  'accept',
  'origin',
  'sec-fetch-site',
  'x-csrf-token',
  // The API keeps only a coarse browser and system code of it on a new session (profile).
  'user-agent',
] as const;

/**
 * The two reads the frame of the panel makes by itself. Only on these does the header that says so
 * cross to the API, which then does not count the request as use of the session. The panel sends it
 * in a support visit only (SEL-08), so that a visit nobody uses ends.
 */
const BACKGROUND_POLL_HEADER = 'x-background-poll';
const BACKGROUND_POLLS: ReadonlySet<string> = new Set([
  'dashboard/seller/tasks',
  'sellers/store-status',
]);

/** Response headers that cross back to the browser (Set-Cookie is handled on its own). */
const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'retry-after',
  'x-content-type-options',
] as const;

/** The API issues the correlation id and returns it in this header (ADR-0034 decision 3). */
const CORRELATION_HEADER = 'x-correlation-id';

/** One structured line per failed relay: ids and codes only, never a body, cookie or token. */
export type RelayLog = (line: Record<string, string | number>) => void;
const stdoutLog: RelayLog = (line) => console.log(JSON.stringify(line));

/** Lower case, no trailing dot on the host name; the port stays. */
export function normaliseHost(raw: string | null): string | null {
  if (raw === null) return null;
  const host = raw.trim().toLowerCase();
  if (host === '') return null;
  return host.replace(/\.(?=$|:)/, '');
}

export function panelHostFor(config: PanelConfig, rawHost: string | null): PanelHost | undefined {
  const host = normaliseHost(rawHost);
  return host === null ? undefined : config.hosts.find((entry) => entry.host === host);
}

export const jsonError = (status: number, code: string): Response =>
  new Response(JSON.stringify({ statusCode: status, code }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const notFound = (): Response =>
  new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

/**
 * Headers for a request to the API: the allowlist plus the Market of the host, and, when this
 * panel has a signing key, the signed client address (ADR-0037). The browser's own
 * `x-client-address` is never forwarded; the signer reads only `x-mp-client-address`, which
 * `server.mjs` sets, and throws `MissingClientAddressError` when it is absent.
 */
export function upstreamHeaders(
  request: Request,
  host: PanelHost,
  config: PanelConfig,
  nowMilliseconds: () => number = Date.now,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('x-market-id', host.marketId);
  if (config.clientAddressKey !== null) {
    headers.set(
      CLIENT_ADDRESS_HEADER,
      signForRequest({
        key: config.clientAddressKey,
        marketId: host.marketId,
        headers: request.headers,
        nowSeconds: Math.floor(nowMilliseconds() / 1000),
      }),
    );
  }
  return headers;
}

/** The request body as text, or null once more than `limit` bytes have arrived. */
export async function readCapped(request: Request, limit: number): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const decoder = new TextDecoder();
  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode();
}

/**
 * Relays one browser request to the API. `fetchImpl` is injected for tests; the route handler
 * passes the global `fetch`.
 */
export async function relay(
  config: PanelConfig,
  request: Request,
  path: readonly string[],
  fetchImpl: typeof fetch = fetch,
  log: RelayLog = stdoutLog,
): Promise<Response> {
  const host = panelHostFor(config, request.headers.get('host'));
  if (host === undefined) return notFound();
  const target = path.join('/');
  if (!isAllowed(request.method, path, host.marketId)) return notFound();
  if (request.headers.has('authorization')) return jsonError(401, 'session.invalid');
  if (request.method !== 'GET') {
    // Unsafe method: same-origin only, whatever the API would do with a missing header.
    if (request.headers.get('sec-fetch-site') !== 'same-origin')
      return jsonError(403, 'request.csrf');
    if (request.headers.get('origin') !== host.origin) return jsonError(403, 'request.csrf');
  }
  const limit = bodyLimitFor(request.method, path);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > limit) return jsonError(413, 'request.too-large');
  let body: string | undefined;
  if (request.method !== 'GET') {
    // Read the stream with a hard cap, so a chunked body without Content-Length is refused too.
    const read = await readCapped(request, limit);
    if (read === null) return jsonError(413, 'request.too-large');
    body = read;
  }
  const refused = strictQueryRefusal(request.method, path, request.url);
  if (refused !== null) {
    return new Response(
      JSON.stringify({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: refused, code: 'format' }] },
      }),
      { status: 400, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } },
    );
  }
  let outgoing: Headers;
  try {
    outgoing = upstreamHeaders(request, host, config);
    if (isPublicRead(path)) {
      outgoing.delete('cookie');
      outgoing.delete('x-csrf-token');
    }
  } catch (error) {
    if (!(error instanceof MissingClientAddressError)) throw error;
    log({ msg: 'panel.relay.client-address-missing', method: request.method, path: target });
    return jsonError(503, 'access.unavailable');
  }
  if (
    request.method === 'GET' &&
    BACKGROUND_POLLS.has(target) &&
    request.headers.get(BACKGROUND_POLL_HEADER) === '1'
  ) {
    outgoing.set(BACKGROUND_POLL_HEADER, '1');
  }
  let upstream: Response;
  try {
    upstream = await fetchImpl(
      `${config.apiBaseUrl}/${target}${upstreamQuery(request.method, path, request.url)}`,
      {
        method: request.method,
        headers: outgoing,
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        cache: 'no-store',
      },
    );
  } catch {
    log({
      msg: 'panel.relay.upstream-unreachable',
      method: request.method,
      path: target,
      marketId: host.marketId,
    });
    return jsonError(503, 'access.unavailable');
  }
  if (upstream.status >= 400) {
    log({
      msg: 'panel.relay.error-answer',
      method: request.method,
      path: target,
      status: upstream.status,
      marketId: host.marketId,
      correlationId: upstream.headers.get(CORRELATION_HEADER) ?? '',
    });
  }
  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // The proxy does not run on the relay (Next would buffer the upload body), so nosniff is set here.
  headers.set('x-content-type-options', 'nosniff');
  // Session answers must never be cached; the API sets no-store itself, this is the default.
  // A served public photo may stay in this browser for the API's five minutes, never in a shared
  // cache on the panel's host; a refusal keeps the API's no-store.
  headers.set(
    'cache-control',
    isPublicImage(path) && upstream.ok
      ? PUBLIC_IMAGE_CACHE
      : (upstream.headers.get('cache-control') ?? 'private, no-store'),
  );
  const contentType = upstream.headers.get('content-type') ?? '';
  const imagePolicy = upstream.headers.get(IMAGE_ANSWER_CSP);
  if (contentType.startsWith('image/') && imagePolicy !== null) {
    headers.set(IMAGE_ANSWER_CSP, imagePolicy);
  }
  if (isAttachment(request.method, path) && upstream.ok) {
    headers.set('content-disposition', 'attachment');
    headers.set(IMAGE_ANSWER_CSP, 'sandbox');
  }
  for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(upstream.status === 204 ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    headers,
  });
}
