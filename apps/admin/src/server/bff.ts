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
import { CONNECTION_SERVICES } from '../connections/services.ts';
import { connectionPath, CONNECTIONS_PATH } from '../connections/types.ts';
import {
  BLOCKED_ADDRESS_PATH,
  EMAIL_SENDING_PATH,
  EMAIL_TEST_PATH,
  RELEASE_ADDRESS_PATH,
} from '../email-sending/types.ts';
import { COURIERS_PATH } from '../fleet-selection/couriers.ts';
import type { PanelConfig, PanelHost } from './config.ts';

/**
 * A page number of any list, up to the last page the API serves (`MAX_LIST_PAGE`, 40,000). The API
 * checks the range itself; a smaller pattern here cuts a long list short of its last rows.
 */
const PAGE_NUMBER = /^[1-9][0-9]{0,4}$/;

/** The paths this panel may reach, by method (its own population's identity routes). */
const ALLOWED: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set([
    // System requests (system-requests): the queue, the menu badge and the review policy.
    'system-requests/admin/requests',
    // The work queue's counts, read by the Inbox menu badges (BUG-022).
    'dashboard/admin/work-queue',
    // The seller map filters the Sellers list may offer this admin (dashboard, seller map PR 4).
    'dashboard/admin/seller-map/filters',
    'system-requests/admin/requests-count',
    'system-requests/admin/review-policy',
    // Whether a new certificate type needs a second admin (certification; key
    // certification.type.view), on the same settings page.
    'certification/admin/type-approval-rule',
    // The queue as a file (CSV or XLSX): the chosen ids or the list's own filter.
    'system-requests/admin/requests/export',
    'identity/admin/session',
    'identity/admin/sellers',
    // The Seller accounts list (super list 22) and the same rows as a file (CSV or XLSX).
    'payments/admin/connected-accounts',
    'payments/admin/connected-accounts/export',
    // The security centre's alerts as a super list (security; query: `view`, `severity`, `rule`,
    // `keyType`, `keyValue`, `minEvents`, `from`, `to`, `sort`, `direction`, `paging`, `page`,
    // `pageSize`) and its export as a file (the chosen ids or the list's own query).
    'security/admin/alerts/list',
    'security/admin/alerts/export',
    // The security centre's top: live alerts by severity (the top-bar critical badge on every
    // page, and the Alerts page header), and the on-call view. Fixed paths, read-only.
    'security/admin/summary',
    'security/admin/on-call',
    // The audit of the Market (security): the Activity list and what its filters offer.
    'security/admin/audit-log',
    'security/admin/audit-log/filters',
    // The checks of the audit log (security): how it stands now, and the list of checks.
    'security/admin/audit-integrity',
    'security/admin/audit-integrity/checks',
    // The automatic backups (security): how they stand, their runs as a super list, and its file.
    'security/admin/backups/status',
    'security/admin/backups',
    'security/admin/backups/export',
    // The role catalogue (identity), read again by the role editor after a stale save.
    'identity/admin/roles',
    // The Market's orders (ordering), read-only: the list; one order is read by the page server.
    'ordering/admin/orders',
    // The export of the order list as a CSV file (ordering): the list's own filter.
    'ordering/admin/orders/export',
    // The Market's shipments (ordering, Sales > Shipments), read-only: the list (query: the tab,
    // search, filters and paging; see QUERY_KEYS).
    'ordering/admin/shipments',
    // The export of the Shipments list as a CSV or XLSX file (ordering): the list's own filter,
    // the visible columns, the chosen ids and the zone (see QUERY_KEYS).
    'ordering/admin/shipments/export',
    // The Market's delivery costs (ordering, Fulfilment > Deliveries), read-only: the list
    // (query: the tab, search, filters and paging; see QUERY_KEYS) and its export.
    'ordering/admin/delivery-costs',
    'ordering/admin/delivery-costs/export',
    // The Market's refunds (ordering, Sales > Refunds), read-only: the list (query: the tab,
    // search, filters and paging; see QUERY_KEYS).
    'ordering/admin/refunds',
    // The export of the Refunds list as a CSV or XLSX file (ordering): the list's own filter,
    // the visible columns, the chosen ids and the zone (see QUERY_KEYS).
    'ordering/admin/refunds/export',
    // The Market's order confirmations and credit notes (ordering, Sales > Invoices), read-only:
    // the list (query: the kind, search, issued dates and paging; see QUERY_KEYS).
    'ordering/admin/documents',
    // The export of the Invoices list (order confirmations or credit notes, by `kind`) as a CSV or
    // XLSX file (ordering): the list's own filter, the visible columns, the chosen ids and the zone.
    'ordering/admin/documents/export',
    // The Market's buyer assistant settings, read again after another admin saved first.
    'assistant/admin/settings',
    // The Market's seller assistant settings, read again after another admin saved first.
    'assistant/admin/seller-settings',
    // How the buyer assistant is doing (assistant, Insights tab), read-only (query: `from`, `to`,
    // `page`, `pageSize`; see QUERY_KEYS).
    'assistant/admin/insights',
    // The Market's support email, read again after another admin saved first.
    'notifications/admin/support-contact',
    // The topbar bell (in-app notifications package 3): the list (query: `show`, `before`) and
    // the unread count with the newest unread notice.
    'notifications/admin/notices',
    'notifications/admin/notices/unread-count',
    // The fleet-selection models, the active model per method and the fleets (shipping), read
    // again after a save.
    'shipping/admin/fleet-selection',
    // The Fleet board of the Shipments page (shipping), read-only (query: `range`).
    'shipping/admin/fleet-board',
    // The storefront slide library (storefront), read-only: the list (query: `state`, `position`);
    // one slide is read by the page server.
    'storefront/admin/slides',
    // The storefront popups super list (storefront; query: `view`, `q`, `kind`, `endsFrom`,
    // `endsTo`, `sort`, `direction`, `page`, `pageSize`, `paging`), the tabs' counts and the
    // export as a file. Fixed paths, so `counts` and `export` are never read as a popup id: the
    // popup route reads a UUID only (see ALLOWED_WITH_ID).
    'storefront/admin/popups',
    'storefront/admin/popups/counts',
    // The popups of a span of days and where they overlap (query: `from`, `to`).
    'storefront/admin/popups/calendar',
    'storefront/admin/popups/export',
    // The offers a popup may advertise, for the editor's picker (query: `q`, `offer`: a key like
    // `first-order` or `promotion:<id>`).
    'storefront/admin/popups/offers',
    // The pictures of the slide library, newest first (storefront; query: `before`, a picture id;
    // key storefront.slide.read): the popup editor's library window.
    'storefront/admin/slide-images',
    // The popup settings of the Market, read again after another admin saved first (storefront).
    'storefront/admin/popup-settings',
    // The mega menus of the Market (storefront, at most 30), and the pages of the buyer site a link
    // may go to (query: `q`, `page`, `pageSize`, `use`, or `ids`: refs like `site-page:offers`).
    'storefront/admin/mega-menus',
    'storefront/admin/link-pages',
    // The switch, the default menu and the published menus; and which pages a menu was given
    // (query: `menuId`, a menu or `none`, or `targets`: refs like `category:<id>`).
    'storefront/admin/mega-menu-settings',
    'storefront/admin/mega-menu-settings/pages',
    // The sliders of the Market (storefront, at most 100); the super list (query: `view`, `q`,
    // `kind`, `used`, `changes`, `sort`, `direction`, `page`, `pageSize`, `paging`), the tabs'
    // counts, the export as a file and the 30-day Schedule (slider PR 3.1). Fixed paths: never read
    // as a slider id (that route reads a UUID only).
    'storefront/admin/sliders',
    'storefront/admin/sliders/list',
    'storefront/admin/sliders/counts',
    'storefront/admin/sliders/export',
    'storefront/admin/sliders/schedule',
    // Every slide of the sliders by name, for the picker of a campaign (marketing plan PR 4.2).
    'storefront/admin/sliders/slide-choices',
    // The buyer site's two fixed menus (storefront, CMS › Menus): both, each menu with its draft
    // and versions, and the pages a link of theirs may go to (query as link-pages; the route asks
    // their edit key, storefront.navigation.edit).
    'storefront/admin/site-menus',
    'storefront/admin/site-menus/left',
    'storefront/admin/site-menus/browse',
    'storefront/admin/site-menus/link-pages',
    // The storefront showcases super list (storefront; query: `view`, `q`, `content`, `layout`,
    // `used`, `sort`, `direction`, `page`, `pageSize`, `paging`), the tabs' counts and the export as
    // a file. Fixed paths, so `counts` and `export` are never read as a showcase id (that route
    // reads a UUID only).
    'storefront/admin/showcases',
    'storefront/admin/showcases/counts',
    'storefront/admin/showcases/export',
    // How often showcases were shown and clicked per UTC day (engagement; query: `ids`, `from`,
    // `to`; key storefront.showcase.read): the list's Views and Clicks and the Performance card.
    'engagement/admin/showcase-stats',
    // How often sliders' slides were shown and clicked per UTC day and width class (engagement;
    // query: `ids`, `from`, `to`; key storefront.slide.read): the list's columns and the Performance
    // tab.
    'engagement/admin/slider-stats',
    // How often popups were shown, used and closed per UTC day and width class (engagement; query:
    // `ids`, `from`, `to`; key storefront.popup.read): a popup's Performance card.
    'engagement/admin/popup-stats',
    // How often each module of one page was shown and clicked per UTC day (engagement; query:
    // `page`, `from`, `to`; key storefront.page.stats): the page editor's module rows.
    'engagement/admin/block-stats',
    // The saved order of the live slides of one position (storefront), read-only (query:
    // `position`, `scope`, `scopeId`). A fixed path, so `order` is never read as a slide id: the
    // slide route reads a UUID only, and one slide is read by the page server.
    'storefront/admin/slides/order',
    // The storefront pages (storefront), read-only: the list, and the templates and modules the
    // new-page form offers. One page is read by the page server.
    'storefront/admin/pages',
    // The Pages super list (storefront; query: `view`, `q`, `kind`, `template`, `draft`,
    // `updatedFrom`, `updatedTo`, `sort`, `direction`, `page`, `pageSize`, `paging`), the tabs'
    // counts and the export as a file. Fixed paths, so `list`, `counts` and `export` are never
    // read as a page key.
    'storefront/admin/pages/list',
    'storefront/admin/pages/counts',
    'storefront/admin/pages/export',
    'storefront/admin/catalogue',
    // The programs, plans and benefits a page's plan modules may name (storefront.page.read).
    'storefront/admin/plan-programs',
    // The saved page layouts "New page" lists (storefront.page.read; page editor PR 3.1).
    'storefront/admin/page-layouts',
    // The Market's wallet switch, and the admin credit requests (query: `status`, `cursor`, `limit`).
    'wallet/admin/settings',
    // The Market's tax rates and their versions (tax), read again after a change.
    'tax/admin/rate-versions',
    // The tax adviser's answers, read again after a change (tax; protected key).
    'tax/admin/adviser-answers',
    // Mondapac's own GST registration on that page, read again after a change (tax; protected key).
    'tax/admin/own-registrations',
    // The Tax settings page (settings) and the three counts of its readiness list (catalog, sellers).
    'settings/admin/tax',
    // The law and tax rules (settings), read again after a change (protected key).
    'settings/admin/law-rules',
    'catalog/admin/category-tax/readiness',
    'catalog/admin/product-tax-differences/readiness',
    // The tax categories "Correct tax" offers (protected key `catalog.tax-category.override`).
    'catalog/admin/product-tax-corrections/options',
    'sellers/admin/tax/readiness',
    // The caps on seller refunds (ordering): the Market default, and one seller's (query: `sellerId`).
    'ordering/admin/refund-limits',
    // Seller membership plans (memberships, M1): the plans with what they give and the open
    // overrides, read again after a stale save. One seller's membership is read by its id below.
    'memberships/admin/plans',
    'memberships/admin/overrides',
    // The Members list and the newest bulk changes (memberships, membership PR 1.2; protected key
    // memberships.member.view).
    'memberships/admin/members',
    'memberships/admin/members/bulk-moves',
    // Two versions of a plan side by side (query: `a`, `b`).
    'memberships/admin/versions/compare',
    // The Market's ship-to retention (ordering): whether and when delivery addresses are deleted.
    'ordering/admin/ship-to-retention',
    // How long a new order waits for its card payment (ordering).
    'ordering/admin/payment-window',
    // The courier invoices (shipping; the Invoices tab of Delivery costs) and their export.
    'shipping/admin/courier-invoices',
    'shipping/admin/courier-invoices/export',
    // The admin credit requests (wallet; the Credit requests super list), read-only list (query:
    // `view`, `status`, `q`, the filters, `sort`, `direction`, `page`, `pageSize`, or `cursor` and
    // `limit`). The export of the list as a file: the chosen ids or the list's own query.
    'wallet/admin/credit-requests',
    'wallet/admin/credit-requests/export',
    // The three figures above that list (wallet), no query.
    'wallet/admin/credit-summary',
    // The settlements and take-backs of store credit that wait for a second admin (wallet), oldest first, no query.
    'wallet/admin/settlements/waiting',
    // The payment dispute cases (commission-payouts; the Disputes super list), read-only list
    // (query: `view` or the older `filter`, `status`, `money`, `q`, `search`, the filters, `sort`,
    // `direction`, `page`, `pageSize`, or `cursor` and `limit`); one case is read by the page
    // server and again after a decision. The export of the list as a file: the chosen ids or the
    // list's own query.
    'commission-payouts/admin/disputes',
    // Won, lost and the money lost of a period, and the admins who can own a case (accounting 3.1).
    'commission-payouts/admin/dispute-totals',
    'commission-payouts/admin/dispute-owners',
    // The commission of the Market, read again after a change (commission-payouts; protected key).
    'commission-payouts/admin/market-commission',
    'commission-payouts/admin/category-differences',
    'commission-payouts/admin/disputes/export',
    // The Market-wide Ledger page (accounting plan 2.3).
    'commission-payouts/admin/ledger',
    'commission-payouts/admin/ledger/export',
    // The money checks (commission-payouts, accounting 1.4): what each said last, the differences
    // they found as a super list (query: `view`, `check`, `q`, `search`, `sellerId`, `from`, `to`,
    // `sort`, `direction`, `page`, `pageSize`, or `cursor` and `limit`) and its export as a file.
    'commission-payouts/admin/money-checks',
    'commission-payouts/admin/money-checks/differences',
    'commission-payouts/admin/money-checks/differences/export',
    // The Stripe events that were not applied (payments, accounting 1.5) as a super list (query:
    // `view`, `kind`, `q`, `from`, `to`, `sort`, `direction`, `page`, `pageSize`, or `cursor` and
    // `limit`) and its export as a file. One event has a Stripe id: see PAGE_ROUTES.
    'payments/admin/stripe-events',
    'payments/admin/stripe-events/export',
    // The held prices as a super list (pricing; query: `view`, `kind`, `change`, `q`, `sellerId`,
    // `from`, `to`, `minAmount`, `maxAmount`, `sort`, `direction`, `paging`, `page`, `pageSize`) and
    // its export as a file (the chosen ids or the list's own query). The decisions are POSTs below.
    'pricing/admin/price-holds/list',
    'pricing/admin/price-holds/export',
    // The sellers that need a look as a super list (sellers; query: `view`, `metric`, `q`,
    // `sellerId`, `minScore`, `maxScore`, `sort`, `direction`, `paging`, `page`, `pageSize`) and its
    // export as a file (the chosen ids or the list's own query).
    'sellers/admin/health-queue/list',
    'sellers/admin/health-queue/export',
    // Sellers' business activity change requests as a super list (sellers, business activities v2
    // phase 3; query: `view`, `q`, `activityId`, `sellerId`, `from`, `to`, `sort`, `direction`,
    // `paging`, `page`, `pageSize`), how many are open (Requests (n)) and the list as a file.
    'sellers/admin/activity-requests',
    'sellers/admin/activity-requests/count',
    'sellers/admin/activity-requests/export',
    // The open issuer requests as a super list (certification; query: `view`, `type`, `q`,
    // `sellerId`, `from`, `to`, `sort`, `direction`, `paging`, `page`, `pageSize`) and its export
    // as a file (the chosen ids or the list's own query). One request is read by its page server.
    'certification/admin/issuer-requests/list',
    'certification/admin/issuer-requests/export',
    // The certificate review queue as a super list (certification; query: `view`, `kind`, `type`,
    // `q`, `sellerId`, `from`, `to`, `sort`, `direction`, `paging`, `page`, `pageSize`) and its
    // export as a file (the chosen ids or the list's own query). One certificate is read by its
    // page server.
    'certification/admin/seller-certificates/list',
    'certification/admin/seller-certificates/export',
    // The buyer-review moderation queue (reviews), read-only list (query: `tab`, `cursor`,
    // `limit`); one review is read by its dialog and again after an action.
    'reviews/admin/moderation',
    // The moderation queue as a super list (reviews; query: `view`, `minRating`, `maxRating`,
    // `sellerId`, `reportReason`, `q`, `from`, `to`, `sort`, `direction`, `paging`, `page`,
    // `pageSize`) and its export as a file (the chosen ids or the list's own query).
    'reviews/admin/moderation/list',
    'reviews/admin/moderation/export',
    // The seller payouts (commission-payouts, package 6d; the Payouts super list), read-only list
    // (query: `view`, `status`, `q`, `search`, the filters, `sort`, `direction`, `page`,
    // `pageSize`, or `cursor` and `limit`); one payout is read by the page server and again by the
    // approve dialog. The export of the list as a file: the chosen ids or the list's own query.
    'commission-payouts/admin/payouts',
    // The Held money list (accounting PR 2.2) and the same rows as a file.
    'commission-payouts/admin/held-money',
    'commission-payouts/admin/held-money/export',
    'commission-payouts/admin/payouts/export',
    // The delivery settings of the Market (shipping), read again after a conflict.
    'shipping/admin/delivery-settings',
    // The dated limits of the Delivery rules page and their latest changes: the couriers' (shipping)
    // and the highest minimum order (sellers).
    'shipping/admin/delivery-limits',
    'shipping/admin/delivery-limits/history',
    'sellers/admin/minimum-order-limit',
    'sellers/admin/minimum-order-limit/history',
    // The dated limits of the Promotion rules page and their latest changes (promotions).
    'promotions/admin/limits',
    'promotions/admin/limits/history',
    'loyalty/admin/limits',
    'loyalty/admin/limits/history',
    // The service areas with their names (sellers, ADR-0041), read-only.
    'sellers/admin/service-areas',
    // The Seller sign-up and Delivery switches of every area with their counts, and the history
    // of area changes (sellers, ADR-0060 phase 2; query: `area`).
    'sellers/admin/service-areas/switches',
    'sellers/admin/service-areas/history',
    // The Market's buyer languages (languages, ADR-0057): the list. One language's history is
    // read by its code (LANGUAGE_ROUTES).
    'languages/admin/languages',
    // Every added language on the site and on both panels, with its state and the checks left
    // (languages, ADR-0068), and the accounts limited to some languages (manage key).
    'languages/admin/language-surfaces',
    'languages/admin/translator-scopes',
    // The keys of one language, one row per key (languages, phase 5; query: `language`, `area`,
    // `search`, `pageSize`): a showcase's Translations window reads its own texts with it.
    'languages/admin/translations',
    // The translator's file (languages, translation plan 0.6): the parts it can be made for with
    // their text counts, and the file of one part (query: `language`, `kind`, `area`, `part`).
    'languages/admin/translations/file-parts',
    // The AI drafts of the panels that a person approves together: their areas, and a sample of one.
    'languages/admin/translations/ai-draft-parts',
    'languages/admin/translations/ai-draft-sample',
    'languages/admin/translations/export',
    // The Translations super list of one language (languages, build phase 7; query: `language`,
    // `view`, `q`, `area`, `status`, `claim`, `placeholders`, `sort`, `direction`, `paging`,
    // `page`, `pageSize`), the counts of its views and its export as a file (the chosen row ids
    // or the list's own query).
    'languages/admin/translation-list',
    'languages/admin/translation-list/languages',
    'languages/admin/translation-list/counts',
    'languages/admin/translation-list/export',
    // The blocked words super list of one language (settings, build phase 3; query: `language`,
    // `view`, `q`, `category`, `source`, `sort`, `direction`, `paging`, `page`, `pageSize`), the
    // counts of its views, the categories and the export as a file.
    'settings/admin/content/blocked-words',
    'settings/admin/content/blocked-words/counts',
    'settings/admin/content/blocked-words/categories',
    'settings/admin/content/blocked-words/export',
    // The product form's certificates card (certification): what the form's dialog offers (types
    // with their issuers). The certificates of one product and one certificate are read by id below.
    'certification/admin/product-certificates/options',
    // The marketplace product list (catalog), read-only (query: `view`, `q`, the filters, `sort`,
    // `direction`, `page`, `pageSize`); and the public category tree, which names its filter.
    'catalog/admin/products',
    'catalog/categories',
    // What the platform product create form offers (catalog): the Market's types and languages.
    'catalog/admin/platform-products/options',
    // The category choices of the platform product form (catalog, categories C5a).
    'catalog/admin/platform-products/category-picker',
    // The export of the product list as a file (catalog): the chosen ids or the list's own query.
    'catalog/admin/products/export',
    // Import products (catalog): the CSV and XLSX templates and the admin's current import.
    'catalog/admin/platform-imports/template',
    'catalog/admin/platform-imports/current',
    // The saved views of the product list (catalog), read-only (query: `listKey`).
    'catalog/admin/saved-filters',
    // The saved views of the order list (ordering; query: `listKey`).
    'ordering/admin/saved-filters',
    // The saved views of the customer list (customers; query: `listKey`).
    'customers/admin/saved-filters',
    // The saved views of the admin Sales lists (lists; query: `listKey`, see QUERY_SHAPES).
    'lists/admin/saved-filters',
    // The customer groups (customers, phase 2a), at most 500 per Market.
    'customers/admin/groups',
    // The buyer account deletion setting, read again after a conflict, and the Account deletion
    // requests super list (customers; query: `view`, `status`, the filters, `sort`, `direction`,
    // `page`, `pageSize`, or `cursor` and `limit`) with its export as a file.
    'customers/admin/account-deletion-settings',
    'customers/admin/deletion-requests',
    'customers/admin/deletion-requests/export',
    // "View history" of a settings page (query: `after`, `limit`): when, who by display name and
    // which fields changed, from the audit log.
    'assistant/admin/settings/history',
    'assistant/admin/seller-settings/history',
    'notifications/admin/support-contact/history',
    'shipping/admin/delivery-settings/history',
    'shipping/admin/fleet-selection/history',
    'wallet/admin/settings/history',
    // The dated limits and times of the wallet, and their latest changes.
    'wallet/admin/limits',
    'wallet/admin/limits/history',
    // The promotions settings page (promotions): the Market switch, the first-order discount and
    // free delivery (its switch, amounts and service areas), read again after a save.
    'promotions/admin/settings',
    'promotions/admin/first-order',
    'promotions/admin/free-delivery',
    // Free delivery by area and by seller, each a super list with its tab counts and its file.
    'promotions/admin/free-delivery/areas',
    'promotions/admin/free-delivery/areas/counts',
    'promotions/admin/free-delivery/areas/export',
    'promotions/admin/free-delivery/sellers',
    'promotions/admin/free-delivery/sellers/counts',
    'promotions/admin/free-delivery/sellers/export',
    // The platform offers a slide may follow (slider PR 1.5): platform-owned, of the kinds a buyer
    // is told in one line, read only (query: `owner`, `type`, `limit`, shaped and strict).
    'promotions/admin/promotions',
    // The Promotions super list, its tab counts and its CSV or XLSX file (marketing plan PR 0.3).
    'promotions/admin/list',
    'promotions/admin/list/counts',
    'promotions/admin/list/export',
    // The Coupons super list, its tab counts and its file, the promotions a coupon can come from,
    // and the apology coupons: what one admin may still give and the ones that wait for a second
    // admin (marketing plan PR 1.4).
    'promotions/admin/coupons/list',
    'promotions/admin/coupons/list/counts',
    'promotions/admin/coupons/list/export',
    'promotions/admin/coupon-options',
    'promotions/admin/apology-coupons/options',
    'promotions/admin/apology-coupons/pending',
    'promotions/admin/gift-coupons/pending',
    // The buyer referral reward with its versions and the promotions its coupon can come from, and
    // the referrals with their tab counts and file (marketing plan PR 3.3).
    'promotions/admin/referral-program',
    'promotions/admin/referral-program/versions',
    'promotions/admin/referral-program/options',
    'promotions/admin/referrals',
    'promotions/admin/referrals/counts',
    'promotions/admin/referrals/export',
    // The points program: its rates, rewards and name, and its versions (loyalty, marketing plan PR 6.2).
    'loyalty/admin/program',
    // What shops pay for the extra points they give (PR 6.8; loyalty.program.view).
    'loyalty/admin/shop-points',
    'loyalty/admin/program/versions',
    // The members of the program and what is owed in points (marketing plan PR 6.6; protected key
    // loyalty.member.view for the members, loyalty.program.view for the report).
    'loyalty/admin/members',
    'loyalty/admin/liability',
    // The automatic emails to customers, their switches and counts (notifications, marketing plan
    // PR 5.4).
    'notifications/admin/automatic-emails',
    // The texts of the emails as a super list, the counts of its views and its file (notifications, email
    // texts plan PR 1.6). The same key sees all three; the API checks it.
    'notifications/admin/mail-texts',
    'notifications/admin/mail-texts/counts',
    'notifications/admin/mail-texts/export',
    // The review queue of seller promotions, its counts and its file (marketing plan PR 0.5).
    'promotions/admin/reviews/count',
    'promotions/admin/reviews/list',
    'promotions/admin/reviews/list/counts',
    'promotions/admin/reviews/list/export',
    // What the form of a promotion says before a save: the Market's limits (marketing plan PR 0.4).
    'promotions/admin/form-options',
    // The Campaigns super list, its tab counts and its file, what the form of a campaign needs and
    // the marketing year (marketing, marketing plan PR 4.1; platform and protected keys).
    'marketing/admin/campaign-list',
    'marketing/admin/campaign-list/counts',
    'marketing/admin/campaign-list/export',
    'marketing/admin/campaigns/form-options',
    // The campaigns that decide when popups, slides or showcases show, for their lists and editors
    // (marketing plan PR 4.2; query: `kind`, `ids`; the read key of the kind).
    'marketing/admin/content-campaigns',
    // The terms of the seller referral with their versions, and the referrals with their tab counts
    // and file (marketing plan PR 3.7; `marketing.seller-referral.view`).
    'marketing/admin/seller-referral-terms',
    'marketing/admin/seller-referral-list',
    'marketing/admin/seller-referral-list/counts',
    'marketing/admin/seller-referral-list/export',
    'marketing/admin/calendar',
    // The occasions of the Market with their days in one year.
    'marketing/admin/occasions',
    // The editable Market settings (settings; List paging), read again after a conflict.
    'settings/admin/market-settings',
    // The Market's monthly revenue target (settings; dashboards v2, phase 2): its version and
    // review flag, read when the dashboard's target dialog opens.
    'settings/admin/monthly-revenue-target',
    // The Blog posts super list of the Market (blog; query: `view`, `status`, the filters, `q`,
    // `sort`, `direction`, `page`, `pageSize`, or `cursor` and `limit`), read only, and its export
    // as a file.
    'blog/admin/posts',
    'blog/admin/posts/export',
    // The blog categories and tags the editor offers (blog), read only.
    'blog/admin/taxonomy',
    // The post editor's tag picker (blog upgrade PR 1.2; query: `q`, the picked `ids`): matches,
    // the tag named exactly, similar names and the picked tags, read only.
    'blog/admin/taxonomy/tags/pick',
    // The Blog Tags super list (blog upgrade PR 2.2; query: `q`, the chip `filter`, `visibility`,
    // `use`, `missing`, `sort`, `direction`, `page`, `pageSize`, `paging`) and its export as a file;
    // the similar names of a name typed in the panel, and what a merge would give (distinct posts).
    'blog/admin/taxonomy/tags',
    'blog/admin/taxonomy/tags/export',
    'blog/admin/taxonomy/tags/similar',
    'blog/admin/taxonomy/tags/merge-preview',
    // The blog media library, newest first (blog; query: `page`), read only.
    'blog/admin/media',
    // The brands (catalog; query: `status`, `search`, `afterId`, `limit`) and the brand merge
    // queue. One brand is not read by the panel: the list rows carry the version a change needs.
    'catalog/admin/brands',
    'catalog/admin/brands/merge-queue',
    // The languages a brand text may have, with names and direction (brands upgrade 3.2).
    'catalog/admin/brands/languages',
    // What an archive of these brands would leave without a brand (brands upgrade 2.5).
    'catalog/admin/brands/archive-impact',
    // Brand names sellers typed that match no brand (brands v2 phase 3; query: `view`,
    // `onlyFromSeveralSellers`, `q`, `sort`, `direction`, `page`, `pageSize`, `paging`) and their
    // export as a file.
    'catalog/admin/unlinked-brand-names',
    'catalog/admin/unlinked-brand-names/export',
    // The category tree and one category with its path and history (catalog), read-only.
    'catalog/admin/categories',
    // The export of the category tree as a file (catalog, categories C7a; query: `format`,
    // `status`, `q`).
    'catalog/admin/category-tree/export',
    // The business activities (catalog; query: `status`, `search`, `afterId`, `limit`).
    'catalog/admin/business-activities',
    // The category branches an activity may link, and what a set of them reaches (catalog; reads
    // only; query of reach: `categoryIds`, `activityId`).
    'catalog/admin/business-activities/category-tree',
    'catalog/admin/business-activities/reach',
    // The product tags (catalog topics; query: `status`, `group`, `q`, `search`, `afterId`, `limit`,
    // `page`, `pageSize`, `paging`, `sort`, `direction`).
    'catalog/admin/topics',
    // The Brand field of the platform product form (brands v2 phase 4; query: `search`, `limit`):
    // active brands and the brand the typed text would be linked to.
    'catalog/admin/brand-picker',
    // The attributes (catalog; query: `search`, `type`, `status`, `usedIn`, `missing`, `afterId`,
    // `limit`) and the feature sets (attribute families), read only (attributes package A1).
    'catalog/admin/attributes',
    'catalog/admin/feature-sets',
    // The value suggestions waiting for a decision (catalog, attributes A5).
    'catalog/admin/attribute-suggestions',
    // The sizes sellers asked for, waiting for a decision (catalog, variants V7).
    'catalog/admin/variant-requests',
    // The seller category proposals waiting for a decision (catalog, categories C9a; query:
    // `q`, `page`, `pageSize`, `paging`, `sort`, `direction`, `afterId`, `limit`).
    'catalog/admin/category-proposals',
    // The tag suggestions waiting for a decision (catalog topics, product tags T5; query: `q`,
    // `page`, `pageSize`, `paging`, `sort`, `direction`, `limit`).
    'catalog/admin/topic-suggestions',
    // The review queue: Offers waiting for their first publication and pending product revisions
    // (catalog; query: `kind`, `sellerId`, `firstPublication`, `hasImages`, `page`, `pageSize`,
    // `paging`, `sort`, `direction`).
    'catalog/admin/review-queue',
    // The review queue as a file (CSV or XLSX): `format` and the list's own filter. No `sort` or
    // `direction`: the file is oldest first, and the route refuses `direction`.
    'catalog/admin/review-queue/export',
    // The held edits of live Offers as a super list, as a file, and the active stops (catalog,
    // risk-based Offer approval slice 5). The category flags read lists the flagged categories.
    'catalog/admin/offer-changes',
    'catalog/admin/offer-changes/export',
    'catalog/admin/offer-review/stops',
    'catalog/admin/offer-review/category-flags',
    // Published Offers checked after they went live, as a super list and as a file (catalog,
    // risk-based Offer approval slice 6; codes and labels only, never the note).
    'catalog/admin/offer-post-reviews',
    'catalog/admin/offer-post-reviews/export',
    // The Diet review queue of food facts as a super list and as a file (catalog, diet and
    // allergen DA3; ids, codes and names only, never a food value or the note).
    'catalog/admin/diet-reviews',
    'catalog/admin/diet-reviews/export',
    // Requests to turn off Material waiting for a second administrator (attributes A2 part 3).
    'catalog/admin/attribute-relaxations',
    // Requests to archive a Material attribute waiting for a second administrator (attributes A8).
    'catalog/admin/attribute-archive-requests',
    // The variant types and the variants of live products, their issue counts and their export
    // (catalog, variants V6; query of the list: `q`, `typeCode`, `issue`, `after`, `limit`).
    'catalog/admin/variant-types',
    'catalog/admin/variants',
    'catalog/admin/variants/issue-counts',
    'catalog/admin/variants/export',
    // The marketplace's figures per Market day as a CSV or XLSX file (reporting; dashboard
    // Export; query: `period`, `from`, `to`, `format`; keys settlement.view, order.view and
    // reporting.marketplace-report.export, judged by the API).
    'reporting/admin/daily/export',
    // The delivery cost report and its file (reporting; query: `period`, `from`, `to`, and for the
    // file `breakdown` and `format`; key reporting.delivery-report.view, the file also
    // reporting.marketplace-report.export, judged by the API).
    'reporting/admin/delivery-report',
    'reporting/admin/delivery-report/export',
    // Analytics > Tax: Mondapac's own GST with the totals of the sellers' GST, and the file of the
    // first (reporting; query `period`, `from`, `to`, the file also `format`; keys
    // reporting.tax-report.view and reporting.tax-report.export, judged by the API).
    'reporting/admin/tax-report',
    'reporting/admin/tax-report/export',
    // The Deliveries list of the same page and its file (reporting; query: see QUERY_KEYS; key
    // ordering.order.view, the costs also shipping.carrier-delivery.view, judged by the API).
    'reporting/admin/deliveries',
    'reporting/admin/deliveries/export',
    // The Brands list as a file (CSV or XLSX): the list's own filter (`status`, `q`).
    'catalog/admin/brands/export',
    // The report of published products missing a required detail (catalog, attributes A4;
    // query: `sellerId`, `familyCode`, `afterId`, `limit`).
    'catalog/admin/reports/products-missing-details',
    'catalog/admin/reports/products-missing-details/export',
    // "Write with AI" (catalog, AIS-03): whether the writer is on for this admin, and the model
    // setup read by the Settings AI card (on/off kill switch, key set or not, model ids; never
    // the key). The AI settings (settings; keys settings.ai.view / settings.ai.manage).
    'catalog/admin/description-writer',
    'catalog/admin/description-writer/model-setup',
    'settings/admin/ai',
    // The AI Gateway page (settings; keys settings.ai-gateway.view / .manage): caps, switches,
    // emergency stop and the history of one of them (query `code`, `limit`).
    'settings/admin/ai-gateway',
    'settings/admin/ai-gateway/history',
    // The AI model choice (settings; same view key) and its history (query `code`, `limit`).
    'settings/admin/ai-models',
    'settings/admin/ai-models/history',
    // The AI evaluation runs of the Market (query `family`, `cursor`) and what a run of one model
    // would cost (query `provider`, `family`); one run is read by its UUID (see ALLOWED_WITH_ID).
    'settings/admin/ai-models/evaluations',
    'settings/admin/ai-models/evaluations/estimate',
    // The AI playground's ready samples (settings; same view key; no query).
    'settings/admin/ai-models/playground/samples',
    // The last 30 days of AI usage per model family and task type (settings; same view key; no
    // query): the scorecard and the change preview's monthly estimate (G5e). Numbers only.
    'settings/admin/ai-models/usage',
    // The in-house model (Mondapac Intelligence) settings and the in-house families each task type
    // may take now (settings; same view key; no query; G6e).
    'settings/admin/ai-models/in-house',
    // The Offer review policy (settings; keys settings.offer-review.view / .manage).
    'settings/admin/offer-review',
    // The Connections page and the changes of each service it knows (settings; keys
    // settings.connections.view / .manage).
    CONNECTIONS_PATH,
    // The switch of email through Amazon SES (settings; keys settings.connections.view / .manage).
    EMAIL_SENDING_PATH,
    // The switches of the couriers (settings; same keys).
    COURIERS_PATH,
    ...CONNECTION_SERVICES.map(({ code }) => connectionPath(code, 'history')),
    // The Buyer sign-in page (settings; keys settings.sign-in-methods.view / .manage).
    'settings/admin/sign-in-methods',
    // The Food data page (settings; keys settings.food-data.view / .manage).
    'settings/admin/food-data',
    // The Order acceptance settings (settings; keys settings.order-acceptance.view / .manage).
    'settings/admin/order-acceptance',
    // The Order alerts and Admin alerts settings (settings; keys settings.order-alerts.view /
    // .manage and settings.admin-alerts.view / .manage), each with its history.
    'settings/admin/order-alerts',
    'settings/admin/order-alerts/history',
    'settings/admin/admin-alerts',
    'settings/admin/admin-alerts/history',
    // The footer Social media settings (settings; keys settings.social-media.view / .manage).
    'settings/admin/social-media',
    // The Business details (settings; keys settings.business-details.view / .manage).
    'settings/admin/business-details',
    // The Seller sign-up switch (settings; keys settings.seller-sign-up.view / .manage).
    'settings/admin/seller-sign-up',
    // The storefront Product listings tab (settings; keys settings.storefront-listing.view / .manage).
    'settings/admin/storefront-listing',
    // The storefront Appearance logo (storefront; keys storefront.appearance.view / .manage).
    'storefront/admin/appearance/logo',
    // The storefront Appearance look: palettes, buyer choice, corners, text size.
    'storefront/admin/appearance/look',
    // The site search settings (storefront; keys storefront.search-settings.view / .manage).
    'storefront/admin/search-settings',
    // The storefront SEO tab (storefront; keys storefront.seo.view / .edit): the settings, their
    // history, and the site icon in use.
    'storefront/admin/seo',
    'storefront/admin/seo/history',
    'storefront/admin/seo-images/site-icon',
    // Whether the Offer review emergency stop is on (settings; any admin, the banner).
    'settings/admin/offer-review/emergency-stop',
    // The Market's photo cutout switch (catalog; any admin, the red banner; the page asks
    // catalog.photo-cutout.manage).
    'catalog/admin/photo-studio/cutout',
    // The Market's photo studio settings (catalog; key catalog.photo-cutout.manage; phase 3a).
    'catalog/admin/photo-studio/settings',
    // Re-process all: the photos waiting for the current studio settings and the rough time
    // (catalog; key catalog.photo-cutout.manage; phase 3b).
    'catalog/admin/photo-studio/reprocess',
    // The buyer reviews settings page (settings; key settings.reviews.view, protected): every
    // setting with its version, and the history of one of them (query: `code`, `limit`).
    'settings/admin/reviews',
    'settings/admin/reviews/history',
    // The Market's reviews blocked words (settings; key settings.reviews.view; no query).
    'settings/admin/reviews/blocked-words',
  ]),
  // The Market's support email (notifications): a body of one field, set by an admin.
  PUT: new Set([
    // The name of the points (loyalty, marketing plan PR 6.2).
    'loyalty/admin/program/name',
    // That price, with a fresh two-step code (PR 6.8; loyalty.program.publish).
    'loyalty/admin/shop-points',
    // The amount owed from which the pages warn (PR 6.6; loyalty.program.publish).
    'loyalty/admin/liability/alert',
    // One automatic email to customers switched on (asks a fresh two-step code) or off, with the
    // version seen (notifications, marketing plan PR 5.4). A closed list, each path spelled out.
    'notifications/admin/automatic-emails/welcome',
    'notifications/admin/automatic-emails/coupon-ending',
    'notifications/admin/automatic-emails/win-back',
    // When each one goes out: asks a two-step code for exactly this change.
    'notifications/admin/automatic-emails/welcome/times',
    'notifications/admin/automatic-emails/coupon-ending/times',
    'notifications/admin/automatic-emails/win-back/times',
    // The mega menu's switch and default menu, and the menu of a page (storefront; protected key
    // storefront.mega-menu.publish). Both act at once.
    'storefront/admin/mega-menu-settings',
    'storefront/admin/mega-menu-settings/pages',
    // The order of the admin's own saved views of one list (lists): a closed body, `listKey` and
    // `ids`. A fixed path, so `order` is never read as a filter id.
    'lists/admin/saved-filters/order',
    // The review policy (system-requests): one area at a time, and the review period; each
    // behind a fresh two-step code. The area is a closed list, so each path is spelled out.
    'system-requests/admin/review-policy/areas/people',
    'system-requests/admin/review-policy/areas/money',
    'system-requests/admin/review-policy/areas/delivery',
    'system-requests/admin/review-policy/areas/catalogue',
    'system-requests/admin/review-policy/areas/certification',
    'system-requests/admin/review-policy/areas/marketplace',
    'system-requests/admin/review-policy/areas/content',
    'system-requests/admin/review-policy/review-due-days',
    // The rule for new certificate types (certification; key certification.type.edit), behind a
    // fresh two-step code.
    'certification/admin/type-approval-rule',
    // A site menu's draft saved as a whole (storefront; editor key; the larger document body).
    // The older navigation form is gone: both menus have their own editor (Menus PR 3.2).
    'storefront/admin/site-menus/left/draft',
    'storefront/admin/site-menus/browse/draft',
    'notifications/admin/support-contact',
    // The signed-in admin's own display name (profile).
    'identity/admin/profile/display-name',
    // The signed-in admin's own time zone and language (profile).
    'identity/admin/profile/preferences',
    // The Market's buyer assistant settings (assistant): every field with `expectedVersion`.
    'assistant/admin/settings',
    // The Market's seller assistant settings: every field with `expectedVersion`, and a reason
    // when the change switches it off (seller assistant phase 0).
    'assistant/admin/seller-settings',
    // Fleet selection (shipping): the whole page in one batch (the active model per delivery
    // method and the reliability per fleet), with `expectedVersion`.
    'shipping/admin/fleet-selection',
    // The order of the live slides of one position (storefront). A fixed path, so `order` is never
    // read as a slide id: the slide route below takes a UUID only.
    'storefront/admin/slides/order',
    // The Market's wallet switch (wallet), behind a fresh two-step code.
    'wallet/admin/settings',
    // The buyer reviews settings and their emergency stop (settings; protected key
    // settings.reviews.manage): closed bodies, each change asks a fresh two-step code.
    'settings/admin/reviews',
    'settings/admin/reviews/emergency-stop',
    // The delivery settings of the Market (shipping): the whole set, with `expectedVersion`.
    'shipping/admin/delivery-settings',
    // The buyer account deletion setting (customers), behind a fresh two-step code.
    'customers/admin/account-deletion-settings',
    // One editable Market setting (settings): code, value and `expectedVersion`.
    // The plain settings of the Tax settings page (protected key).
    'settings/admin/tax',
    'settings/admin/market-settings',
    // The Market's monthly revenue target (settings): `{target, expectedVersion, note?}`;
    // refused in an acting-as session (judged by the API).
    'settings/admin/monthly-revenue-target',
    // One AI setting (settings): code, value and `expectedVersion`; protected key
    // `settings.ai.manage`, so it may ask a fresh two-step code.
    'settings/admin/ai',
    // AI Gateway writes (settings; protected key settings.ai-gateway.manage, so each may ask a
    // fresh two-step code): caps, the emergency stop and the capability switches.
    'settings/admin/ai-gateway/limits',
    'settings/admin/ai-gateway/emergency-stop',
    'settings/admin/ai-gateway/capabilities',
    // The model lists, saver models and saver threshold (settings; protected key
    // settings.ai-models.manage; every change asks a fresh two-step code).
    'settings/admin/ai-models',
    // The in-house model settings (settings; protected key settings.ai-models.manage; the API asks a
    // fresh two-step code for a change that sends more to the in-house model).
    'settings/admin/ai-models/in-house',
    // The Offer review policy (settings): every changed setting with its `expectedVersion`, all
    // or nothing.
    'settings/admin/offer-review',
    // The Order acceptance settings (settings): every changed setting with its `expectedVersion`,
    // all or nothing; protected key settings.order-acceptance.manage, every change asks a fresh
    // two-step code.
    'settings/admin/order-acceptance',
    // The Order alerts and Admin alerts settings (settings): every changed setting with its
    // `expectedVersion`, all or nothing; protected keys settings.order-alerts.manage and
    // settings.admin-alerts.manage.
    'settings/admin/order-alerts',
    'settings/admin/admin-alerts',
    // The footer Social media settings (settings): every changed setting with its
    // `expectedVersion`, all or nothing; protected key settings.social-media.manage.
    'settings/admin/social-media',
    // The Business details (settings): every changed field with its `expectedVersion`, all or
    // nothing; protected key settings.business-details.manage.
    'settings/admin/business-details',
    // The Seller sign-up switch (settings; keys settings.seller-sign-up.view / .manage).
    'settings/admin/seller-sign-up',
    // The switch of email through Amazon SES; a fresh two-step code (key settings.connections.manage).
    EMAIL_SENDING_PATH,
    // The switches of the couriers; a fresh two-step code each time (same key).
    COURIERS_PATH,
    // The storefront Product listings tab (settings): every changed setting with its
    // `expectedVersion`, all or nothing; protected key settings.storefront-listing.manage.
    'settings/admin/storefront-listing',
    // The Buyer sign-in page (settings): every changed switch with its `expectedVersion`;
    // protected key settings.sign-in-methods.manage, a fresh two-step code each save.
    'settings/admin/sign-in-methods',
    // The Food data page (settings): every changed setting with its `expectedVersion`,
    // all or nothing; protected key settings.food-data.manage, a fresh two-step code each save.
    'settings/admin/food-data',
    // The storefront Appearance logo (storefront): the slots, the footer switch, the alt text and
    // `expectedVersion`.
    'storefront/admin/appearance/logo',
    'storefront/admin/appearance/look',
    // The site search settings (storefront): the whole document and `expectedVersion`; protected
    // key storefront.search-settings.manage.
    'storefront/admin/search-settings',
    // The rest after a closed popup and the cart rule (storefront; key storefront.popup.approve).
    'storefront/admin/popup-settings',
    // The storefront SEO settings and the chosen site icon (storefront; key storefront.seo.edit).
    'storefront/admin/seo',
    'storefront/admin/seo-images/site-icon',
    // Indexing and the other protected SEO fields (storefront; protected key storefront.seo.manage):
    // it asks a fresh two-step code.
    'storefront/admin/seo/protected',
    // The footer's draft, saved as a whole (storefront; key storefront.footer.edit).
    'storefront/admin/footer/draft',
    // The Offer review emergency stop (settings): value, `expectedVersion` and a required note;
    // protected key `settings.offer-review.emergency-stop`, so it may ask a fresh two-step code.
    'settings/admin/offer-review/emergency-stop',
    // The photo cutout switch (catalog): mode, daily cap and `expectedVersion`; protected key
    // `catalog.photo-cutout.manage`, and anything but switching off asks a fresh two-step code.
    'catalog/admin/photo-studio/cutout',
    // The photo studio settings (catalog; phase 3a): on, background, fill, shadow, retouch and
    // `expectedVersion`; anything but switching the studio off asks a fresh two-step code.
    'catalog/admin/photo-studio/settings',
    // The Market default cap on seller refunds (ordering); `ordering.refund-limits.manage` is
    // protected, so it may ask a fresh two-step code.
    'ordering/admin/refund-limits',
    // The Market's ship-to retention (ordering); `ordering.ship-to-retention.manage` is
    // protected, so it may ask a fresh two-step code.
    'ordering/admin/ship-to-retention',
    // How long a new order waits for its card payment (ordering): asks a two-step code for exactly
    // this change.
    'ordering/admin/payment-window',
    // The promotions Market switch and the first-order discount (promotions); a monthly budget
    // above the Market threshold asks a fresh two-step code.
    'promotions/admin/settings',
    'promotions/admin/first-order',
    // Free delivery as one set of changes (promotions); platform money, so turning it on, another
    // way to earn it or any lower amount asks a fresh two-step code.
    'promotions/admin/free-delivery',
  ]),
  DELETE: new Set([]),
  POST: new Set([
    // Email sending: a test to the admin's own address (protected key settings.connections.manage), and
    // one blocked address looked up or released (protected key notifications.mail-block.manage).
    EMAIL_TEST_PATH,
    BLOCKED_ADDRESS_PATH,
    RELEASE_ADDRESS_PATH,
    // A key of an outside service (settings; protected key settings.connections.manage): tested,
    // entered as a draft, brought back, taken away, its account confirmed. Each change but the test and the draft asks for a
    // fresh two-step code; a draft is put in force by its id (see ALLOWED_WITH_ID).
    ...CONNECTION_SERVICES.flatMap(({ code }) =>
      (['test', 'drafts', 'restore', 'remove', 'leaked', 'confirm'] as const).map((action) =>
        connectionPath(code, action),
      ),
    ),
    // A new platform promotion, and a cart to try one on before it is saved (marketing plan PR 0.4).
    // A budget above the Market limit asks a fresh two-step code.
    'promotions/admin/promotions',
    'promotions/admin/preview-quote',
    // Own free-delivery amounts set, cleared or removed for many areas or sellers at once; a lower
    // amount anywhere asks a fresh two-step code.
    'promotions/admin/free-delivery/areas/bulk',
    'promotions/admin/free-delivery/sellers/bulk',
    // An apology coupon for a paid order (marketing plan PR 1.4); above a limit it waits for a
    // second admin.
    'promotions/admin/apology-coupons',
    // The cost check of the buyer referral reward, its next version (asks a fresh two-step code)
    // and stopping new invites (marketing plan PR 3.3).
    'promotions/admin/referral-program/preview',
    'promotions/admin/referral-program/publish',
    'promotions/admin/referral-program/turn-off',
    // The next version of the seller referral terms (asks a fresh two-step code) and the cost check
    // before it (marketing plan PR 3.7).
    'marketing/admin/seller-referral-terms',
    'marketing/admin/seller-referral-terms/preview',
    // The next version of the points program: its check, publishing it and taking back one that waits
    // to start (both ask a fresh two-step code; marketing plan PR 6.2).
    'loyalty/admin/program/preview',
    'loyalty/admin/program/publish',
    'loyalty/admin/program/cancel',
    // Another amount of one of those limits (promotions, shipping, sellers): asks a two-step code for
    // this change.
    'loyalty/admin/limits',
    'promotions/admin/limits',
    'shipping/admin/delivery-limits',
    'sellers/admin/minimum-order-limit',
    // The file of the members (PR 6.6; loyalty.member.export, a fresh two-step code).
    'loyalty/admin/members/export',
    // A new marketing campaign, always a draft (marketing plan PR 4.1).
    'marketing/admin/campaigns',
    // A new occasion of the Market.
    'marketing/admin/occasions',
    // Re-process all (catalog; phase 3b): `expectedVersion`; protected key
    // `catalog.photo-cutout.manage`, and a press that queues photos asks a fresh two-step code.
    'catalog/admin/photo-studio/reprocess',
    // Check a photo (catalog; photo studio 3g): a picture as base64, so the body cap of this path
    // is the larger image one; key catalog.photo-cutout.manage; a read, nothing is stored.
    'catalog/admin/photo-studio/check-photo',
    // Words added to the reviews blocked words (settings; protected key settings.reviews.manage):
    // a closed body, language and words; each add asks a fresh two-step code.
    'settings/admin/reviews/blocked-words',
    // The blocked words page (settings, build phase 3): add, check or run an XLSX import, remove,
    // move to a category, test a text, make a category. Keys and step-up are judged by the API.
    'settings/admin/content/blocked-words',
    'settings/admin/content/blocked-words/test',
    // Scan existing content (phase 6): reads only, one page of one source per call.
    'settings/admin/content/blocked-words/scan',
    'settings/admin/content/blocked-words/import/check',
    'settings/admin/content/blocked-words/import',
    'settings/admin/content/blocked-words/remove',
    'settings/admin/content/blocked-words/move',
    'settings/admin/content/blocked-words/categories',
    // An override for one seller (memberships, M1; protected key memberships.plan.manage, a fresh
    // two-step code). What a plan gives is published by the plan builder below.
    'memberships/admin/overrides',
    // Records of the audit log as a file (security, Audit log PR 1.4; protected key
    // security.audit-log.export, with a fresh two-step code).
    'security/admin/audit-log/export',
    // Check now, and the checks as a file (security, Audit log PR 2.2; protected key
    // security.audit-integrity.run, and for the file a fresh two-step code).
    'security/admin/audit-integrity/checks',
    'security/admin/audit-integrity/checks/export',
    // The Members list as a file, and a level for many buyers: what it would do, then the change
    // (memberships, membership PR 1.2; protected keys memberships.member.export and .grant, each
    // with a fresh two-step code; the preview asks none).
    'memberships/admin/members/export',
    'memberships/admin/members/bulk-move/preview',
    'memberships/admin/members/bulk-move',
    // A new membership program, off and without members (memberships, plan builder; protected key
    // memberships.plan.draft).
    'memberships/admin/programs',
    // A restore of an earlier AI Gateway setting (settings; protected key
    // settings.ai-gateway.manage; every restore asks a fresh two-step code).
    'settings/admin/ai-gateway/revert',
    'settings/admin/ai-models/revert',
    // Start an AI evaluation run of a model (settings; protected key settings.ai-models.manage;
    // every start asks a fresh two-step code). Cancel is by run id (ALLOWED_WITH_ID).
    'settings/admin/ai-models/evaluations',
    // One playground run: ids only, no two-step code (settings; protected key
    // settings.ai-models.manage; 20 runs per admin per Market day).
    'settings/admin/ai-models/playground',
    // Approve several low-risk system requests: by ids, or every one a list filter matches.
    'system-requests/admin/requests/bulk-approve',
    'system-requests/admin/requests/bulk-approve-matching',
    // A site menu's saved draft published (storefront.navigation.approve, protected), and an
    // earlier published version copied into its draft (editor key): the API judges the keys.
    'storefront/admin/site-menus/left/publish',
    'storefront/admin/site-menus/left/restore',
    'storefront/admin/site-menus/browse/publish',
    'storefront/admin/site-menus/browse/restore',
    // The footer's draft published, and an earlier version copied into it (storefront; protected key
    // storefront.footer.publish): the API judges the key.
    'storefront/admin/footer/publish',
    'storefront/admin/footer/restore',
    // How many published texts a proposed claim term list matches (catalog; key
    // certification.type.edit); a count, nothing is stored.
    'catalog/admin/claim-terms/impact-count',
    // A new certificate type, as a proposal another admin approves (certification; key
    // certification.type.edit).
    'certification/admin/types',
    // A description draft from the "Write with AI" modal (catalog, AIS-03); only the draft's
    // fingerprints are kept with the platform product (review provenance), never the text.
    'catalog/admin/description-writer/drafts',
    // "Email sellers" from the Missing details report: the picked product ids, 'dryRun' for the
    // preview (catalog, attributes A4-4).
    'catalog/admin/reports/products-missing-details/email-sellers',
    // The signed-in admin's other sessions are ended; this one stays (profile).
    'identity/admin/profile/sessions/sign-out-others',
    'identity/admin/sign-in',
    'identity/admin/second-factor',
    'identity/admin/sign-out',
    'identity/admin/invitations',
    'identity/admin/password-reset-email',
    'identity/admin/reset-password',
    // The signed-in admin's own password; the body carries a code from the app.
    'identity/admin/change-password',
    // The signed-in admin moves their own authenticator to a new device: a code from the current
    // app starts it, a code from the new one completes it (the session continues with a new
    // cookie, which the relay passes on).
    'identity/admin/second-factor/replacement',
    'identity/admin/second-factor/replacement/confirm',
    // Set up two-step verification again after a reset, from the mailed link: the link's token and
    // the password, then the challenge and the app's first code. No session is opened.
    'identity/admin/second-factor/enrolment',
    'identity/admin/second-factor/enrolment/confirm',
    'identity/admin/invitation/enrolment',
    'identity/admin/invitation/accept',
    'identity/admin/roles',
    // A read with the address in the body, so it stays out of URLs and logs (slice 8d).
    'identity/admin/customers/lookup',
    // A read with the search term in the body, so a POST (sellers design 7.8).
    'sellers/admin/list',
    // The Sellers super list (list 15) and its export as a file (CSV or XLSX): a POST each, so the
    // search term stays in the body (body: `view`, `kind`, `outsideArea`, `areaCode`, `ownRate`, `q`,
    // `sort`, `direction`, `paging`, `page`, `pageSize`; the export: `format`, `columns`, `ids` or
    // the list's selector). The API checks the closed body; up to 200 ids fit the 16 KB cap.
    'sellers/admin/sellers/list',
    'sellers/admin/sellers/export',
    // The same list and file by the filters of the seller map (dashboard, ADR-0074): the body also
    // holds `map`, whose postcode is never in a URL.
    'dashboard/admin/seller-map/sellers/list',
    'dashboard/admin/seller-map/sellers/export',
    // The figures of one level of the seller map, and the sellers of one postcode, which is never in
    // a URL (dashboard, ADR-0074).
    'dashboard/admin/seller-map/totals',
    'dashboard/admin/seller-map/postcode',
    // How far the postcodes of a service area are from a seller, and the list of them with its file:
    // a search and the ticked postcodes are in the body.
    'dashboard/admin/seller-map/coverage',
    'dashboard/admin/seller-map/postcodes/list',
    'dashboard/admin/seller-map/postcodes/export',
    // The GST of each seller, and its file: a searched store name is in the body, never in a URL
    // (reporting; key reporting.tax-report-sellers.view).
    'reporting/admin/tax-report/sellers/list',
    'reporting/admin/tax-report/sellers/export',
    // The names of one service area, set or restored (sellers, ADR-0041).
    'sellers/admin/service-areas/names',
    // A new service area (step-up), and the Add/Edit area form's Check, which writes nothing
    // (sellers, ADR-0060 phase 3).
    'sellers/admin/service-areas',
    'sellers/admin/service-areas/check',
    // Add a language to the Market as a Draft (languages, ADR-0057); every other change of a
    // language is by its code (PAGE_ROUTES).
    'languages/admin/languages',
    // One translation saved, and a sensitive one approved by a second person (languages, phase 5).
    'languages/admin/translations/save',
    'languages/admin/translations/approve',
    // The AI drafts of one panel area, after a sample (languages, translation plan 2.1).
    'languages/admin/translations/approve-ai-drafts',
    'languages/admin/translations/human-reviewed',
    // The translator's file that comes back: `dryRun` answers what it would do (languages, 0.6).
    'languages/admin/translations/import',
    // Start a staff preview of a language on the buyer site (languages, phase 8): the answer holds
    // a one-time address, so it is never cached.
    'languages/admin/preview',
    'notifications/admin/notices/read-all',
    // Tests of up to ten emails to the admin's own address: the body names emails, never an address.
    'notifications/admin/mail-texts/test',
    // The emergency return: every edited email back on its default at once (step-up).
    'notifications/admin/mail-texts/return-all',
    // A new blog category or tag (blog).
    'blog/admin/taxonomy/categories',
    'blog/admin/taxonomy/tags',
    // A tag created from the post editor by any writer (blog upgrade PR 1.2, john Q2): the name only.
    'blog/admin/taxonomy/tags/inline',
    // The Tags page's batches (blog upgrade PR 2.2): Hide or Show, Merge into one, Delete the ones
    // no post ever used (the answer names the skipped ones).
    'blog/admin/taxonomy/tags/hidden',
    'blog/admin/taxonomy/tags/merge',
    'blog/admin/taxonomy/tags/delete',
    // The new order of one level of blog categories (a category from another level moves there),
    // and a merge of categories into one (blog upgrade PR 2.1).
    'blog/admin/taxonomy/categories/reorder',
    'blog/admin/taxonomy/categories/merge',
    // Upload a picture to the blog media library (blog): a base64 picture, so the body cap of this
    // path is the larger image one.
    'blog/admin/media',
    // A new fleet-selection model (shipping).
    'shipping/admin/fleet-selection/models',
    // The columns of a fleet's invoice file, for the mapping step (shipping): the file as base64.
    'shipping/admin/courier-invoices/file-columns',
    // A fleet's invoice, added with its file and mapping (shipping): the same larger body.
    'shipping/admin/courier-invoices',
    // A draft of the tax rates and what is done with one (tax; protected key), and "Try an amount".
    'tax/admin/rate-versions',
    'tax/admin/rate-versions/try',
    // An answer of the tax adviser, prepared, and its letter (a larger body) (tax; protected key).
    'tax/admin/adviser-answers',
    'tax/admin/adviser-letters',
    // A change of Mondapac's own GST registration, prepared (tax; protected key).
    'tax/admin/own-registrations',
    // Propose another value for a tax control (settings; protected key, with a reason).
    'settings/admin/tax/proposals',
    // A change of the Market's commission: what it does, and scheduling it with a two-step code.
    'commission-payouts/admin/market-commission/preview',
    'commission-payouts/admin/market-commission/versions',
    'commission-payouts/admin/category-differences/preview',
    'commission-payouts/admin/category-differences/versions',
    // A change of a law and tax rule: what it does, and scheduling it with a two-step code.
    'settings/admin/law-rules/preview',
    'settings/admin/law-rules/versions',
    // Its legal hold, or the end of one, with a two-step code of its own.
    'settings/admin/law-rules/holds',
    'settings/admin/law-rules/proposals',
    // One base64 picture for a site logo slot (storefront Appearance): the body cap of this path
    // is the larger image one.
    'storefront/admin/appearance/logo/images',
    // A restore of an older SEO version, and one base64 picture each for the SEO share image and
    // the site icon (storefront; key storefront.seo.edit); the picture routes take the large body.
    'storefront/admin/seo/restore',
    'storefront/admin/seo-images/share',
    'storefront/admin/seo-images/site-icon',
    // One picture of the slide library as base64 (storefront; key storefront.slide.edit). A page
    // module names the result by its id (page editor 2.4); the body cap is the larger image one.
    'storefront/admin/slide-images',
    // A new storefront slide, as a draft (storefront).
    'storefront/admin/slides',
    // A new storefront popup, as a draft (storefront).
    'storefront/admin/popups',
    // A one-time preview link of a popup version, or of the form as it stands (popup upgrade 2.3).
    // The API judges the key; nothing is saved, and the answer is no-store.
    'storefront/admin/popups/preview',
    // The popups of the buyer site off (key storefront.popup.pause) and on again (.approve).
    'storefront/admin/popup-settings/turn-off',
    'storefront/admin/popup-settings/turn-on',
    // A new slider: empty, a copy, or from a slider file of another Market (storefront).
    'storefront/admin/sliders',
    // A new mega menu: empty, from the category tree, or a copy (storefront).
    'storefront/admin/mega-menus',
    // A new showcase, as a draft (storefront), and the Preview of an unsaved showcase (search).
    'storefront/admin/showcases',
    'search/admin/showcase-preview',
    // A new storefront page from a template, as a draft (storefront).
    'storefront/admin/pages',
    // Admin store credit (wallet), behind a fresh two-step code.
    'wallet/admin/credits',
    // Another value for a limit or time of the wallet; the code opens this one change only.
    'wallet/admin/limits',
    // A fresh two-step code for one admin action (identity).
    'identity/admin/step-up/verify',
    // A new blog post, as a draft (blog).
    'blog/admin/posts',
    // A new brand (catalog), and keeping a group of the merge queue apart.
    'catalog/admin/brands',
    // Approve, turn down, archive, merge or set the origin of up to 50 brands at once.
    'catalog/admin/brands/bulk',
    // One base64 logo or header picture for the brand page (catalog, brands v2 phase 2): the body
    // cap of this path is the larger image one.
    'catalog/admin/brands/images',
    'catalog/admin/brands/merge-queue/dismiss',
    // Link a typed brand name to a live brand (adds the spellings as aliases, links the products),
    // or ignore up to 200 names / stop ignoring them (brands v2 phase 3).
    'catalog/admin/unlinked-brand-names/link',
    'catalog/admin/unlinked-brand-names/ignore',
    // A new business activity (catalog), and Activate, Deactivate or Delete up to 50 of them (the
    // last two ask a fresh two-step code: catalog.business-activity.retire).
    'catalog/admin/business-activities',
    'catalog/admin/business-activities/bulk/activate',
    'catalog/admin/business-activities/bulk/deactivate',
    'catalog/admin/business-activities/bulk/delete',
    // A new product tag (catalog topics).
    'catalog/admin/topics',
    // A new platform category, as a hidden one (catalog, categories C3).
    'catalog/admin/categories',
    // The category tree import (catalog, categories C7a): check a file, then apply it. Both carry
    // the file as base64 and take the larger upload cap.
    'catalog/admin/category-tree/import/dry-run',
    'catalog/admin/category-tree/import/apply',
    // Add an attribute as a draft (catalog, attributes package A2).
    'catalog/admin/attributes',
    // Add an attribute set, from scratch or as a copy; it may wait for a second admin's approval
    // (catalog, attributes A4).
    'catalog/admin/feature-sets',
    // The Bulk action menu of the product list (catalog): Activate, Deactivate and Delete over
    // the chosen products (at most 200 ids) or the whole filter; the body is capped at 16 KB.
    'catalog/admin/products/bulk',
    // Accept that products differ from their category's tax, and take that back (at most 200 ids).
    'catalog/admin/product-tax-differences/accept',
    'catalog/admin/product-tax-differences/reopen',
    // Prepare a tax correction of at most 200 sellers' products; its confirmation is by id below.
    'catalog/admin/product-tax-corrections',
    // Import products (catalog): the checked file, as base64 in a JSON body (the one path with a
    // larger body cap, see UPLOAD_PATH).
    'catalog/admin/platform-imports',
    // A new platform product, as a draft (catalog): the body names the type only.
    'catalog/admin/platform-products',
    // Save the product list's current view as a tab (catalog): a closed body, for me or everyone.
    'catalog/admin/saved-filters',
    // A new manufacturer certificate, as a draft (certification): the body names the type only.
    'certification/admin/product-certificates',
    // A new issuer, as Proposed (certification issuer registry).
    'certification/admin/issuers',
    // Save the order list's current view as a tab (ordering): a closed body, for me or everyone.
    'ordering/admin/saved-filters',
    // The customer list (customers): a read with the search term in the body, so a POST; its
    // saved views; and the export (CSV or XLSX of the list's columns, behind a fresh two-step code).
    'customers/admin/list',
    'customers/admin/saved-filters',
    'customers/admin/export',
    // The suspicious attributions list (customers, phase 4a): list, "select all matching" ids, the
    // reject or restore decision (at most 100 ids), and the export behind a fresh two-step code.
    'customers/admin/seller-attributions/list',
    'customers/admin/seller-attributions/list/ids',
    'customers/admin/seller-attributions/decide',
    'customers/admin/seller-attributions/export',
    // Save the current view of a Sales list as a tab (lists): a closed body, for me or everyone.
    'lists/admin/saved-filters',
    // Make a customer group (customers, phase 2a), and how many customers meet some conditions
    // before they are saved (marketing plan PR 5.2).
    'customers/admin/groups',
    'customers/admin/groups/preview',
  ]),
};

/**
 * Paths with one resource id (`:id`, a UUID), by method. Still exact: each segment must match
 * the template, and the id must be a UUID, so no other path shape reaches the API.
 */
const ALLOWED_WITH_ID: Readonly<Record<string, readonly string[]>> = {
  POST: [
    // Entered values of an outside service put in force (settings; see the POST paths above).
    `${CONNECTIONS_PATH}/drafts/:id/apply`,
    // The unique codes of a promotion, answered once as a CSV file; platform money above the Market
    // limit asks a fresh two-step code (promotions, marketing plan PR 0.4).
    'promotions/admin/promotions/:id/batch-codes',
    // A promotion taken off carts, and put back (promotions, marketing plan PR 0.3).
    'promotions/admin/promotions/:id/pause',
    'promotions/admin/promotions/:id/resume',
    // One customer's coupon given and taken back, and an apology above a limit decided by a second
    // admin; approving asks a fresh two-step code (promotions, marketing plan PR 1.4).
    'promotions/admin/promotions/:id/coupons',
    'promotions/admin/coupons/:id/cancel',
    'promotions/admin/apology-coupons/:id/approve',
    'promotions/admin/apology-coupons/:id/decline',
    'promotions/admin/gift-coupons/:id/approve',
    'promotions/admin/gift-coupons/:id/decline',
    // A platform promotion above the limit for one buyer, decided by a second admin.
    'promotions/admin/promotion-approvals/:id/approve',
    'promotions/admin/promotion-approvals/:id/decline',
    // A buyer referral that waits for a person: compared again, released or refused, and a refused
    // one opened again with a fresh two-step code (promotions, marketing plan PR 3.3).
    'promotions/admin/referrals/:id/check',
    'promotions/admin/referrals/:id/release',
    'promotions/admin/referrals/:id/refuse',
    'promotions/admin/referrals/:id/reopen',
    // A seller referral approved, or closed with a reason, with the version seen (marketing,
    // marketing plan PR 3.7).
    'marketing/admin/seller-referrals/:id/decision',
    // A campaign planned (a large budget asks a fresh two-step code), taken back to a draft or
    // ended now, each with the version seen (marketing, marketing plan PR 4.1).
    'marketing/admin/campaigns/:id/schedule',
    'marketing/admin/campaigns/:id/unschedule',
    'marketing/admin/campaigns/:id/end',
    'marketing/admin/campaigns/:id/links',
    'marketing/admin/campaigns/:id/partners',
    // The emails of a campaign: written, counted, tried on the admin's own address, scheduled and
    // approved with a fresh two-step code, taken back or stopped (marketing plan PR 5.3).
    'marketing/admin/campaigns/:id/emails',
    'marketing/admin/campaign-emails/:id/count',
    'marketing/admin/campaign-emails/:id/sample',
    'marketing/admin/campaign-emails/:id/schedule',
    'marketing/admin/campaign-emails/:id/unschedule',
    'marketing/admin/campaign-emails/:id/approve',
    'marketing/admin/campaign-emails/:id/stop',
    // Categories opened for one seller outside its business activities, with a reason and an
    // optional end date (catalog, business activities v2 phase 4; two-step code).
    'catalog/admin/sellers/:id/category-exceptions',
    // A seller's business activity change request approved (two-step code) or turned down with a
    // reason, with the version seen (sellers, business activities v2 phase 3).
    'sellers/admin/activity-requests/:id/approve',
    'sellers/admin/activity-requests/:id/turn-down',
    // A business activity made inactive (its sellers move; two-step code) or active again.
    'catalog/admin/business-activities/:id/deactivate',
    'catalog/admin/business-activities/:id/activate',
    // A seller put on a plan (two-step code) and an override ended early (no code; it takes
    // access away) (memberships, M1; protected key memberships.plan.manage).
    'memberships/admin/sellers/:id/plan',
    'memberships/admin/overrides/:id/end',
    // A plan added to a program, as a draft (memberships, plan builder; protected key
    // memberships.plan.draft).
    'memberships/admin/programs/:id/plans',
    // One buyer: a plan until a date (two-step code), the club paused (no code) or started again
    // (code). A bulk change taken back, with a code (protected key memberships.member.grant).
    'memberships/admin/members/:id/grant',
    // Points given to one buyer or taken (loyalty, marketing plan PR 6.6; loyalty.points.correct, a
    // fresh two-step code).
    'loyalty/admin/members/:id/corrections',
    'memberships/admin/members/:id/pause',
    'memberships/admin/members/bulk-moves/:id/undo',
    // A program turned on or off, and a plan's draft published now or at a set time (protected key
    // memberships.plan.manage, a fresh two-step code); a schedule taken back before its start (no code).
    'memberships/admin/programs/:id/status',
    'memberships/admin/plans/:id/publish',
    'memberships/admin/plans/:id/schedule/cancel',
    // A published version made the draft again, and an estimate from assumed numbers (no code: neither
    // reaches a member).
    'memberships/admin/versions/:id/restore',
    'memberships/admin/plans/:id/estimate',
    // Acknowledge or resolve a security alert (security); the body carries the version seen.
    'security/admin/alerts/:id/acknowledge',
    'security/admin/alerts/:id/resolve',
    // Cancel a queued or running AI evaluation run (settings; protected key
    // settings.ai-models.manage); no body.
    'settings/admin/ai-models/evaluations/:id/cancel',
    // One system request (system-requests): a comment, and the three decisions.
    'system-requests/admin/requests/:id/comments',
    'system-requests/admin/requests/:id/approve',
    'system-requests/admin/requests/:id/reject',
    'system-requests/admin/requests/:id/withdraw',
    // One order (ordering, order detail decisions 1 and 3): cancel and refund the whole order,
    // refund one seller order, and write an internal note. The notes and the order are read by the
    // page server.
    'ordering/admin/orders/:id/cancel',
    'ordering/admin/orders/:id/seller-orders/:id/refunds',
    'ordering/admin/orders/:id/seller-orders/:id/pickup-code/reissue',
    'ordering/admin/orders/:id/seller-orders/:id/delivery-check',
    'ordering/admin/orders/:id/seller-orders/:id/delivery-rebook',
    // One courier invoice (shipping): decide on its lines (chosen or by filter), confirm it (a fresh
    // two-step code), void it with a reason and enter its GST from the paper (each with a code when it
    // was confirmed). The API judges the keys.
    'shipping/admin/courier-invoices/:id/lines/decisions',
    'shipping/admin/courier-invoices/:id/confirm',
    'shipping/admin/courier-invoices/:id/void',
    'shipping/admin/courier-invoices/:id/gst',
    'ordering/admin/orders/:id/notes',
    // Review one seller certificate (certification): record a check or the scope, then decide.
    'certification/admin/seller-certificates/:id/checks',
    'certification/admin/seller-certificates/:id/scope',
    // The reviewer's confirmation with the issuer (certification), on the submission read.
    'certification/admin/seller-certificates/:id/issuer-confirmation',
    'certification/admin/seller-certificates/:id/approve',
    'certification/admin/seller-certificates/:id/request-changes',
    'certification/admin/seller-certificates/:id/decline',
    // Revoke an approved or expired certificate (certification; protected permission).
    'certification/admin/seller-certificates/:id/revoke',
    // Start, resume or discard one checked import (catalog).
    'catalog/admin/platform-imports/:id/start',
    'catalog/admin/platform-imports/:id/resume',
    'catalog/admin/platform-imports/:id/discard',
    // One picture of the photo step of a checked import (catalog, photo studio phase 3h).
    'catalog/admin/platform-imports/:id/photos',
    'identity/admin/accounts/:id/disable',
    'identity/admin/accounts/:id/enable',
    'identity/admin/accounts/:id/role',
    'identity/admin/accounts/:id/second-factor/reset',
    'identity/admin/customers/:id/disable',
    'identity/admin/customers/:id/enable',
    // The audit row of a customer page tab, written before the tab's data is read (customers).
    'customers/admin/customers/:id/tab-opened',
    // Customers phase 2a: a group's members (one or in bulk, by ids or the list's selector), a
    // customer's internal notes, and the activity timeline (a super list read in the body, and its
    // export behind a fresh two-step code).
    // One reviews blocked word removed (settings; protected key settings.reviews.manage; asks a
    // fresh two-step code).
    'settings/admin/reviews/blocked-words/:id/remove',
    // One blocked words category edited, archived or restored (settings; step-up).
    'settings/admin/content/blocked-words/categories/:id',
    'customers/admin/groups/:id/members/add',
    'customers/admin/groups/:id/members/remove',
    'customers/admin/customers/:id/notes',
    'customers/admin/customers/:id/activity',
    'customers/admin/customers/:id/activity/export',
    // Customers phase 2b, part A (Money tab): one customer's payments, disputes and refunds as
    // super lists read in the body, each with its export behind a fresh two-step code.
    'payments/admin/customers/:id/payments',
    'payments/admin/customers/:id/payments/export',
    'payments/admin/customers/:id/disputes',
    'payments/admin/customers/:id/disputes/export',
    'ordering/admin/customers/:id/refunds',
    'ordering/admin/customers/:id/refunds/export',
    // Customers phase 2b, part B (Account & security): the sign-ins super list (NO export route:
    // owner decision), the reveal of one sign-in's address or one delivery address (no body), sign
    // out everywhere, the password reset mail, and the consent history with its export.
    'customers/admin/customers/:id/sign-ins',
    'customers/admin/customers/:id/sign-ins/:id/reveal',
    'customers/admin/customers/:id/sessions/end',
    'customers/admin/customers/:id/password-reset',
    'customers/admin/customers/:id/addresses/:id/reveal',
    'customers/admin/customers/:id/consent-history',
    'customers/admin/customers/:id/consent-history/export',
    // A seller's customers as a super list (customers, phase 3): a POST, as the filters are JSON.
    'customers/admin/sellers/:id/customers/list',
    // Customers phase 2b, part C (Shopping and Reviews tabs): the super lists are read in the
    // body (filters, direction, page, pageSize, paging), each with its export behind a fresh
    // two-step code. Ids, counts and instants only; never a review's text or a search text.
    'customers/admin/customers/:id/saved-items',
    'customers/admin/customers/:id/saved-items/export',
    'customers/admin/customers/:id/cart-reminders',
    'customers/admin/customers/:id/cart-reminders/export',
    'customers/admin/customers/:id/cart-additions',
    'customers/admin/customers/:id/cart-additions/export',
    'customers/admin/customers/:id/assistant-conversations',
    'customers/admin/customers/:id/assistant-conversations/export',
    'customers/admin/customers/:id/reviews',
    'customers/admin/customers/:id/reviews/export',
    'customers/admin/customers/:id/seller-ratings',
    'customers/admin/customers/:id/seller-ratings/export',
    'customers/admin/customers/:id/helpful-votes',
    'customers/admin/customers/:id/helpful-votes/export',
    'customers/admin/customers/:id/review-reports',
    'customers/admin/customers/:id/review-reports/export',
    'identity/admin/invitations/:id/resend',
    'identity/admin/invitations/:id/revoke',
    'identity/admin/sellers/:id/invitations',
    'identity/admin/sellers/:id/second-factor/reset',
    // Open an approved seller's panel to look at it (identity SEL-08): the answer holds a secret.
    'identity/admin/sellers/:id/panel',
    // Suspend an approved seller with a reason, or lift a suspension (identity SEL-07).
    'identity/admin/sellers/:id/suspend',
    'identity/admin/sellers/:id/reinstate',
    // One more application for a seller past the limit (sellers R-7, seller sign-up PR 2.3b).
    'identity/admin/sellers/:id/allow-reapply',
    // Queue a recount of one seller's health (sellers, seller health package 5).
    'sellers/admin/:id/health/recalculate',
    // Ask the business register again for the seller's number (sellers, seller sign-up PR 2.1b).
    'sellers/admin/:id/register-check',
    // Delete the business name that came from the register (sellers, seller sign-up PR 2.2).
    'sellers/admin/:id/register-name/remove',
    // Remind the seller of an unfinished application (sellers, seller sign-up PR 4.1).
    'sellers/admin/:id/reminder',
    // The GST card of a seller (sellers, tax section PR 0.5): ask the register, send an evidence
    // file (a larger body), store a draft, then save it behind a two-step code for that draft.
    'sellers/admin/:id/tax-registration/check',
    'sellers/admin/:id/tax-registration/evidence',
    'sellers/admin/:id/tax-registration/drafts',
    'sellers/admin/:id/tax-registration/changes',
    // Turn down the seller's own report, with a reason from a closed list (PR 4.1).
    'sellers/admin/:id/tax-registration/report/turn-down',
    'sellers/admin/:id/review/approve',
    // Ask the seller to change named parts instead of deciding (sellers, seller sign-up PR 2.4b).
    'sellers/admin/:id/review/request-changes',
    'sellers/admin/:id/review/reject',
    // Approve or reject a seller's culture request (sellers, seller page v2 phase 8).
    'sellers/admin/:id/cultures/:id/decision',
    'pricing/admin/price-holds/:id/approve',
    'pricing/admin/price-holds/:id/reject',
    'catalog/admin/offers/:id/approve',
    'catalog/admin/offers/:id/request-changes',
    // Approve, send back or reject a held edit of a live Offer, with an optional (approve) or
    // required (the other two) note to the seller (catalog, risk-based Offer approval slice 5).
    'catalog/admin/offer-changes/:id/approve',
    'catalog/admin/offer-changes/:id/request-changes',
    'catalog/admin/offer-changes/:id/reject',
    // Close a post-publication review row, or take its Offer off sale with a reason, a misconduct
    // flag and a note (catalog, risk-based Offer approval slice 6); bulk approve up to 50 rows.
    'catalog/admin/offer-post-reviews/:id/approve',
    'catalog/admin/offer-post-reviews/:id/take-down',
    'catalog/admin/offer-post-reviews/bulk-approve',
    // Approve or reject the food facts of a Diet review row, or approve up to 50 (DA3).
    'catalog/admin/diet-reviews/:id/approve',
    'catalog/admin/diet-reviews/:id/reject',
    'catalog/admin/diet-reviews/bulk-approve',
    // Approve or send back a pending product version, naming the version seen (catalog, product
    // version review); take a photo down with a reason (cannot be undone).
    'catalog/admin/products/:id/revisions/:id/approve',
    'catalog/admin/products/:id/revisions/:id/request-changes',
    'catalog/admin/products/:id/images/:id/take-down',
    // Re-process one photo in the photo studio at today's settings (catalog, photo studio 3c).
    'catalog/admin/products/:id/images/:id/studio-reprocess',
    // Submit (publish) a platform product's working copy (catalog).
    'catalog/admin/platform-products/:id/submit',
    // Turn a Simple platform product into one with sizes, once (catalog, variants V9).
    'catalog/admin/platform-products/:id/add-sizes',
    // Discard a platform product that was never submitted (catalog).
    'catalog/admin/platform-products/:id/discard',
    // A manufacturer certificate (certification): add its document, then send it for review, each
    // with the record version read. Approve, reject, suspend and revoke are not reachable here.
    'certification/admin/product-certificates/:id/documents',
    'certification/admin/product-certificates/:id/submit',
    // Activate an issuer with the expert's approval, under the version read (certification).
    'certification/admin/issuers/:id/activate',
    // A certificate type (certification): stop new certificates, ask for reactivation, and a second
    // admin's answer to a waiting revision or reactivation. Each names the version read.
    'certification/admin/types/:id/deactivate',
    'certification/admin/types/:id/revisions',
    'certification/admin/types/:id/reactivation',
    'certification/admin/types/:id/relaxations/:id/approve',
    'certification/admin/types/:id/reactivations/:id/approve',
    'certification/admin/types/:id/creations/:id/approve',
    'certification/admin/types/:id/proposals/:id/reject',
    'certification/admin/types/:id/proposals/:id/withdraw',
    // A claim basis policy (certification): a new revision, and a second admin's answer to a
    // relaxing one, each under the version read. The relay refuses reads here.
    'certification/admin/claim-policies/:id/revisions',
    'certification/admin/claim-policies/:id/relaxations/:id/approve',
    'certification/admin/claim-policies/:id/proposals/:id/reject',
    'certification/admin/claim-policies/:id/proposals/:id/withdraw',
    // The rest of an issuer's life (certification): close to new, derecognise (names the number of
    // certificates the form showed), ask for reactivation, and a second admin's answer to it.
    'certification/admin/issuers/:id/close-to-new',
    'certification/admin/issuers/:id/derecognise',
    'certification/admin/issuers/:id/reactivation',
    'certification/admin/issuers/:id/reactivations/:id/approve',
    'certification/admin/issuers/:id/proposals/:id/reject',
    'certification/admin/issuers/:id/proposals/:id/withdraw',
    // The registered contacts of an issuer (certification): add one, take one out of use.
    'certification/admin/issuers/:id/contacts',
    'certification/admin/issuers/:id/contacts/:id/retire',
    // Answer one issuer request: issuer added or not accepted, under the version read (certification).
    'certification/admin/issuer-requests/:id/answer',
    // Add a photo to a platform product's library (catalog, P1): a base64 photo, so the body cap
    // of this path is the larger image one.
    'catalog/admin/platform-products/:id/images',
    // A brand (catalog): approve a seller's proposal, archive (also turns a proposal down), and
    // merge other brands into it.
    'catalog/admin/brands/:id/approve',
    'catalog/admin/brands/:id/archive',
    'catalog/admin/brands/:id/merge',
    // Bring an archived brand back, and undo one merge (brands upgrade 2.5).
    'catalog/admin/brands/:id/restore',
    'catalog/admin/brands/merges/:id/undo',
    // Publish or discard a draft attribute, with the version seen (catalog, attributes A2).
    'catalog/admin/attributes/:id/publish',
    'catalog/admin/attributes/:id/discard',
    // A platform category (catalog, categories C3): move up or down, hide, show, new URL name,
    // and discard a category that never went live. Each names the tree version the page read.
    'catalog/admin/categories/:id/reorder',
    'catalog/admin/categories/:id/hide',
    'catalog/admin/categories/:id/show',
    'catalog/admin/categories/:id/change-slug',
    'catalog/admin/categories/:id/discard',
    // Remove a category's image, with the category version seen (catalog, categories C3c).
    'catalog/admin/categories/:id/image/remove',
    // Remove a category's age rule for the whole Market or one region (catalog, core group phase 4).
    'catalog/admin/categories/:id/age-rules/remove',
    // Move, merge and archive a platform category (catalog, categories C4a: protected key
    // `catalog.category-tree.restructure`), each with the tree version and a reason note.
    'catalog/admin/categories/:id/move',
    // The tax rule of a category (catalog, tax section 1.3: protected key
    // `catalog.category-tax.manage`): a stored draft, then the change with a two-step code for it;
    // and the draft of a move that changes inherited tax.
    'catalog/admin/categories/:id/tax-rule/drafts',
    // Confirm a prepared tax correction, with a two-step code for it (tax section 1.6).
    'catalog/admin/product-tax-corrections/:id/confirm',
    'catalog/admin/categories/:id/tax-rule',
    'catalog/admin/categories/:id/move/tax-draft',
    'catalog/admin/categories/:id/merge',
    'catalog/admin/categories/:id/archive',
    // Move all the products of a category to another one (catalog, categories C5a: protected key
    // `catalog.category-tree.restructure` and `catalog.product.approve`; a job runs it).
    'catalog/admin/categories/:id/move-products',
    // Approve or reject a seller's category proposal with the version seen (catalog, categories
    // C9a: key `catalog.category-proposal.decide`, a prepared reason code on reject), and promote
    // or merge a seller's shelf (protected key `catalog.seller-category.promote-merge`).
    'catalog/admin/category-proposals/:id/approve',
    'catalog/admin/category-proposals/:id/reject',
    'catalog/admin/shelves/:id/promote',
    'catalog/admin/shelves/:id/merge',
    // Decide a seller's value suggestion with the version seen (catalog, attributes A5).
    'catalog/admin/attribute-suggestions/:id/approve',
    'catalog/admin/attribute-suggestions/:id/map',
    'catalog/admin/attribute-suggestions/:id/reject',
    // Decide a seller's size request with the version seen (catalog, variants V7).
    // Approve or reject up to 50 rows of a queue at once (each row is decided as the caller).
    'catalog/admin/variant-requests/bulk-decide',
    // Approve or turn down up to 50 business activity change requests (sellers; two-step code).
    'sellers/admin/activity-requests/bulk',
    'catalog/admin/topic-suggestions/bulk-decide',
    'catalog/admin/category-proposals/bulk-decide',
    'catalog/admin/review-queue/bulk-decide',
    'catalog/admin/variant-requests/:id/approve',
    'catalog/admin/variant-requests/:id/map',
    'catalog/admin/variant-requests/:id/decline',
    // Decide a seller's tag suggestion with the version seen (catalog topics, product tags T5).
    'catalog/admin/topic-suggestions/:id/approve',
    'catalog/admin/topic-suggestions/:id/map',
    'catalog/admin/topic-suggestions/:id/reject',
    // Ask to turn off Material on a published attribute, and confirm or withdraw such a request
    // (catalog, attributes A2 part 3: two administrators).
    'catalog/admin/attributes/:id/relaxation-requests',
    'catalog/admin/attribute-relaxations/:id/confirm',
    'catalog/admin/attribute-relaxations/:id/cancel',
    // Merge two values, archive an attribute, ask to archive a material one, and confirm such a
    // request (catalog, attributes A8: key `catalog.attribute.restructure`).
    'catalog/admin/attributes/:id/merge-values',
    'catalog/admin/attributes/:id/merge',
    'catalog/admin/attributes/:id/convert',
    'catalog/admin/attributes/:id/archive',
    'catalog/admin/attributes/:id/archive-requests',
    'catalog/admin/attribute-archive-requests/:id/confirm',
    'notifications/admin/notices/:id/read',
    // A storefront slide's approval side and its other changes (storefront): send the draft for
    // approval, approve it, pause, resume, archive, and copy an earlier version into the draft.
    'storefront/admin/slides/:id/submit',
    // Discard a draft of the tax rates, or schedule or cancel a version (tax): the last two ask for
    // a two-step code of that version.
    'tax/admin/rate-versions/:id/discard',
    'tax/admin/rate-versions/:id/schedule',
    'tax/admin/rate-versions/:id/cancel',
    // Approve a change of a limit as the second admin (promotions), or take one back before it starts,
    // each with a two-step code for it (promotions, shipping, sellers).
    'promotions/admin/limits/:id/approve',
    'promotions/admin/limits/:id/cancel',
    'loyalty/admin/limits/:id/approve',
    'loyalty/admin/limits/:id/cancel',
    'shipping/admin/delivery-limits/:id/cancel',
    'sellers/admin/minimum-order-limit/:id/cancel',
    // Discard a prepared answer of the tax adviser, or record or withdraw one (tax): the last two ask
    // for a two-step code of that answer.
    'tax/admin/adviser-answers/:id/discard',
    'tax/admin/adviser-answers/:id/record',
    'tax/admin/adviser-answers/:id/withdraw',
    // Discard a prepared change of Mondapac's own GST registration, record it, or withdraw the last one
    // (tax): the last two ask for a two-step code of that row.
    'tax/admin/own-registrations/:id/discard',
    'tax/admin/own-registrations/:id/record',
    'tax/admin/own-registrations/:id/withdraw',
    // Approve a proposed tax control with a two-step code for it, or withdraw it (settings).
    'settings/admin/tax/proposals/:id/approve',
    'settings/admin/tax/proposals/:id/withdraw',
    'settings/admin/law-rules/versions/:id/cancel',
    'settings/admin/law-rules/proposals/:id/approve',
    'settings/admin/law-rules/proposals/:id/withdraw',
    // Send a blog post's draft for review (blog); the backend's automatic checks may refuse.
    'blog/admin/posts/:id/submit',
    // Duplicate a blog post in this Market as a new draft, a full copy (blog upgrade 5.1).
    'blog/admin/posts/:id/duplicate',
    // A one-time preview link of one version of a post on the buyer site (blog upgrade 4.5): the
    // API mints it for a signed-in admin with blog.post.read; no-store either way.
    'blog/admin/posts/:id/preview',
    // A reviewer's two decisions on the version in review (blog): approve it (a self-approval asks
    // for a two-step code) or send it back with a note.
    'blog/admin/posts/:id/approve',
    'blog/admin/posts/:id/request-changes',
    // Publishing (blog): make the approved version live, take a post off the site, put it back,
    // archive it. Each is behind the server's own permission and two-step rules.
    'blog/admin/posts/:id/publish',
    'blog/admin/posts/:id/pause',
    'blog/admin/posts/:id/resume',
    'blog/admin/posts/:id/archive',
    // Undo the merge of a blog category, archive it and restore it (blog upgrade PR 2.1).
    'blog/admin/taxonomy/categories/:id/unmerge',
    'blog/admin/taxonomy/categories/:id/archive',
    'blog/admin/taxonomy/categories/:id/restore',
    // Undo the merge of a blog tag (blog upgrade PR 2.2).
    'blog/admin/taxonomy/tags/:id/unmerge',
    'storefront/admin/slides/:id/approve',
    'storefront/admin/slides/:id/pause',
    'storefront/admin/slides/:id/resume',
    'storefront/admin/slides/:id/archive',
    'storefront/admin/slides/:id/restore',
    // A storefront popup's approval side and its other changes (storefront): send the draft for
    // approval, approve it (a second admin), pause, resume and archive.
    'storefront/admin/popups/:id/submit',
    'storefront/admin/popups/:id/approve',
    'storefront/admin/popups/:id/pause',
    'storefront/admin/popups/:id/resume',
    'storefront/admin/popups/:id/archive',
    // A copy of a popup as a new draft, and an earlier version copied into the draft (3.5).
    'storefront/admin/popups/:id/duplicate',
    'storefront/admin/popups/:id/restore',
    // A slider's commands (storefront; keys storefront.slide.edit, pause and the protected publish):
    // send the saved draft for approval, publish it, copy a published version into it, archive,
    // pause and resume the whole slider, and switch one published slide. The API judges the key.
    'storefront/admin/sliders/:id/submit',
    'storefront/admin/sliders/:id/publish',
    'storefront/admin/sliders/:id/restore',
    'storefront/admin/sliders/:id/archive',
    'storefront/admin/sliders/:id/pause',
    'storefront/admin/sliders/:id/resume',
    // A one-time preview link of one of those pages with the slider's saved draft; no-store.
    'storefront/admin/sliders/:id/page-preview',
    'storefront/admin/sliders/:id/slides/:id/turn-on',
    'storefront/admin/sliders/:id/slides/:id/turn-off',
    // A mega menu's commands (storefront; protected key storefront.mega-menu.publish): publish the
    // saved draft, copy a published version into it, archive. The API judges the key.
    'storefront/admin/mega-menus/:id/publish',
    'storefront/admin/mega-menus/:id/restore',
    'storefront/admin/mega-menus/:id/archive',
    // A showcase's commands (storefront): publish the reviewed draft, pause, resume, archive and
    // copy it as a new draft.
    'storefront/admin/showcases/:id/publish',
    'storefront/admin/showcases/:id/pause',
    'storefront/admin/showcases/:id/resume',
    'storefront/admin/showcases/:id/archive',
    'storefront/admin/showcases/:id/duplicate',
    // Approve or reject another admin's credit request (wallet), behind a two-step code.
    'wallet/admin/credit-requests/:id/approve',
    'wallet/admin/credit-requests/:id/reject',
    // Take back a wrong credit that an admin gave (wallet), behind a code for that take-back.
    'wallet/admin/credit-requests/:id/take-back',
    // The same for cashback or an invite reward, by the wallet entry that gave it.
    'wallet/admin/promotion-credits/:id/take-back',
    // Settle a customer's store credit before the account is deleted (wallet), behind a two-step code.
    'wallet/admin/customers/:id/settlements',
    // A second admin's decision on a settlement above the caps, behind a code for that decision.
    'wallet/admin/settlements/:id/approve',
    'wallet/admin/settlements/:id/reject',
    // Approve or cancel a change of a limit of the wallet, behind a code for that change.
    'wallet/admin/limits/:id/approve',
    'wallet/admin/limits/:id/cancel',
    // Who bears a lost chargeback, per seller order (commission-payouts), behind a two-step code.
    'commission-payouts/admin/disputes/:id/seller-orders/:id/decision',
    // The work on a dispute case (accounting 3.1): an internal note, a seller's answer, a reminder
    // to a seller, and the evidence pack (its opening is recorded and counted).
    'commission-payouts/admin/disputes/:id/notes',
    'commission-payouts/admin/disputes/:id/seller-orders/:id/answer',
    'commission-payouts/admin/disputes/:id/seller-orders/:id/reminder',
    'commission-payouts/admin/disputes/:id/evidence-pack',
    // Cancel a change of the Market's commission before its start, behind a two-step code.
    'commission-payouts/admin/market-commission/versions/:id/cancel',
    'commission-payouts/admin/category-differences/versions/:id/cancel',
    // Close a difference of the money checks with a reason (commission-payouts), behind a two-step
    // code. It corrects no book and releases no hold.
    'commission-payouts/admin/money-checks/differences/:id/close',
    // Approve a seller payout that waits (commission-payouts), behind a two-step code; the body
    // echoes the transfer amount the admin saw.
    'commission-payouts/admin/payouts/:id/approve',
    // A change of one seller's payout terms (commission-payouts): what it does, scheduling it and
    // cancelling it before its start, the last two behind a two-step code.
    'commission-payouts/admin/sellers/:id/payout-terms/preview',
    'commission-payouts/admin/sellers/:id/payout-terms/versions',
    'commission-payouts/admin/sellers/:id/payout-terms/versions/:id/cancel',
    // The same for one seller's own commission rate, with its own permission and code.
    'commission-payouts/admin/sellers/:id/commission-rate/preview',
    'commission-payouts/admin/sellers/:id/commission-rate/versions',
    'commission-payouts/admin/sellers/:id/commission-rate/versions/:id/cancel',
    // Place a hold on a seller, and release one (commission-payouts), behind a two-step code.
    'commission-payouts/admin/sellers/:id/payout-holds',
    'commission-payouts/admin/payout-holds/:id/release',
    // Read one seller account at Stripe now, and ask for the one reminder of the day (payments).
    'payments/admin/connected-accounts/:id/check',
    'payments/admin/connected-accounts/:id/remind',
    // Close a seller's account at Stripe, behind a two-step code for this seller (payments).
    'payments/admin/connected-accounts/:id/close',
    // "This wasn't me" about a payout account change: for the owner, and settling it (payments); both
    // behind a two-step code for this change.
    'payments/admin/connected-accounts/:id/changes/:id/report',
    'payments/admin/connected-accounts/:id/changes/:id/resolve',
    // Delete a buyer's account for them, from a support ticket (customers), behind a two-step code.
    'customers/admin/buyers/:id/deletion-requests',
    // Publish, hide, restore or remove a buyer review, or dismiss its reports (reviews); all but
    // the dismissal are behind a two-step code.
    'reviews/admin/moderation/:id/publish',
    'reviews/admin/moderation/:id/hide',
    'reviews/admin/moderation/:id/restore',
    'reviews/admin/moderation/:id/remove',
    'reviews/admin/moderation/:id/dismiss-reports',
    // Take one photo off a buyer review (reviews v2 phase 6; review id, photo id), with a reason,
    // behind a two-step code.
    'reviews/admin/moderation/:id/photos/:id/remove',
  ],
  PUT: [
    // The admin who looks after a dispute case (accounting 3.1).
    'commission-payouts/admin/disputes/:id/owner',
    // A plan's draft saved as a whole at the version seen; it reaches no member (memberships, plan
    // builder; protected key memberships.plan.draft).
    'memberships/admin/plans/:id/draft',
    // A slider's draft saved as a whole, and its name for admins (storefront).
    'storefront/admin/sliders/:id/draft',
    'storefront/admin/sliders/:id/name',
    // A mega menu's draft saved as a whole, and its name for admins (storefront).
    'storefront/admin/mega-menus/:id/draft',
    'storefront/admin/mega-menus/:id/name',
    // A showcase's draft saved as a whole, and its window changed (storefront; the window needs
    // the publish key, the API judges both).
    'storefront/admin/showcases/:id',
    'storefront/admin/showcases/:id/window',
    // The total budget of a platform promotion; a large one asks a fresh two-step code.
    'promotions/admin/promotions/:id/budget',
    // The promotions of a campaign as a set, with the version seen (marketing plan PR 4.1), and
    // its landing pages, popups, slides and showcases (PR 4.2).
    'marketing/admin/campaigns/:id/promotions',
    'marketing/admin/campaigns/:id/content',
    // An admin approves or rejects a seller's promotion (marketing plan PR 0.5).
    'promotions/admin/reviews/:id',
    // Which version of a platform product's photo the shop shows (catalog, photo studio 1d).
    'catalog/admin/platform-products/:id/images/:id/studio-choice',
    // Force a product photo's Original and lock it, or lift the lock (catalog, photo studio 3c).
    'catalog/admin/products/:id/images/:id/original-forced',
    // Mark a product photo's quality warnings Looks fine, or undo it (catalog, photo studio 3d-2).
    'catalog/admin/products/:id/images/:id/looks-fine',
    // A seller's Offer review flags (sellers, SEL-25): `{on, reason, expectedVersion}`; Trusted
    // from start and the stop are protected, so they may ask a fresh two-step code.
    'sellers/admin/:id/offer-review/trusted',
    'sellers/admin/:id/offer-review/full-review',
    'sellers/admin/:id/offer-review/stop',
    // A category's "always review" and review stop flags (catalog); the stop is protected, and
    // so is "always review" (`catalog.category-review.change`).
    'catalog/admin/categories/:id/offer-review',
    'catalog/admin/categories/:id/offer-review-stop',
    // Change a feature set: names, groups and requirement levels, with the version read
    // (catalog, attributes A4).
    'catalog/admin/feature-sets/:id',
    // Set the feature set and filters of a category, with the version read (attributes A4).
    'catalog/admin/categories/:id/attribute-links',
    // Set or replace a category's image, with the category version seen (catalog, categories
    // C3c). A base64 picture: the body cap of this path is the larger image one.
    'catalog/admin/categories/:id/image',
    // Set a category's minimum buyer age for the whole Market or one region (catalog, core group
    // phase 4).
    'catalog/admin/categories/:id/age-rules',
    // Set or clear the allergens a food category starts its products from (diet and allergen
    // plan, DA3 part 5b).
    'catalog/admin/categories/:id/allergen-preset',
    // Set the ordered related products picked for a platform product's page (related products
    // phase 5).
    'catalog/admin/platform-products/:id/related-products',
    'identity/admin/roles/:id',
    // A saved view of the order list: its name and who can use it (ordering).
    // A saved view of the customer list (customers).
    'customers/admin/saved-filters/:id',
    'ordering/admin/saved-filters/:id',
    // A saved view of a Sales list: its name and who can use it (lists).
    'lists/admin/saved-filters/:id',
    // Rename, describe, archive or restore a manual customer group (customers, phase 2a), and
    // change a customer's display name (identity owns the write).
    'customers/admin/groups/:id',
    'customers/admin/customers/:id/display-name',
    // Ask to change a customer's sign-in email (customers, phase 2b): a closed `{ email }` body,
    // behind a fresh two-step code.
    'customers/admin/customers/:id/email',
    'sellers/admin/:id/review/manual-register-check',
    // Whether the seller may propose categories (sellers, SEL-26; categories C9-0).
    'sellers/admin/:id/category-proposals',
    // Whether the seller may use AI writing help (sellers, SEL-25), set; the page server reads it.
    'sellers/admin/:id/ai-access',
    // Whether the seller may write blog posts (sellers, blog), set; the page server reads it.
    'sellers/admin/:id/blog-access',
    // A seller's business activities (sellers), replaced with a reason behind a fresh two-step
    // code; the page server reads them.
    'sellers/admin/:id/business-activities',
    // The delivery methods the seller supports (shipping), set from the seller review page.
    'shipping/admin/sellers/:id/delivery-methods',
    // One seller's own cap on its refunds (ordering), set from the seller review page.
    'ordering/admin/refund-limits/sellers/:id',
    // A draft of the tax rates, changed by its id (tax).
    'tax/admin/rate-versions/:id',
    // A fleet-selection model edited by its id (shipping).
    'shipping/admin/fleet-selection/models/:id',
    // A storefront slide's whole draft (storefront).
    'storefront/admin/slides/:id',
    // A storefront popup's whole draft (storefront).
    'storefront/admin/popups/:id',
    // A blog category's names, page texts, address, parent, order, switch and cover (blog).
    'blog/admin/taxonomy/categories/:id',
    // The row switch "Shown on site" of a blog category, saved at once (blog upgrade PR 2.1).
    'blog/admin/taxonomy/categories/:id/shown',
    // A blog tag's names, descriptions and address (blog upgrade PR 2.2).
    'blog/admin/taxonomy/tags/:id',
    // A blog post's whole draft: the content and the address (blog).
    'blog/admin/posts/:id/draft',
    // Schedule the approved version, change the address of a published post, feature it (blog).
    'blog/admin/posts/:id/schedule',
    'blog/admin/posts/:id/slug',
    'blog/admin/posts/:id/featured',
    // The live status of a published blog event and its note for readers (blog).
    'blog/admin/posts/:id/event-status',
    // The whole content of a brand, with the version seen (catalog).
    'catalog/admin/brands/:id',
    // The whole list of a brand's other spellings, with the version seen (brands v2 phase 2).
    'catalog/admin/brands/:id/aliases',
    // The brand page's one save: content, translations, search texts, focus point and spellings
    // with one version (brands upgrade 3.1 and 3.2).
    'catalog/admin/brands/:id/page',
    // The whole content of a business activity, with the version seen (catalog).
    'catalog/admin/business-activities/:id',
    // The whole content of a product tag, with the version seen (catalog topics).
    'catalog/admin/topics/:id',
    // The whole content of an attribute, a new revision, with the version seen (attributes A2).
    'catalog/admin/attributes/:id',
    // How buyers choose a variant type, the whole settings with the version seen (variants V6).
    'catalog/admin/variant-types/:id/settings',
    // A saved view's name and who can use it (catalog).
    'catalog/admin/saved-filters/:id',
    // The working copy of a platform product, saved as a draft (catalog).
    'catalog/admin/platform-products/:id/draft',
    // The draft of a manufacturer certificate, with the record version read (certification).
    'certification/admin/product-certificates/:id/draft',
  ],
  // The details of one platform category (catalog, categories C3), with the version seen.
  PATCH: [
    'catalog/admin/categories/:id',
    // The terms of a campaign with the version seen (marketing plan PR 4.1).
    'marketing/admin/campaigns/:id',
    'marketing/admin/campaign-links/:id',
    'marketing/admin/campaign-partners/:id',
    'marketing/admin/campaign-emails/:id',
    // A platform promotion, its whole definition with the version seen (marketing plan PR 0.4).
    'promotions/admin/promotions/:id',
  ],
  DELETE: [
    // An evidence file no GST change uses (sellers, tax section PR 0.5); the admin's own upload.
    'sellers/admin/:id/tax-registration/evidence/:id',
    // A draft campaign; the version seen is in the query (marketing plan PR 4.1).
    'marketing/admin/campaigns/:id',
    'marketing/admin/campaign-links/:id',
    'marketing/admin/campaign-partners/:id',
    'marketing/admin/campaign-emails/:id',
    // One seller's extra category removed (catalog, business activities v2 phase 4; two-step code).
    'catalog/admin/sellers/:id/category-exceptions/:id',
    // A business activity no seller carries (catalog; two-step code).
    'catalog/admin/business-activities/:id',
    // One seller's own cap on its refunds (ordering); the version seen is in the query.
    'ordering/admin/refund-limits/sellers/:id',
    'identity/admin/roles/:id',
    // Remove a blog post's schedule; the version stays approved (blog).
    'blog/admin/posts/:id/schedule',
    // Cancel a pending buyer deletion request (customers), behind a two-step code.
    'customers/admin/deletion-requests/:id',
    // Cancel a customer's pending sign-in email change (customers, phase 2b), behind a two-step code.
    'customers/admin/customers/:id/email-change',
    // A saved view of the product list (catalog).
    'catalog/admin/saved-filters/:id',
    // Delete an unused photo of a platform product (catalog, P1).
    'catalog/admin/platform-products/:id/images/:id',
    // A blog category or tag that no post uses (blog).
    'blog/admin/taxonomy/categories/:id',
    'blog/admin/taxonomy/tags/:id',
    // A saved view of the customer list (customers).
    'customers/admin/saved-filters/:id',
    // A saved view of the order list (ordering).
    'ordering/admin/saved-filters/:id',
    // A saved view of a Sales list (lists); the list key is in the query.
    'lists/admin/saved-filters/:id',
  ],
  // The seller's commission rate and ledger, read from the seller review page.
  GET: [
    // Which email a stored text is of: a notice and a System request know only its id (notifications).
    'notifications/admin/mail-texts/by-text/:id',
    // The GST card's answer and one evidence file, an attachment the API audits (sellers).
    'sellers/admin/:id/tax-registration',
    'sellers/admin/:id/tax-registration/evidence/:id',
    // A letter of the tax adviser, an attachment the API audits (tax).
    'tax/admin/adviser-letters/:id',
    // One courier invoice, its lines and their export (shipping).
    'shipping/admin/courier-invoices/:id',
    'shipping/admin/courier-invoices/:id/lines',
    'shipping/admin/courier-invoices/:id/lines/export',
    // One storefront popup with its versions, read by the list's Preview (storefront).
    'storefront/admin/popups/:id',
    // The popups that compete with it, in buyers' order: the editor's Order card (PR 3.4).
    'storefront/admin/popups/:id/overlaps',
    // One blog tag, opened in the Tags panel from "Use Lamb instead" (blog upgrade PR 2.2).
    'blog/admin/taxonomy/tags/:id',
    // One slider with its draft, the state of its slides and its versions (storefront).
    'storefront/admin/sliders/:id',
    // The pages that hold it, for Preview page (keys storefront.slide.read and storefront.page.read).
    'storefront/admin/sliders/:id/pages',
    // One showcase with its draft, checks and pages (storefront), read again by the Publish dialog.
    'storefront/admin/showcases/:id',
    // One seller's extra categories, read again by the seller page card after a change (catalog,
    // business activities v2 phase 4).
    'catalog/admin/sellers/:id/category-exceptions',
    // One seller's membership: plan, what it gets now and its open overrides (memberships, M1),
    // read again by the seller page card after a change.
    'memberships/admin/sellers/:id',
    // One membership program with its plans and drafts, read again after a stale save
    // (memberships, plan builder).
    'memberships/admin/programs/:id',
    // One member with its plans and what gives them: the Club card of the customer page.
    'memberships/admin/members/:id',
    // One member of the points program with its ledger (loyalty, marketing plan PR 6.6).
    'loyalty/admin/members/:id',
    // What publishing a plan's draft would change, and the versions of the plan.
    'memberships/admin/plans/:id/publish-check',
    'memberships/admin/plans/:id/versions',
    // One AI evaluation run of the Market, with its capabilities and samples (settings).
    'settings/admin/ai-models/evaluations/:id',
    // One held edit of a live Offer with its live values, a seller's review standing and flags
    // (catalog and sellers, risk-based Offer approval slices 4 and 5).
    'catalog/admin/offer-changes/:id',
    // One post-publication review row, with its note for an admin holding the approve key (slice 6).
    'catalog/admin/offer-post-reviews/:id',
    // One Diet review row with the food facts it is about (the note for a decider only).
    'catalog/admin/diet-reviews/:id',
    'catalog/admin/sellers/:id/review-standing',
    'sellers/admin/:id/offer-review',
    // The review checklist of a seller's application and of a seller's first Offer, with the
    // ticks stored (business activities v2, phase 5).
    'sellers/admin/:id/review/checklist',
    'catalog/admin/offers/:id/review-checklist',
    // One system request with its values and its history (system-requests).
    'system-requests/admin/requests/:id',
    // One category with its path and history, and the impact of a change on its subtree
    // (catalog, read-only; the impact takes the `action`).
    'catalog/admin/categories/:id',
    'catalog/admin/categories/:id/impact',
    // The age rules of one category, its own and inherited (catalog, core group phase 4).
    'catalog/admin/categories/:id/age-rules',
    // The allergen preset of one category, its own and inherited (diet and allergen plan, DA3 5b).
    'catalog/admin/categories/:id/allergen-preset',
    // The tax rule of one category and its versions (catalog, tax section 1.3).
    'catalog/admin/categories/:id/tax-rule',
    'catalog/admin/categories/:id/tax-rule/history',
    // The state and counts of the jobs that move a category's products (catalog, categories C5a).
    'catalog/admin/categories/:id/move-products',
    // One seller's shelves, every status (catalog, categories C9a), read-only.
    'catalog/admin/sellers/:id/shelves',
    // One blog post with its working and live versions, and its automatic checks (blog).
    'blog/admin/posts/:id',
    'blog/admin/posts/:id/checks',
    // The writer's live "Before review" list: the same checks of the saved draft (blog).
    'blog/admin/posts/:id/draft-checks',
    // One platform product with its working copy, for the product form (catalog).
    'catalog/admin/platform-products/:id',
    // The related products picked for a platform product, for the form's card (related products
    // phase 5).
    'catalog/admin/platform-products/:id/related-products',
    // How many offers of other sellers go off sale if sizes are added (catalog, variants V9).
    'catalog/admin/platform-products/:id/add-sizes-impact',
    // The manufacturer certificates that name one product, one certificate, and its status history
    // (certification), read by the product form's certificates card.
    'certification/admin/product-certificates/for-product/:id',
    // The expert approval of one issuer (certification): an audited read, edit permission.
    'certification/admin/issuers/:id/expert-reference',
    'certification/admin/product-certificates/:id',
    'certification/admin/product-certificates/:id/history',
    // The full status history of one seller certificate (certification): an audited read that
    // needs the protected document view permission (query: `beforeId`, `limit`).
    'certification/admin/seller-certificates/:id/history',
    // The bytes of one file of a submission, and of one issuer request (certification): an audited
    // read, an attachment under a name the server made. The API answers 403
    // `document.download-disabled` while the Market's switch is off.
    'certification/admin/seller-certificates/:id/documents/:id',
    'certification/admin/issuer-requests/:id/documents/:id',
    // The photo library of a platform product, for the form's images card (catalog, P1).
    'catalog/admin/platform-products/:id/images',
    // A blog library picture, thumbnail and large size only (blog).
    'blog/admin/media/:id/thumb',
    'blog/admin/media/:id/large',
    // The primary photo of a listed product, thumbnail size only (catalog).
    'catalog/admin/products/:id/images/:id/thumb',
    // A product version's photo opened large, for its review (catalog).
    'catalog/admin/products/:id/images/:id/large',
    // A brand logo or header picture for the brand page preview, one size each (brands v2 phase 2),
    // and the small logo of a Brands list row (brands upgrade 1.1).
    'catalog/admin/brands/images/:id/l128',
    'catalog/admin/brands/images/:id/l256',
    'catalog/admin/brands/images/:id/h800',
    // The current image of a category, medium size only (catalog, categories C3c).
    'catalog/admin/categories/:id/images/:id/medium',
    // A site logo picture for the Appearance preview, PNG sizes only (storefront).
    'storefront/admin/appearance/logo/images/:id/h80',
    'storefront/admin/appearance/logo/images/:id/m64',
    // An uploaded SEO picture for the SEO tab preview (storefront; the share picture or an icon).
    'storefront/admin/seo-images/:id/share',
    'storefront/admin/seo-images/:id/icon-96',
    // A photo of a buyer review, for its moderation (reviews v2 phase 6): a JPEG the API wrote.
    'reviews/admin/moderation/photos/:id/thumb',
    'reviews/admin/moderation/photos/:id/large',
    // One import and its report CSV (catalog): the report takes the query `kind`.
    'catalog/admin/platform-imports/:id',
    'catalog/admin/platform-imports/:id/report',
    // The photo names a checked import asks for, and which have a picture (photo step).
    'catalog/admin/platform-imports/:id/photos',
    // One business activity (catalog), read again after a conflict, and what retiring it touches.
    'catalog/admin/business-activities/:id',
    'catalog/admin/business-activities/:id/impact',
    // Its history (query: `after`, `limit`).
    'catalog/admin/business-activities/:id/revisions',
    // One product tag (catalog topics).
    'catalog/admin/topics/:id',
    // One attribute with its values, uses and history, and one feature set (catalog, package A1).
    'catalog/admin/attributes/:id',
    // What merging values or archiving an attribute reaches (catalog, attributes A8).
    'catalog/admin/attributes/:id/impact',
    // The revision history of an attribute: the revisions, the changes of all of them and the
    // changes as a CSV or XLSX file (catalog, revision history phase 1).
    'catalog/admin/attributes/:id/revisions',
    'catalog/admin/attributes/:id/changes',
    'catalog/admin/attributes/:id/changes/export',
    // The revision history of a category, the same three reads (revision history phase 2).
    'catalog/admin/categories/:id/revisions',
    'catalog/admin/categories/:id/changes',
    'catalog/admin/categories/:id/changes/export',
    // The revisions of a seller product, for the version review's History card (phase 4).
    'catalog/admin/products/:id/revision-history',
    // How far a confirmed tax correction is (tax section 1.6).
    'catalog/admin/product-tax-corrections/:id',
    // The History card of the brand page (brands v2 phase 5).
    'catalog/admin/brands/:id/history',
    // What a merge into this brand would do, and the merges it took part in (brands upgrade 2.5).
    'catalog/admin/brands/:id/merge-impact',
    'catalog/admin/brands/:id/merges',
    // The active brands a proposal looks like (brands upgrade 4.2).
    'catalog/admin/brands/:id/similar',
    'catalog/admin/feature-sets/:id',
    // The feature set and filters of one category, with what it ends up with (attributes A4).
    'catalog/admin/categories/:id/attribute-links',
    // One variant type with its options and settings (catalog, variants V6).
    'catalog/admin/variant-types/:id',
    'commission-payouts/admin/sellers/:id/commission-rate',
    // The seller page's commission ledger (a compact super list) and its export.
    'commission-payouts/admin/sellers/:id/ledger',
    'commission-payouts/admin/sellers/:id/ledger/export',
    // A storefront slide as a package to create in another Market (storefront).
    'storefront/admin/slides/:id/copy',
    // One customer's wallet and the caller's credit caps (wallet), for the issue screen, and the
    // wallet journal of the customer page's Money tab (query: `cursor`, `limit`).
    'wallet/admin/customers/:id',
    // What is left of a credit that an admin gave (wallet), for the Take back dialog; no query.
    'wallet/admin/credit-requests/:id/take-back',
    'wallet/admin/promotion-credits/:id/take-back',
    'wallet/admin/customers/:id/history',
    // The customer page (customers): the overview, audited by the API.
    'customers/admin/customers/:id',
    // One manual group (customers, phase 2a) and a customer's internal notes (query: `limit`,
    // `cursor`).
    'customers/admin/groups/:id',
    'customers/admin/customers/:id/notes',
    // Customers phase 2b, part B: the live sessions (identity), the delivery addresses as suburb
    // and country (customers), the marketing consent (legal) and the personalization switch
    // (engagement, read from the behaviour answer). No query keys.
    'customers/admin/customers/:id/sessions',
    'customers/admin/customers/:id/addresses',
    'customers/admin/customers/:id/consent',
    // Customers phase 2b, part C: the current cart and the behaviour summary (cart, engagement).
    'customers/admin/customers/:id/cart',
    // The counts and 12-month trend of a seller's customers (customers, phase 3; no query).
    'customers/admin/sellers/:id/customers/summary',
    'customers/admin/customers/:id/behaviour',
    // The customer page's Money tab: the newest refunds (ordering) and the wallet credits from
    // promotions (promotions; query: `limit`, `cursor`).
    'ordering/admin/customers/:id/refunds',
    'promotions/admin/customers/:id/credits',
    // The page of one promotion and its tabs (promotions, marketing plan PR 0.3): the sellers of a
    // shared campaign, the unique codes as counts, the wallet credits and who changed what.
    'promotions/admin/promotions/:id',
    'promotions/admin/promotions/:id/sellers',
    // The page of one campaign (marketing plan PR 4.1).
    'marketing/admin/campaigns/:id',
    // One seller referral with its own terms (marketing plan PR 3.7).
    'marketing/admin/seller-referrals/:id',
    'marketing/admin/campaigns/:id/links',
    'marketing/admin/campaigns/:id/emails',
    // What one campaign brought and cost (reporting, marketing plan PR 4.4).
    'reporting/admin/campaigns/:id',
    'promotions/admin/promotions/:id/batch-codes',
    'promotions/admin/promotions/:id/credits',
    'promotions/admin/promotions/:id/activity',
    // One entry of the review queue (marketing plan PR 0.5).
    'promotions/admin/reviews/:id',
    // Customers phase 2b, part A: the promotions a customer used (promotions; query: `limit`,
    // `cursor`).
    'promotions/admin/customers/:id/usages',
    // The customer's coupons, newest first (promotions, marketing plan PR 1.4; query: `limit`,
    // `after`).
    'promotions/admin/customers/:id/coupons',
    // One dispute case, read again after a decision (commission-payouts).
    'commission-payouts/admin/disputes/:id',
    // One difference of the money checks, read again after it was closed (commission-payouts).
    'commission-payouts/admin/money-checks/differences/:id',
    // Its owner, notes and evidence checklist, read again after a change.
    'commission-payouts/admin/disputes/:id/work',
    // One security alert with its delivery timeline (security), read again after an act.
    'security/admin/alerts/:id',
    // One record of the audit (security), read when it is opened beside the list.
    'security/admin/audit-log/:id',
    // One check of the audit log with its findings (security).
    'security/admin/audit-integrity/checks/:id',
    // One buyer review for the moderator dialog (reviews).
    'reviews/admin/moderation/:id',
    // One seller payout (commission-payouts), read by the approve dialog.
    'commission-payouts/admin/payouts/:id',
    // What each order gave one payout (a super list), its export and the payout's statement, both
    // as files.
    'commission-payouts/admin/payouts/:id/orders',
    'commission-payouts/admin/payouts/:id/orders/export',
    'commission-payouts/admin/payouts/:id/statement',
    // A seller's payout terms and holds (commission-payouts), read again after a change.
    'commission-payouts/admin/sellers/:id/payout-terms',
    'commission-payouts/admin/sellers/:id/payout-holds',
    // The seller page's payout holds list (a compact super list) as a file.
    'commission-payouts/admin/sellers/:id/payout-holds/export',
    // The seller page's Activity tab (sellers): who changed what and when, and its file.
    'sellers/admin/:id/activity',
    'sellers/admin/:id/activity/export',
    // The delivery methods of a seller (shipping), read again after a conflict.
    'shipping/admin/sellers/:id/delivery-methods',
  ],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id, or the shape of an order reference as people type it (`MP-7K3D-9QXA-2`); the API reads it. */
const UUID_OR_ORDER_REFERENCE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(MP[ -]{0,3})?[0-9A-Z]{4}[ -]?[0-9A-Z]{4}([ -]{1,3}[1-9][0-9]{0,2})?)$/i;
/** An opaque API cursor (base64url or dotted ids): URL-safe characters only. */
const CURSOR = /^[A-Za-z0-9._~:=-]{1,256}$/;
/** The only GET paths whose query string crosses to the API, and the keys that may cross. */
/**
 * The lists whose saved views cross the generic route: any admin list key (dotted, lower case,
 * three to four parts). The API owns the list of registered keys and answers an unknown one with
 * its own 400; a closed list here silently dropped the key of every list added later (BUG-008).
 */
const GENERIC_LIST_KEY = /^admin(\.[a-z][a-z0-9-]*){2,3}$/;
/** The search and the filters of the Emails list, its counts and its file. */
const MAIL_TEXT_FILTER_KEYS = [
  'q',
  'recipient',
  'topic',
  'text',
  'translation',
  'editor',
  'changedFrom',
  'changedTo',
] as const;
/** The filter keys of the Deliveries list and of its file. */
const DELIVERY_FILTER_KEYS = [
  'tab',
  'q',
  'search',
  'deliveryMethod',
  'fleet',
  'courier',
  'state',
  'freeDelivery',
  'costStatus',
  'sellerId',
  'from',
  'to',
];
/** The System requests export: every key is checked, and a malformed one is refused (400). */
const SYSTEM_REQUESTS_EXPORT = 'system-requests/admin/requests/export';

const QUERY_KEYS: Readonly<Record<string, readonly string[]>> = {
  'shipping/admin/courier-invoices': [
    'view',
    'q',
    'fleet',
    'issuedFrom',
    'issuedTo',
    'difference',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'shipping/admin/courier-invoices/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'fleet',
    'issuedFrom',
    'issuedTo',
    'difference',
    'sort',
    'direction',
  ],
  // The Fleet board: the period.
  'shipping/admin/fleet-board': ['range'],
  // Two versions of a membership plan.
  'memberships/admin/versions/compare': ['a', 'b'],
  // "View history" of a settings page: the older pages ("Show older changes").
  'assistant/admin/settings/history': ['after', 'limit'],
  'assistant/admin/seller-settings/history': ['after', 'limit'],
  'notifications/admin/support-contact/history': ['after', 'limit'],
  'shipping/admin/delivery-settings/history': ['after', 'limit'],
  'shipping/admin/fleet-selection/history': ['after', 'limit'],
  'wallet/admin/settings/history': ['after', 'limit'],
  'storefront/admin/seo/history': ['after', 'limit'],
  // The history of one AI Gateway setting: its code and how many versions (the API validates both).
  'settings/admin/ai-gateway/history': ['code', 'limit', 'before'],
  'sellers/admin/service-areas/history': ['area'],
  'settings/admin/ai-models/history': ['code', 'limit', 'before'],
  // The history of one buyer reviews setting (the API validates both again).
  'settings/admin/reviews/history': ['code', 'limit', 'before'],
  // The same of one Order alerts or Admin alerts setting, older ones from a version back.
  'settings/admin/order-alerts/history': ['code', 'limit', 'before'],
  'settings/admin/admin-alerts/history': ['code', 'limit', 'before'],
  'settings/admin/ai-models/evaluations': ['family', 'cursor'],
  'settings/admin/ai-models/evaluations/estimate': ['provider', 'family'],
  // The assistant insights: the day range and the page of the unanswered questions.
  'assistant/admin/insights': ['from', 'to', 'page', 'pageSize'],
  // The System requests queue: the view, search, filters, sort and either page numbers or a
  // cursor (the API validates every value as well).
  'system-requests/admin/requests': [
    'view',
    'q',
    'area',
    'risk',
    'status',
    'requestedBy',
    'decidedBy',
    'appliedFrom',
    'appliedTo',
    'overdue',
    'subjectKind',
    'subjectRef',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
  ],
  // The System requests export: the list's filter keys (no paging), its sort, the file's format
  // and columns, the chosen ids and the zone of its times.
  [SYSTEM_REQUESTS_EXPORT]: [
    'format',
    'columns',
    'ids',
    'zone',
    'view',
    'q',
    'area',
    'risk',
    'status',
    'requestedBy',
    'decidedBy',
    'appliedFrom',
    'appliedTo',
    'overdue',
    'subjectKind',
    'subjectRef',
    'sort',
    'direction',
  ],
  'identity/admin/sellers': ['state', 'limit', 'after'],
  'payments/admin/connected-accounts': [
    'status',
    'ready',
    'requirements',
    'waiting',
    'q',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
    'cursor',
  ],
  'security/admin/audit-log': [
    'view',
    'q',
    'from',
    'to',
    'actor',
    'actorType',
    'module',
    'area',
    'action',
    'seller',
    'targetType',
    'target',
    'request',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'security/admin/audit-integrity/checks': [
    ...['view', 'q', 'from', 'to', 'kind', 'result', 'copy', 'finding', 'severity', 'startedBy'],
    ...['sort', 'direction', 'paging', 'page', 'pageSize'],
  ],
  'security/admin/backups': [
    'view',
    'outcome',
    'startedBy',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'security/admin/backups/export': [
    'format',
    'columns',
    'ids',
    'view',
    'outcome',
    'startedBy',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'security/admin/alerts/list': [
    'view',
    'severity',
    'rule',
    'keyType',
    'keyValue',
    'minEvents',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'security/admin/alerts/export': [
    'format',
    'columns',
    'ids',
    'view',
    'severity',
    'rule',
    'keyType',
    'keyValue',
    'minEvents',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'payments/admin/connected-accounts/export': [
    'format',
    'columns',
    'ids',
    'status',
    'ready',
    'requirements',
    'waiting',
    'q',
    'from',
    'to',
    'sort',
    'direction',
  ],
  // The page mode and the filters of the orders list (the API validates every value).
  'ordering/admin/orders': [
    'status',
    'q',
    'search',
    'accountId',
    'cursor',
    'page',
    'pageSize',
    'sort',
    'direction',
    'paging',
    'paymentState',
    'fulfilment',
    // The stage chip and the part filters (deliveryMethod, attention, cancelKind, paid and shipped
    // times): without them the relay would drop a chip and list every order.
    'stage',
    'deliveryMethod',
    'attention',
    'cancelKind',
    'paidFrom',
    'paidTo',
    'shippedFrom',
    'shippedTo',
    'sellerId',
    'from',
    'to',
  ],
  'ordering/admin/orders/export': [
    'format',
    'columns',
    'ids',
    'mode',
    'status',
    'q',
    'search',
    'paymentState',
    'fulfilment',
    'stage',
    'deliveryMethod',
    'attention',
    'cancelKind',
    'paidFrom',
    'paidTo',
    'shippedFrom',
    'shippedTo',
    'sellerId',
    'from',
    'to',
  ],
  // The Shipments list: the tab (`stage`, `attention`), the search (`q` or `search`), the filters
  // and the paging of either List paging mode (the API refuses the two modes mixed).
  'ordering/admin/shipments': [
    'page',
    'pageSize',
    'cursor',
    'limit',
    'sort',
    'direction',
    'stage',
    'courier',
    'pickup',
    'q',
    'search',
    'deliveryMethod',
    'attention',
    'cancelKind',
    'sellerId',
    'paidFrom',
    'paidTo',
    'shippedFrom',
    'shippedTo',
  ],
  // The Shipments export: the list's filter keys (no paging or sort), the file's format and
  // columns, the chosen ids and the zone of its times.
  'ordering/admin/shipments/export': [
    'format',
    'columns',
    'ids',
    'zone',
    'stage',
    'courier',
    'pickup',
    'q',
    'search',
    'deliveryMethod',
    'attention',
    'cancelKind',
    'sellerId',
    'paidFrom',
    'paidTo',
    'shippedFrom',
    'shippedTo',
  ],
  // The Members list (memberships): the view, the search, the filters, the sort and the paging.
  'memberships/admin/members': [
    'view',
    'q',
    'programId',
    'planId',
    'source',
    'untilFrom',
    'untilTo',
    'minSpend',
    'maxSpend',
    'minOrders',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  // The Delivery costs list: the tab, the search (`q` or `search`), the filters and the paging of
  // either List paging mode (the API refuses the two modes mixed).
  'ordering/admin/delivery-costs': [
    'page',
    'pageSize',
    'cursor',
    'limit',
    'sort',
    'direction',
    'tab',
    'q',
    'search',
    'deliveryMethod',
    'fleet',
    'sellerId',
    'paidFrom',
    'paidTo',
  ],
  // The Delivery costs export: the list's filter keys (no paging or sort), the file's format and
  // columns, the chosen ids and the zone of its times.
  'ordering/admin/delivery-costs/export': [
    'format',
    'columns',
    'ids',
    'zone',
    'tab',
    'q',
    'search',
    'deliveryMethod',
    'fleet',
    'sellerId',
    'paidFrom',
    'paidTo',
  ],
  // The Refunds list: the tab (`state`), the search (`q` or `search`), the filters and the paging
  // of either List paging mode. No amount filters: the panel has no input for them (spec Q3).
  'ordering/admin/refunds': [
    'page',
    'pageSize',
    'cursor',
    'limit',
    'sort',
    'direction',
    'state',
    'q',
    'search',
    'reason',
    'actor',
    'lossBearer',
    'ledger',
    'sellerId',
    'from',
    'to',
  ],
  // The Refunds export: the list's filter keys (no paging or sort), the file's format and
  // columns, the chosen ids and the zone of its times.
  'ordering/admin/refunds/export': [
    'format',
    'columns',
    'ids',
    'zone',
    'state',
    'q',
    'search',
    'reason',
    'actor',
    'lossBearer',
    'ledger',
    'sellerId',
    'from',
    'to',
  ],
  // The Invoices list: the tab (`kind`), the search (`q` or `search`), the issued dates and the
  // paging of either List paging mode (the API refuses the two modes mixed).
  'ordering/admin/documents': [
    'kind',
    'page',
    'pageSize',
    'cursor',
    'limit',
    'sort',
    'direction',
    'q',
    'search',
    'sellerId',
    'orderIds',
    'from',
    'to',
  ],
  // The Invoices export: the list's filter keys (no paging or sort), the file's format and
  // columns, the chosen ids and the zone of its times.
  'ordering/admin/documents/export': [
    'kind',
    'format',
    'columns',
    'ids',
    'zone',
    'q',
    'search',
    'sellerId',
    'from',
    'to',
  ],
  'ordering/admin/saved-filters': ['listKey'],
  'customers/admin/saved-filters': ['listKey'],
  // The Groups page asks how many customers meet the conditions of each live group.
  'customers/admin/groups': ['counts'],
  'lists/admin/saved-filters': ['listKey'],
  'notifications/admin/notices': ['show', 'before'],
  'notifications/admin/mail-texts': [
    'view',
    ...MAIL_TEXT_FILTER_KEYS,
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'notifications/admin/mail-texts/counts': MAIL_TEXT_FILTER_KEYS,
  'notifications/admin/mail-texts/export': [
    'format',
    'columns',
    'ids',
    'view',
    ...MAIL_TEXT_FILTER_KEYS,
    'sort',
    'direction',
  ],
  'storefront/admin/slides': ['state', 'position'],
  // The view, search, filters, sort and page mode of the Popups super list, its counts and export.
  'storefront/admin/popups': [
    'view',
    'q',
    'kind',
    'endsFrom',
    'endsTo',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  // The view, search, filters, sort and page mode of the Pages super list, its counts and export.
  'storefront/admin/pages/list': [
    'view',
    'q',
    'kind',
    'template',
    'draft',
    'updatedFrom',
    'updatedTo',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'storefront/admin/pages/counts': ['q', 'kind', 'template', 'draft', 'updatedFrom', 'updatedTo'],
  'storefront/admin/pages/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'kind',
    'template',
    'draft',
    'updatedFrom',
    'updatedTo',
    'sort',
    'direction',
  ],
  'storefront/admin/popups/counts': ['q', 'kind', 'endsFrom', 'endsTo'],
  'storefront/admin/popups/calendar': ['from', 'to'],
  'storefront/admin/popups/offers': ['q', 'offer'],
  'storefront/admin/slide-images': ['before', 'shape'],
  'storefront/admin/popups/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'kind',
    'endsFrom',
    'endsTo',
    'sort',
    'direction',
  ],
  // The view, search, filters, sort and page mode of the Showcases super list, its counts and export.
  'storefront/admin/site-menus/link-pages': ['q', 'ids', 'page', 'pageSize'],
  'storefront/admin/link-pages': ['q', 'ids', 'use', 'page', 'pageSize'],
  'storefront/admin/mega-menu-settings/pages': ['menuId', 'targets'],
  'storefront/admin/showcases': [
    'view',
    'q',
    'content',
    'layout',
    'used',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'storefront/admin/showcases/counts': ['q', 'content', 'layout', 'used'],
  'storefront/admin/showcases/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'content',
    'layout',
    'used',
    'sort',
    'direction',
  ],
  // The view, search, filters, sort and page mode of the Sliders super list, its counts and
  // export (slider PR 3.1). The Schedule takes no query.
  'storefront/admin/sliders/list': [
    'view',
    'q',
    'kind',
    'used',
    'changes',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'storefront/admin/sliders/counts': ['q', 'kind', 'used', 'changes'],
  'storefront/admin/sliders/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'kind',
    'used',
    'changes',
    'sort',
    'direction',
  ],
  'storefront/admin/slides/order': ['position', 'scope', 'scopeId'],
  'engagement/admin/showcase-stats': ['ids', 'from', 'to'],
  'engagement/admin/slider-stats': ['ids', 'from', 'to'],
  'engagement/admin/popup-stats': ['ids', 'from', 'to'],
  'marketing/admin/content-campaigns': ['kind', 'ids'],
  'engagement/admin/block-stats': ['page', 'from', 'to'],
  'blog/admin/media': ['page'],
  // The post editor's tag picker: the text typed and the tags already on the post.
  'blog/admin/taxonomy/tags/pick': ['q', 'ids'],
  // The Blog Tags super list and its export (blog upgrade PR 2.2).
  'blog/admin/taxonomy/tags': [
    'q',
    'filter',
    'visibility',
    'use',
    'missing',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'blog/admin/taxonomy/tags/export': [
    'format',
    'ids',
    'q',
    'filter',
    'visibility',
    'use',
    'missing',
    'sort',
    'direction',
  ],
  'blog/admin/taxonomy/tags/similar': ['name', 'except'],
  'blog/admin/taxonomy/tags/merge-preview': ['targetId', 'sourceIds'],
  // The platform offers a slide may follow (slider PR 1.5): never a seller's own.
  'promotions/admin/promotions': ['owner', 'type', 'limit'],
  // The view, search, filters, sort and page of the Promotions super list, its counts and file.
  'promotions/admin/reviews/list': [
    'view',
    'q',
    'reason',
    'type',
    'seller',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'promotions/admin/reviews/list/counts': ['q', 'reason', 'type', 'seller'],
  'promotions/admin/reviews/list/export': [
    'view',
    'q',
    'reason',
    'type',
    'seller',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  'promotions/admin/list': [
    'view',
    'q',
    'type',
    'owner',
    'funding',
    'status',
    'budget',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  // The view, search, filters, sort and page of the Campaigns super list, its counts and file,
  // and the days of the marketing year.
  'marketing/admin/campaign-list': [
    'view',
    'q',
    'goal',
    'kind',
    'occasion',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'marketing/admin/campaign-list/counts': ['q', 'goal', 'kind', 'occasion'],
  'marketing/admin/campaign-list/export': [
    'view',
    'q',
    'goal',
    'kind',
    'occasion',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  'marketing/admin/seller-referral-list': [
    'view',
    'q',
    'reason',
    'refusal',
    'shop',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'marketing/admin/seller-referral-list/counts': ['q', 'reason', 'refusal', 'shop'],
  'marketing/admin/seller-referral-list/export': [
    'view',
    'q',
    'reason',
    'refusal',
    'shop',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  'marketing/admin/calendar': ['from', 'to'],
  'marketing/admin/occasions': ['year'],
  'promotions/admin/list/counts': ['q', 'type', 'owner', 'funding', 'status', 'budget'],
  // The same for the Coupons super list.
  'promotions/admin/coupons/list': [
    'view',
    'q',
    'kind',
    'source',
    'status',
    'mode',
    'customer',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  // The same for the buyer referrals; the versions of the reward go by page.
  'promotions/admin/referral-program/versions': ['before'],
  'loyalty/admin/program/versions': ['before'],
  'loyalty/admin/members': [
    'view',
    'q',
    'minPoints',
    'maxPoints',
    'minPending',
    'joinedFrom',
    'joinedTo',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'promotions/admin/referrals': [
    'view',
    'q',
    'reason',
    'refusal',
    'customer',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'promotions/admin/referrals/counts': ['q', 'reason', 'refusal', 'customer'],
  'promotions/admin/referrals/export': [
    'view',
    'q',
    'reason',
    'refusal',
    'customer',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  ...Object.fromEntries(
    Object.entries({
      areas: ['region', 'delivers', 'amountFrom', 'amountTo'],
      sellers: ['amountFrom', 'amountTo'],
    }).flatMap(([kind, filters]) => {
      const path = `promotions/admin/free-delivery/${kind}`;
      const list = ['view', 'q', ...filters, 'sort', 'direction'];
      return [
        [path, [...list, 'page', 'pageSize', 'paging']],
        [`${path}/counts`, ['q', ...filters]],
        [`${path}/export`, [...list, 'format', 'columns', 'ids']],
      ];
    }),
  ),
  'promotions/admin/coupons/list/counts': ['q', 'kind', 'source', 'status', 'mode', 'customer'],
  'promotions/admin/coupons/list/export': [
    'view',
    'q',
    'kind',
    'source',
    'status',
    'mode',
    'customer',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  'promotions/admin/list/export': [
    'view',
    'q',
    'type',
    'owner',
    'funding',
    'status',
    'budget',
    'sort',
    'direction',
    'format',
    'columns',
    'ids',
  ],
  // The view, search, filters and page mode of the Blog posts super list.
  'blog/admin/posts': [
    'view',
    'status',
    'kind',
    'category',
    'tag',
    'owner',
    'sellerId',
    'featured',
    'q',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'blog/admin/posts/export': [
    'format',
    'columns',
    'ids',
    'view',
    'status',
    'kind',
    'category',
    'tag',
    'owner',
    'sellerId',
    'featured',
    'q',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'wallet/admin/credit-requests': [
    'view',
    'status',
    'reason',
    'approvalReason',
    'q',
    'requestedBy',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'wallet/admin/credit-requests/export': [
    'format',
    'columns',
    'ids',
    'view',
    'status',
    'reason',
    'approvalReason',
    'q',
    'requestedBy',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  // The Money checks super list and its export (the API validates them).
  'commission-payouts/admin/money-checks/differences': [
    'view',
    'check',
    'q',
    'search',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'commission-payouts/admin/money-checks/differences/export': [
    'format',
    'columns',
    'ids',
    'view',
    'check',
    'q',
    'search',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
  ],
  // The Stripe events super list and its export (the API validates them).
  'payments/admin/stripe-events': [
    'view',
    'kind',
    'q',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'payments/admin/stripe-events/export': [
    'format',
    'columns',
    'ids',
    'view',
    'kind',
    'q',
    'from',
    'to',
    'sort',
    'direction',
  ],
  // The period of the totals above the Disputes list.
  'commission-payouts/admin/dispute-totals': ['period'],
  // The view, search, filters and page mode of the Disputes super list (the API validates them).
  'commission-payouts/admin/disputes': [
    'view',
    'filter',
    'status',
    'money',
    'owner',
    'q',
    'search',
    'sellerId',
    'from',
    'to',
    'dueBefore',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'commission-payouts/admin/disputes/export': [
    'format',
    'columns',
    'ids',
    'view',
    'status',
    'money',
    'owner',
    'q',
    'search',
    'sellerId',
    'from',
    'to',
    'dueBefore',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  // One language's keys, one row per key: the showcase Translations window (the API checks again).
  'languages/admin/translations': ['language', 'area', 'search', 'pageSize'],
  // The translator's file of one part.
  'languages/admin/translations/export': ['language', 'kind', 'area', 'part'],
  'languages/admin/translations/ai-draft-parts': ['language'],
  'languages/admin/translations/ai-draft-sample': ['language', 'kind', 'area'],
  // The Translations super list of one language (the API validates every value again).
  'languages/admin/translation-list': [
    'language',
    'view',
    'q',
    'area',
    'kind',
    'status',
    'claim',
    'placeholders',
    'doubt',
    'unedited',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'settings/admin/content/blocked-words': [
    'language',
    'view',
    'q',
    'category',
    'source',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'settings/admin/content/blocked-words/counts': ['language', 'q', 'category', 'source'],
  'settings/admin/content/blocked-words/export': [
    'language',
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'category',
    'source',
    'sort',
    'direction',
  ],
  'languages/admin/translation-list/counts': [
    'language',
    'q',
    'area',
    'kind',
    'status',
    'claim',
    'placeholders',
    'doubt',
    'unedited',
  ],
  'languages/admin/translation-list/export': [
    'language',
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'area',
    'kind',
    'status',
    'claim',
    'placeholders',
    'doubt',
    'unedited',
    'sort',
    'direction',
  ],
  // The view, filters, sort and page mode of the held-price super list (the API validates them).
  'pricing/admin/price-holds/list': [
    'view',
    'kind',
    'change',
    'q',
    'sellerId',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'pricing/admin/price-holds/export': [
    'format',
    'columns',
    'ids',
    'view',
    'kind',
    'change',
    'q',
    'sellerId',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  // The view, filters, sort and page mode of the certificate queue super list (the API validates).
  'certification/admin/seller-certificates/list': [
    'view',
    'kind',
    'type',
    'q',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'certification/admin/seller-certificates/export': [
    'format',
    'columns',
    'ids',
    'view',
    'kind',
    'type',
    'q',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
  ],
  // The view, filters, sort and page mode of the "Needs a look" super list (the API validates).
  'sellers/admin/health-queue/list': [
    'view',
    'metric',
    'q',
    'sellerId',
    'minScore',
    'maxScore',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  // The view, filters, sort and page mode of the business activity Requests queue (the API validates).
  'sellers/admin/activity-requests': [
    'view',
    'q',
    'activityId',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'sellers/admin/activity-requests/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'activityId',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'sellers/admin/health-queue/export': [
    'format',
    'columns',
    'ids',
    'view',
    'metric',
    'q',
    'sellerId',
    'minScore',
    'maxScore',
    'sort',
    'direction',
  ],
  // The view, filters, sort and page mode of the issuer-request super list (the API validates).
  'certification/admin/issuer-requests/list': [
    'view',
    'type',
    'q',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'certification/admin/issuer-requests/export': [
    'format',
    'columns',
    'ids',
    'view',
    'type',
    'q',
    'sellerId',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'reviews/admin/moderation': ['tab', 'cursor', 'limit'],
  'reviews/admin/moderation/list': [
    'view',
    'minRating',
    'maxRating',
    'sellerId',
    'reportReason',
    'q',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'reviews/admin/moderation/export': [
    'format',
    'columns',
    'ids',
    'view',
    'minRating',
    'maxRating',
    'sellerId',
    'reportReason',
    'q',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'catalog/admin/products': [
    'view',
    'q',
    'scope',
    'status',
    'categoryId',
    'typeCode',
    'sellerId',
    'brandId',
    'brandState',
    'brandTextKey',
    'photo',
    'tax',
    'ids',
    'sort',
    'direction',
    'page',
    'pageSize',
  ],
  'catalog/admin/saved-filters': ['listKey'],
  'catalog/admin/category-tree/export': ['format', 'status', 'q'],
  'reporting/admin/daily/export': ['period', 'from', 'to', 'format'],
  'reporting/admin/tax-report': ['period', 'from', 'to'],
  'reporting/admin/tax-report/export': ['period', 'from', 'to', 'format'],
  'reporting/admin/delivery-report': ['period', 'from', 'to'],
  'reporting/admin/delivery-report/export': ['breakdown', 'period', 'from', 'to', 'format'],
  // The Deliveries list: its filter and the paging of either List paging mode (the API refuses the
  // two modes mixed). The file: the same filter, its format and columns, the chosen ids, the zone.
  'reporting/admin/deliveries': [
    'page',
    'pageSize',
    'cursor',
    'limit',
    'sort',
    'direction',
    ...DELIVERY_FILTER_KEYS,
  ],
  'reporting/admin/deliveries/export': [
    'format',
    'columns',
    'ids',
    'zone',
    ...DELIVERY_FILTER_KEYS,
  ],
  'catalog/admin/products/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'scope',
    'status',
    'categoryId',
    'typeCode',
    'sellerId',
    'brandId',
    'brandState',
    'brandTextKey',
    'photo',
    'tax',
  ],
  // The view, search, filters and page mode of the Payouts super list (the API validates them).
  'commission-payouts/admin/payouts': [
    'view',
    'status',
    'q',
    'search',
    'sellerId',
    'approvalMode',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'commission-payouts/admin/payouts/export': [
    'format',
    'columns',
    'ids',
    'view',
    'status',
    'q',
    'search',
    'sellerId',
    'approvalMode',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  // The view, filters and page mode of the Account deletion requests super list.
  'customers/admin/deletion-requests': [
    'view',
    'status',
    'requestedBy',
    'cancelReason',
    'q',
    'from',
    'to',
    'scheduledBefore',
    'sort',
    'direction',
    'page',
    'pageSize',
    'cursor',
    'limit',
  ],
  'customers/admin/deletion-requests/export': [
    'format',
    'columns',
    'ids',
    'view',
    'status',
    'requestedBy',
    'cancelReason',
    'q',
    'from',
    'to',
    'scheduledBefore',
    'sort',
    'direction',
  ],
  'catalog/admin/brands/archive-impact': ['brandIds'],
  'catalog/admin/brands': [
    'status',
    'originCountry',
    'createdFrom',
    'createdTo',
    'onlyWithoutLogo',
    'onlyWithoutProducts',
    'onlyProposedBySellers',
    'missingLocale',
    'ids',
    'search',
    'afterId',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  // The category tree, narrowed to the categories of one feature set (categories, A4).
  'catalog/admin/categories': ['featureSetId'],
  'catalog/admin/category-proposals': [
    'createdFrom',
    'createdTo',
    'afterId',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/business-activities': [
    'status',
    'categoryId',
    'onlyWithoutCategories',
    'onlyUnused',
    'createdFrom',
    'createdTo',
    'search',
    'afterId',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/brand-picker': ['search', 'limit'],
  'catalog/admin/business-activities/reach': ['categoryIds', 'activityId'],
  'catalog/admin/topics': [
    'status',
    'group',
    'createdFrom',
    'createdTo',
    'search',
    'afterId',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/attributes': [
    'search',
    'type',
    'status',
    'usedIn',
    'missing',
    'afterId',
    'limit',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/offer-changes': [
    'afterId',
    'limit',
    'reasons',
    'sellerId',
    'categoryId',
    'submittedFrom',
    'submittedTo',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/offer-post-reviews': [
    'status',
    'reasons',
    'sellerId',
    'categoryId',
    'openedFrom',
    'openedTo',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/offer-post-reviews/export': [
    'format',
    'status',
    'reasons',
    'sellerId',
    'categoryId',
    'openedFrom',
    'openedTo',
    'q',
  ],
  'catalog/admin/diet-reviews': [
    'status',
    'reasons',
    'sellerId',
    'scope',
    'openedFrom',
    'openedTo',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/diet-reviews/export': [
    'format',
    'status',
    'reasons',
    'sellerId',
    'scope',
    'openedFrom',
    'openedTo',
    'q',
    'sort',
    'direction',
  ],
  'catalog/admin/offer-changes/export': [
    'format',
    'reasons',
    'sellerId',
    'categoryId',
    'submittedFrom',
    'submittedTo',
    'q',
  ],
  'catalog/admin/review-queue': [
    'kind',
    'q',
    'reasons',
    'categoryId',
    'submittedFrom',
    'submittedTo',
    'sellerId',
    'firstPublication',
    'hasImages',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/review-queue/export': [
    'format',
    'kind',
    'q',
    'reasons',
    'categoryId',
    'submittedFrom',
    'submittedTo',
    'sellerId',
    'firstPublication',
    'hasImages',
  ],
  'catalog/admin/attribute-suggestions': [
    'createdFrom',
    'createdTo',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/topic-suggestions': [
    'createdFrom',
    'createdTo',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/variant-requests': [
    'createdFrom',
    'createdTo',
    'limit',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/variants': [
    'q',
    'typeCode',
    'issue',
    'after',
    'limit',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/variants/issue-counts': ['typeCode'],
  'catalog/admin/variants/export': ['format', 'q', 'typeCode', 'issue'],
  'catalog/admin/unlinked-brand-names': [
    'view',
    'onlyFromSeveralSellers',
    'q',
    'page',
    'pageSize',
    'paging',
    'sort',
    'direction',
  ],
  'catalog/admin/unlinked-brand-names/export': [
    'format',
    'view',
    'onlyFromSeveralSellers',
    'q',
    'sort',
    'direction',
  ],
  'catalog/admin/brands/export': [
    'format',
    'status',
    'originCountry',
    'createdFrom',
    'createdTo',
    'onlyWithoutLogo',
    'onlyWithoutProducts',
    'onlyProposedBySellers',
    'missingLocale',
    'q',
    'columns',
  ],
  'catalog/admin/reports/products-missing-details/export': [
    'format',
    'details',
    'sellerId',
    'familyCode',
    'q',
    'sort',
    'direction',
  ],
  'catalog/admin/reports/products-missing-details': [
    'details',
    'sellerId',
    'familyCode',
    'afterId',
    'limit',
    'q',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'ordering/admin/refund-limits': ['sellerId'],
};
/** Free text typed in a list's search box: 1 to 80 characters. */
const SEARCH_TEXT = /^[\s\S]{1,80}$/;
/** The Store credit search: 2 to 80 characters of a customer's name or email, or an id. */
const CREDIT_SEARCH_TEXT = /^[^\p{Cc}]{2,80}$/u;
/** The filters of a Changes view and its export (attributes and categories, revision history). */
const ATTRIBUTE_CHANGE_SHAPES: Readonly<Record<string, RegExp>> = {
  group: /^(settings|added|removed|changed|translations)$/,
  q: /^[\s\S]{1,120}$/,
  revision: /^[0-9]{1,9}$/,
  from: /^\d{4}-\d{2}-\d{2}$/,
  to: /^\d{4}-\d{2}-\d{2}$/,
};
/** The page query of the Changes list (the list query contract). */
const ATTRIBUTE_CHANGE_PAGE_SHAPES: Readonly<Record<string, RegExp>> = {
  sort: /^revision$/,
  direction: /^(asc|desc)$/,
  page: PAGE_NUMBER,
  pageSize: /^([1-9][0-9]?|1[0-9]{2}|200)$/,
  paging: /^(pages|prev-next)$/,
};
/** The `nameKey` of an Unlinked names row: letters and digits of any script (API `brandNameKey`). */
const BRAND_NAME_KEY = /^[\p{L}\p{N}]{1,480}$/u;
/** The review queue's search text: 2 to 100 characters once trimmed (the API judges the minimum). */
const QUEUE_SEARCH_TEXT = /^[\s\S]{1,100}$/;
/** The review reasons of a held edit (`reasons` of the offer-changes list), comma-separated. */
const OFFER_REVIEW_REASONS_LIST =
  /^(emergency-stop|probation|certificate-badge|handling|contact-text|full-review|sensitive-category|review-all)(,(emergency-stop|probation|certificate-badge|handling|contact-text|full-review|sensitive-category|review-all)){0,7}$/;
/** The reasons of a post-publication review row (`reasons` of its list), comma-separated. */
const POST_REVIEW_REASONS_LIST =
  /^(sample|price-no-reference|price-reference-unavailable|price-recheck-outside|preview-contact-text)(,(sample|price-no-reference|price-reference-unavailable|price-recheck-outside|preview-contact-text)){0,4}$/;
const DIET_REVIEW_REASON =
  '(legal-claim|high-risk-allergen|animal-free-claim|energy-mismatch|sample|buyer-report|label-mismatch)';
/** The Diet review `reasons` filter: one to seven known codes, comma-separated. */
const DIET_REVIEW_REASONS_LIST = new RegExp(`^${DIET_REVIEW_REASON}(,${DIET_REVIEW_REASON}){0,6}$`);
/** An instant as the API takes it: ISO 8601 date and time with a zone (`Z` or an offset). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
/** A language code of the Brands filter «Missing text in…», as the API reads it. */
const BRAND_LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;
/** At most 200 ids, the cap of a selection. */
const UUID_LIST_200 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i;
/** The filters of the seller page's ledger list: the API validates them again. */
const LEDGER_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  kind: /^(sale|shipping|commission|refund-sale|refund-shipping|refund-commission|dispute-debit|dispute-reinstate|cashback-seller|refund-cashback-seller|commission-tax|refund-commission-tax|seller-points|seller-points-tax|refund-seller-points|refund-seller-points-tax)$/,
  side: /^(credit|debit)$/,
  // An order or seller order id.
  q: UUID,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  // The row amount in minor units.
  minAmount: /^[0-9]{1,15}$/,
  maxAmount: /^[0-9]{1,15}$/,
};
/** The optional columns of the two ledger exports. */
const LEDGER_EXPORT_COLUMNS =
  /^(occurred|order-line|rate|base|reward|source|entry-id)(,(occurred|order-line|rate|base|reward|source|entry-id)){0,6}$/;
/** The same filters over every seller, narrowed by a seller, a store name or an order reference. */
const MARKET_LEDGER_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  ...LEDGER_FILTER_SHAPES,
  q: UUID_OR_ORDER_REFERENCE,
  sellerId: UUID,
  search: /^[^\p{Cc}]{2,80}$/u,
};

/** The orders of one payout: the view, the search, the filters and the sort. */
const PAYOUT_ORDER_SHAPES: Readonly<Record<string, RegExp>> = {
  view: /^(all|refunded|other)$/,
  // `q` has no shape: the API refuses what is no reference or id, and never answers every order.
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  minAmount: /^[0-9]{1,15}$/,
  maxAmount: /^[0-9]{1,15}$/,
  sort: /^(paid|net|sales|commission|refunds)$/,
  direction: /^(asc|desc)$/,
};
/** The filters of the seller page's payout holds list. */
const HOLD_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  status: /^(active|released)$/,
  reason: /^(seller-suspended|refund-pending|dispute|admin-review|bank-change)$/,
  origin: /^(admin|system)$/,
  scope: /^(seller|order)$/,
  sellerOrderId: UUID,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
};
const HELD_KEY = '(hold|seller):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** The selector and the sort of the Held money list: the API validates them again. */
const HELD_MONEY_SHAPES: Readonly<Record<string, RegExp>> = {
  view: /^(all|held|blocked|over-14-days)$/,
  // A seller id, an order reference or part of a store name.
  // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
  q: /^[^\u0000-\u001f\u007f]{1,80}$/u,
  sellerId: UUID,
  reason:
    /^(account-not-ready|zone-missing|below-minimum|payouts-paused|account-under-review|second-factor-required|business-id-recheck|cooling-off|dispute|refund-pending|admin-review|bank-change|seller-suspended)$/,
  scope: /^(seller|order)$/,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  minAmount: /^[0-9]{1,15}$/,
  maxAmount: /^[0-9]{1,15}$/,
  sort: /^(since|amount)$/,
  direction: /^(asc|desc)$/,
};
/** The filters of the seller page's Activity list (sellers): the selector the API reads. */
const ACTIVITY_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  view: /^(all|people|system)$/,
  area: /^(access|store|money|delivery|plan|offer-review|goals)$/,
  // Words of an action code: letters, digits, spaces, dots and hyphens.
  q: /^[A-Za-z0-9 .-]{1,80}$/,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
};
/** The ids of an export: up to 200 UUIDs, the cap of the bulk action. */
const EXPORT_IDS =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i;
/** A lookup by ids: up to 100 UUIDs, one full page of the list. */
const LOOKUP_IDS =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i;
/** The brands of one bulk decision: up to 50 UUIDs. */
const BULK_IDS =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,49}$/i;
/** An IANA time zone name such as `Australia/Brisbane` or `Etc/GMT+10`. */
const EXPORT_ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;
/** The columns an export may name, in any order (the list may show none: the server adds the fixed ones). */
const exportColumns = (keys: readonly string[]): RegExp =>
  new RegExp(`^(?:(?:${keys.join('|')})(?:,(?:${keys.join('|')})){0,${keys.length - 1}})?$`);
/** The Sales list exports: a malformed key there is refused (400), never dropped. */
const SALES_EXPORT_PATH = /^ordering\/admin\/(shipments|refunds|documents|delivery-costs)\/export$/;
const SALES_EXPORT_STRICT_KEYS = ['ids', 'columns', 'kind', 'format', 'zone'] as const;
/**
 * True when an export key that narrows or shapes the file is present but malformed, repeated or
 * oversized. Dropping it would widen the export to the whole filter, so the relay answers 400.
 */
function malformedSalesExport(target: string, requestUrl: string): boolean {
  const strict = SALES_EXPORT_PATH.test(target)
    ? SALES_EXPORT_STRICT_KEYS
    : target === SYSTEM_REQUESTS_EXPORT
      ? (QUERY_KEYS[SYSTEM_REQUESTS_EXPORT] ?? [])
      : null;
  if (strict === null) return false;
  const source = new URL(requestUrl).searchParams;
  return strict.some((key) => {
    const values = source.getAll(key);
    if (values.length === 0) return false;
    const value = values[0] ?? '';
    return (
      values.length > 1 ||
      value.length > (QUERY_VALUE_MAX_FOR[`${target}:${key}`] ?? QUERY_VALUE_MAX) ||
      QUERY_SHAPES[target]?.[key]?.test(value) === false
    );
  });
}
/** The filter of the Deliveries list and of its file (reporting checks every value again). */
const DELIVERY_FLEETS = 'mondapac_drive|uber_direct|zoom2u|doordash_drive|auspost|fake_test';
const DELIVERY_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  tab: /^(all|loss|cost-over-cap|in-progress|delivered|cancelled)$/,
  q: SEARCH_TEXT,
  search: SEARCH_TEXT,
  deliveryMethod: /^(instant|same_day|scheduled)$/,
  fleet: new RegExp(`^(${DELIVERY_FLEETS})$`),
  courier: new RegExp(`^(${DELIVERY_FLEETS}|not-recorded)$`),
  state: /^([A-Z0-9]{1,3}|not-recorded)$/,
  freeDelivery: /^(threshold|offer|both|not-recorded)$/,
  costStatus: /^(known|confirmed|estimate|unknown|waiting|not-counted|not-recorded)$/,
  sellerId: UUID,
  from: /^\d{4}-\d{2}-\d{2}$/,
  to: /^\d{4}-\d{2}-\d{2}$/,
};
/** The Seller accounts list's filters and sort (payments validates every value again). */
const ACCOUNT_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  status: /^(not-started|pending|enabled|restricted|rejected)$/,
  ready: /^(yes|no)$/,
  requirements: /^(past-due|due|none)$/,
  waiting: /^(cooling-off|paused)$/,
  // A seller id or part of a store name (payments refuses control characters and the length).
  // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
  q: /^[^\u0000-\u001f\u007f]{1,80}$/u,
  from: ISO_INSTANT,
  to: ISO_INSTANT,
  sort: /^(created|last-read|requirements)$/,
  direction: /^(asc|desc)$/,
};
/** A page of a settings history: the cursor is the last change's id (the API validates both). */
const SETTINGS_HISTORY_SHAPES: Readonly<Record<string, RegExp>> = {
  after: UUID,
  limit: /^([1-9]|[1-4][0-9]|50)$/,
};
/** The Blog Tags list's query (blog upgrade PR 2.2); the API checks every value again. */
const TAG_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  // Part of a tag name or address: no control character, at most 100 characters (a zero-width
  // non-joiner of Persian text is kept).
  q: /^[^\p{Cc}]{1,100}$/u,
  filter:
    /^(unused|deletable|missing-translation|merged|hidden)(,(unused|deletable|missing-translation|merged|hidden)){0,4}$/,
  visibility: /^(shown|hidden)$/,
  use: /^(on-posts|not-on-posts)$/,
  missing: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/,
  sort: /^(name|posts|last-used)$/,
  direction: /^(asc|desc)$/,
  page: PAGE_NUMBER,
  pageSize: /^[0-9]{1,3}$/,
  paging: /^(pages|prev-next)$/,
};

/** The promotion types a slide may follow (slider PR 1.5). */
const SLIDE_OFFER_TYPE = '(CART_DISCOUNT|CO_FUNDED_CAMPAIGN|FLASH_SALE|CUSTOMER_GROUP)';

/** Up to 100 targets of a mega menu, `<kind>:<key or id>`, as the API reads them. */
const MENU_TARGETS =
  /^(site-page|info-page|landing-page|category|seller|brand|group):[a-z0-9-]{1,64}(,(site-page|info-page|landing-page|category|seller|brand|group):[a-z0-9-]{1,64}){0,99}$/;
/** The query of the courier invoice lists (shipping), shared by each list and its export. */
const COURIER_INVOICE_SHAPES: Readonly<Record<string, RegExp>> = {
  view: /^(all|not-finished|confirmed|voided)$/,
  q: /^[^\p{C}]{1,60}$/u,
  fleet: /^[a-z][a-z0-9_]{1,39}$/,
  issuedFrom: /^\d{4}-\d{2}-\d{2}$/,
  issuedTo: /^\d{4}-\d{2}-\d{2}$/,
  difference: /^(over|under|none)$/,
  sort: /^(issued|added|number|total|difference)$/,
  direction: /^(asc|desc)$/,
};
const COURIER_INVOICE_LINE_SHAPES: Readonly<Record<string, RegExp>> = {
  view: /^(problems|price-different|extra-charge|not-found|already-billed|matched|all)$/,
  q: /^[^\p{C}]{1,60}$/u,
  kind: /^(delivery|waiting|return|cancel|adjustment|other)$/,
  decision: /^(none|accepted|disputed|closed)$/,
  sort: /^(row|billed|estimate|charged)$/,
  direction: /^(asc|desc)$/,
};
const COURIER_INVOICE_PAGE_SHAPES: Readonly<Record<string, RegExp>> = {
  page: PAGE_NUMBER,
  pageSize: /^([1-9][0-9]?|100)$/,
  paging: /^(pages|prev-next)$/,
};
const COURIER_INVOICE_EXPORT_SHAPES: Readonly<Record<string, RegExp>> = {
  format: /^(csv|xlsx)$/,
  columns: /^[a-z-]{1,24}(,[a-z-]{1,24}){0,11}$/,
  ids: /^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,199}$/,
};

const PROMOTION_TYPE =
  '(SELLER_SALE|CART_DISCOUNT|CART_CODE|FREE_SHIPPING|CO_FUNDED_CAMPAIGN|TIERED_CART|BUY_X_GET_Y|MULTI_BUY|BUNDLE|FLASH_SALE|BATCH_CODE|CUSTOMER_GROUP|STORE_FOLLOWER|REFERRAL|CASHBACK|GIFT_WITH_PURCHASE)';
/** The search and filters of the Promotions super list (list, counts and file). */
const PROMOTION_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  type: new RegExp(`^${PROMOTION_TYPE}(,${PROMOTION_TYPE}){0,15}$`),
  owner: /^(PLATFORM|SELLER)$/,
  funding: /^(PLATFORM|SELLER|CO_FUNDED)$/,
  status: /^(ACTIVE|SCHEDULED|PAUSED|PENDING_APPROVAL|REJECTED|ENDED|BUDGET_USED_UP)$/,
  budget: /^warning$/,
};
const PROMOTION_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...PROMOTION_FILTER_SHAPES,
  view: /^(all|active|scheduled|paused|needs-review|ended)$/,
  sort: /^(created|name|starts|ends|uses)$/,
  direction: /^(asc|desc)$/,
};

const CAMPAIGN_GOAL = '(NEW_BUYERS|REPEAT_ORDERS|BIGGER_BASKET|NEW_SELLERS|CATEGORY_SALES)';
const CAMPAIGN_KIND = '(PLATFORM|CO_FUNDED|LOCAL)';
/** The search and filters of the Campaigns super list (list, counts and file). */
const CAMPAIGN_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  goal: new RegExp(`^${CAMPAIGN_GOAL}(,${CAMPAIGN_GOAL}){0,4}$`),
  kind: new RegExp(`^${CAMPAIGN_KIND}(,${CAMPAIGN_KIND}){0,2}$`),
  occasion: /^[a-z][a-z0-9-]{0,39}$/,
};
const CAMPAIGN_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...CAMPAIGN_FILTER_SHAPES,
  view: /^(all|draft|scheduled|running|ended)$/,
  sort: /^(starts|ends|name|created|budget)$/,
  direction: /^(asc|desc)$/,
};

const COUPON_KIND = '(CODE|CODES|GROUP|PERSONAL)';
const COUPON_SOURCE = '(GIFT|APOLOGY|PACK|POINTS|INVITE)';
const COUPON_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  kind: new RegExp(`^${COUPON_KIND}(,${COUPON_KIND}){0,3}$`),
  source: new RegExp(`^${COUPON_SOURCE}(,${COUPON_SOURCE}){0,4}$`),
  status: /^(ACTIVE|SCHEDULED|PAUSED|USED_UP|EXPIRED|CANCELLED)$/,
  mode: /^(test|real)$/,
  customer: UUID,
};
const COUPON_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...COUPON_FILTER_SHAPES,
  view: /^(all|active|used-up|expired)$/,
  sort: /^(created|uses)$/,
  direction: /^(asc|desc)$/,
};

/** An amount in minor units: digits only. */
const MINOR_AMOUNT = /^[0-9]{1,18}$/;
const OWN_AMOUNT_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  amountFrom: MINOR_AMOUNT,
  amountTo: MINOR_AMOUNT,
};
const OWN_AREA_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  ...OWN_AMOUNT_FILTER_SHAPES,
  region: /^[A-Za-z0-9 _-]{1,64}(,[A-Za-z0-9 _-]{1,64}){0,49}$/,
  delivers: /^(yes|no)$/,
};
const OWN_AREA_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...OWN_AREA_FILTER_SHAPES,
  view: /^(all|own|default|unknown)$/,
  sort: /^(name|region|amount)$/,
  direction: /^(asc|desc)$/,
};
const OWN_SELLER_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...OWN_AMOUNT_FILTER_SHAPES,
  view: /^(all|own|default)$/,
  sort: /^(name|amount)$/,
  direction: /^(asc|desc)$/,
};

const REFERRAL_REASON =
  '(SAME_ADDRESS|SAME_PHONE|ADDRESS_UNKNOWN|PHONE_UNKNOWN|CARD_UNKNOWN|BUDGET_USED|REWARD_UNAVAILABLE|FRIENDS_SAME_ADDRESS|FRIENDS_SAME_PHONE|FRIENDS_SAME_CARD|FRIENDS_NOT_COMPARED|REOPENED)';
const REFERRAL_REFUSAL =
  '(SAME_HOUSEHOLD|SAME_PAYMENT|CAP_REACHED|BUDGET_EXHAUSTED|OTHER_SOURCE|NOT_GENUINE|ORDER_RETURNED)';
const REFERRAL_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  reason: new RegExp(`^${REFERRAL_REASON}(,${REFERRAL_REASON}){0,11}$`),
  refusal: new RegExp(`^${REFERRAL_REFUSAL}(,${REFERRAL_REFUSAL}){0,6}$`),
  customer: UUID,
};
const REFERRAL_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...REFERRAL_FILTER_SHAPES,
  view: /^(all|waiting|return-period|review|rewarded|refused|expired)$/,
  sort: /^(created|held)$/,
  direction: /^(asc|desc)$/,
};

const SELLER_REFERRAL_REASON =
  '(BUSINESS_UNKNOWN|BANK_ACCOUNT_UNKNOWN|BANK_ACCOUNT_CHANGED|OWNER_MAYBE_SAME|OWNER_UNKNOWN|SHOP_NOT_SELLING|REFERRER_NOT_SELLING)';
const SELLER_REFERRAL_REFUSAL =
  '(SAME_BUSINESS|SAME_BANK_ACCOUNT|SAME_OWNER|FRAUD|OTHER_SOURCE|OTHER)';
const SELLER_REFERRAL_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  reason: new RegExp(`^${SELLER_REFERRAL_REASON}(,${SELLER_REFERRAL_REASON}){0,6}$`),
  refusal: new RegExp(`^${SELLER_REFERRAL_REFUSAL}(,${SELLER_REFERRAL_REFUSAL}){0,5}$`),
  shop: UUID,
};
const SELLER_REFERRAL_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...SELLER_REFERRAL_FILTER_SHAPES,
  view: /^(all|waiting|running|review|reached|expired|rejected)$/,
  sort: /^(joined|ends|reached)$/,
  direction: /^(asc|desc)$/,
};

const REVIEW_REASON = '(NEW_SELLER|HIGH_DISCOUNT|POST_REVIEW)';
const PROMOTION_REVIEW_FILTER_SHAPES: Readonly<Record<string, RegExp>> = {
  q: QUEUE_SEARCH_TEXT,
  reason: new RegExp(`^${REVIEW_REASON}(,${REVIEW_REASON}){0,2}$`),
  type: new RegExp(`^${PROMOTION_TYPE}(,${PROMOTION_TYPE}){0,14}$`),
  seller: UUID,
};
const PROMOTION_REVIEW_LIST_SHAPES: Readonly<Record<string, RegExp>> = {
  ...PROMOTION_REVIEW_FILTER_SHAPES,
  view: /^(open|approved|rejected|all)$/,
  sort: /^(opened|decided|starts)$/,
  direction: /^(asc|desc)$/,
};

const MAIL_TEXT_SHAPES = {
  view: /^(all|customers|sellers|admins|agents|edited|attention)$/,
  q: /^.{1,120}$/s,
  recipient: /^[a-z]{1,20}$/,
  topic: /^[a-z]{1,20}$/,
  text: /^(default|edited|draft)$/,
  translation: /^(up-to-date|out-of-date|not-translated)$/,
  editor: UUID,
  changedFrom: ISO_INSTANT,
  changedTo: ISO_INSTANT,
  sort: /^(recipient|name|topic|subject|changed)$/,
  direction: /^(asc|desc)$/,
} as const;

const TAX_PERIOD_VALUES = {
  period: /^(quarter|last-quarter|month|last-month|custom)$/,
  from: /^\d{4}-\d{2}-\d{2}$/,
  to: /^\d{4}-\d{2}-\d{2}$/,
};

const QUERY_SHAPES: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  'promotions/admin/reviews/list': {
    ...PROMOTION_REVIEW_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/reviews/list/counts': PROMOTION_REVIEW_FILTER_SHAPES,
  'promotions/admin/reviews/list/export': {
    ...PROMOTION_REVIEW_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'seller',
      'type',
      'discount',
      'reason',
      'status',
      'starts',
      'opened',
      'decided',
    ]),
    ids: EXPORT_IDS,
  },
  'promotions/admin/coupons/list': {
    ...COUPON_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/free-delivery/areas': {
    ...OWN_AREA_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/free-delivery/areas/counts': OWN_AREA_FILTER_SHAPES,
  'promotions/admin/free-delivery/areas/export': {
    ...OWN_AREA_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns(['region', 'delivers', 'amount', 'source']),
    ids: /^[A-Za-z0-9_-]{1,64}(,[A-Za-z0-9_-]{1,64}){0,199}$/,
  },
  'promotions/admin/free-delivery/sellers': {
    ...OWN_SELLER_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/free-delivery/sellers/counts': OWN_AMOUNT_FILTER_SHAPES,
  'promotions/admin/free-delivery/sellers/export': {
    ...OWN_SELLER_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns(['amount', 'source']),
    ids: EXPORT_IDS,
  },
  'promotions/admin/coupons/list/counts': COUPON_FILTER_SHAPES,
  'promotions/admin/coupons/list/export': {
    ...COUPON_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns(['kind', 'who', 'status', 'uses', 'cost', 'ends', 'created']),
    ids: EXPORT_IDS,
  },
  'promotions/admin/referral-program/versions': { before: /^[1-9][0-9]{0,8}$/ },
  'loyalty/admin/program/versions': { before: /^[1-9][0-9]{0,8}$/ },
  'loyalty/admin/members/:id': { before: /^[1-9][0-9]{0,17}$/ },
  'loyalty/admin/members': {
    view: /^(all|usable|waiting|short|closed)$/,
    q: SEARCH_TEXT,
    minPoints: /^-?[0-9]{1,12}$/,
    maxPoints: /^-?[0-9]{1,12}$/,
    minPending: /^[0-9]{1,12}$/,
    joinedFrom: ISO_INSTANT,
    joinedTo: ISO_INSTANT,
    sort: /^(available|pending|joined)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/referrals': {
    ...REFERRAL_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/referrals/counts': REFERRAL_FILTER_SHAPES,
  'promotions/admin/referrals/export': {
    ...REFERRAL_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns(['people', 'status', 'reasons', 'order', 'cost', 'joined', 'decided']),
    ids: EXPORT_IDS,
  },
  'marketing/admin/seller-referral-list': {
    ...SELLER_REFERRAL_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'marketing/admin/seller-referral-list/counts': SELLER_REFERRAL_FILTER_SHAPES,
  'marketing/admin/seller-referral-list/export': {
    ...SELLER_REFERRAL_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'invited-by',
      'status',
      'reasons',
      'sales',
      'joined',
      'ends',
      'reached',
      'reward',
      'decided',
    ]),
    ids: EXPORT_IDS,
  },
  'promotions/admin/customers/:id/coupons': { limit: /^[0-9]{1,3}$/, after: UUID },
  'promotions/admin/list': {
    ...PROMOTION_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'promotions/admin/list/counts': PROMOTION_FILTER_SHAPES,
  'marketing/admin/campaign-list': {
    ...CAMPAIGN_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'marketing/admin/campaign-list/counts': CAMPAIGN_FILTER_SHAPES,
  'marketing/admin/campaign-list/export': {
    ...CAMPAIGN_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'goal',
      'kind',
      'occasion',
      'status',
      'runs',
      'budget',
      'spent',
      'offers',
      'created',
    ]),
    ids: EXPORT_IDS,
  },
  'marketing/admin/calendar': {
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  },
  'marketing/admin/occasions': { year: /^[0-9]{4}$/ },
  'promotions/admin/list/export': {
    ...PROMOTION_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'type',
      'created-by',
      'funding',
      'status',
      'runs',
      'uses',
      'budget',
      'created',
    ]),
    ids: EXPORT_IDS,
  },
  'promotions/admin/promotions/:id/credits': { limit: /^[0-9]{1,3}$/, cursor: CURSOR },
  'promotions/admin/promotions/:id/activity': { limit: /^[0-9]{1,3}$/, after: UUID },
  'shipping/admin/courier-invoices': { ...COURIER_INVOICE_SHAPES, ...COURIER_INVOICE_PAGE_SHAPES },
  'shipping/admin/courier-invoices/export': {
    ...COURIER_INVOICE_SHAPES,
    ...COURIER_INVOICE_EXPORT_SHAPES,
  },
  'shipping/admin/courier-invoices/:id/lines': {
    ...COURIER_INVOICE_LINE_SHAPES,
    ...COURIER_INVOICE_PAGE_SHAPES,
  },
  'shipping/admin/courier-invoices/:id/lines/export': {
    ...COURIER_INVOICE_LINE_SHAPES,
    ...COURIER_INVOICE_EXPORT_SHAPES,
  },
  // Up to 100 page refs, as the API reads them.
  'storefront/admin/link-pages': {
    ids: /^(site-page|info-page|landing-page):[a-z0-9-]{1,64}(,(site-page|info-page|landing-page):[a-z0-9-]{1,64}){0,99}$/,
    use: /^(link|shown-on)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9]|[1-4][0-9]|50)$/,
  },
  // The same list for the site menus' editors.
  'storefront/admin/site-menus/link-pages': {
    ids: /^(site-page|info-page|landing-page):[a-z0-9-]{1,64}(,(site-page|info-page|landing-page):[a-z0-9-]{1,64}){0,99}$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9]|[1-4][0-9]|50)$/,
  },
  // One menu or `none`, or up to 100 targets.
  'storefront/admin/mega-menu-settings/pages': {
    menuId: /^(none|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i,
    targets: MENU_TARGETS,
  },
  // The showcases of a list page and a span of UTC days (strict: a malformed value refuses).
  'engagement/admin/showcase-stats': {
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  },
  // The sliders of the list or of one page and a span of UTC days (strict, as the showcases').
  'engagement/admin/slider-stats': {
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  },
  // A span of instants, as `Date.toISOString` writes them (strict).
  'storefront/admin/popups/calendar': {
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
  },
  // The popup of the editor, or the popups of a list page, and a span of UTC days (strict).
  'engagement/admin/popup-stats': {
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  },
  // One kind and at most 100 ids (strict: a malformed value refuses).
  'marketing/admin/content-campaigns': {
    kind: /^(POPUP|SLIDE|SHOWCASE)$/,
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
  },
  // One page and a span of UTC days (strict: a malformed value refuses).
  'engagement/admin/block-stats': {
    page: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  },
  'sellers/admin/service-areas/history': {
    area: /^[a-z0-9][a-z0-9-]{0,63}$/,
  },
  'settings/admin/ai-gateway/history': {
    code: /^ai-[a-z0-9-]{1,80}$/,
    limit: /^[0-9]{1,2}$/,
    before: /^[1-9][0-9]{0,8}$/,
  },
  'settings/admin/ai-models/history': {
    code: /^ai-[a-z0-9-]{1,80}$/,
    limit: /^[0-9]{1,2}$/,
    before: /^[1-9][0-9]{0,8}$/,
  },
  'settings/admin/order-alerts/history': {
    code: /^order-alerts-[a-z0-9-]{1,80}$/,
    limit: /^[0-9]{1,2}$/,
    before: /^[1-9][0-9]{0,8}$/,
  },
  'settings/admin/admin-alerts/history': {
    code: /^admin-alerts-[a-z0-9-]{1,80}$/,
    limit: /^[0-9]{1,2}$/,
    before: /^[1-9][0-9]{0,8}$/,
  },
  'settings/admin/reviews/history': {
    code: /^reviews-[a-z0-9-]{1,80}$/,
    limit: /^[0-9]{1,2}$/,
    before: /^[1-9][0-9]{0,8}$/,
  },
  'settings/admin/ai-models/evaluations': {
    family: /^[a-z0-9][a-z0-9.-]{0,19}$/,
    cursor: /^[0-9]{1,16}\.[0-9a-f-]{36}$/i,
  },
  'settings/admin/ai-models/evaluations/estimate': {
    provider: /^[a-z][a-z0-9-]{0,39}$/,
    family: /^[a-z0-9][a-z0-9.-]{0,19}$/,
  },
  'assistant/admin/insights': {
    from: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    to: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'system-requests/admin/requests': {
    view: /^(needs-my-review|all-open|mine|approved|reverted|overdue|all)$/,
    q: /^.{1,100}$/,
    area: /^[a-z-]{1,24}(,[a-z-]{1,24}){0,7}$/,
    risk: /^(low|medium|high)(,(low|medium|high)){0,2}$/,
    status: /^(open|approved|reverted)(,(open|approved|reverted)){0,2}$/,
    requestedBy: UUID,
    decidedBy: UUID,
    // ISO 8601 instants, as the day filter builds them.
    appliedFrom: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,12}Z$/,
    appliedTo: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,12}Z$/,
    overdue: /^true$/,
    subjectKind: /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/,
    subjectRef: /^[A-Za-z0-9._:-]{1,64}$/,
    sort: /^(applied|due|number)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    // The API's own cursor: base64url, 200 characters at most.
    cursor: /^[A-Za-z0-9_-]{1,200}$/,
  },
  [SYSTEM_REQUESTS_EXPORT]: {
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'subject',
      'requestedBy',
      'applied',
      'due',
      'decidedBy',
      'decided',
      'comments',
    ]),
    // At most 100 request ids, the cap of the queue's selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    zone: EXPORT_ZONE,
    view: /^(needs-my-review|all-open|mine|approved|reverted|overdue|all)$/,
    q: /^.{1,100}$/,
    area: /^[a-z-]{1,24}(,[a-z-]{1,24}){0,7}$/,
    risk: /^(low|medium|high)(,(low|medium|high)){0,2}$/,
    status: /^(open|approved|reverted)(,(open|approved|reverted)){0,2}$/,
    requestedBy: UUID,
    decidedBy: UUID,
    appliedFrom: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,12}Z$/,
    appliedTo: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,12}Z$/,
    overdue: /^true$/,
    subjectKind: /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/,
    subjectRef: /^[A-Za-z0-9._:-]{1,64}$/,
    sort: /^(applied|due|number)$/,
    direction: /^(asc|desc)$/,
  },
  'assistant/admin/settings/history': SETTINGS_HISTORY_SHAPES,
  'assistant/admin/seller-settings/history': SETTINGS_HISTORY_SHAPES,
  'notifications/admin/support-contact/history': SETTINGS_HISTORY_SHAPES,
  'shipping/admin/delivery-settings/history': SETTINGS_HISTORY_SHAPES,
  'shipping/admin/fleet-selection/history': SETTINGS_HISTORY_SHAPES,
  'wallet/admin/settings/history': SETTINGS_HISTORY_SHAPES,
  'storefront/admin/seo/history': SETTINGS_HISTORY_SHAPES,
  'sellers/admin/:id/review/checklist': { revisionId: UUID },
  'shipping/admin/fleet-board': { range: /^(today|7d)$/ },
  'ordering/admin/shipments': {
    stage: /^(awaiting-acceptance|to-prepare|ready|shipped|delivered|cancelled|refunded)$/,
    sort: /^(paid|accept-by|ready|shipped|delivered|total)$/,
    direction: /^(asc|desc)$/,
    deliveryMethod: /^(pickup|instant|same_day|scheduled)$/,
    attention:
      /^(any|no-carrier|carrier-unknown|cancel-unknown|carrier-exception|carrier-cancelled)$/,
    costOverCap: /^true$/,
    courier: /^(waiting|problems|booked|on-the-way|delivered|all)$/,
    pickup: /^(waiting|collected|uncollected|all)$/,
    cancelKind: /^(admin|seller-rejected|customer|expired|not-ready|uncollected)$/,
    sellerId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the payment, a dot and the seller order id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
    // An id, a tracking reference or a name: free text, up to the box's 80 characters.
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    paidFrom: ISO_INSTANT,
    paidTo: ISO_INSTANT,
    shippedFrom: ISO_INSTANT,
    shippedTo: ISO_INSTANT,
  },
  'memberships/admin/members': {
    view: /^(all|buyers|sellers|given|ending-soon|paused)$/,
    q: SEARCH_TEXT,
    programId: UUID,
    planId: UUID,
    source: /^(orders|pass|admin|invite|default|none)$/,
    untilFrom: ISO_INSTANT,
    untilTo: ISO_INSTANT,
    minSpend: /^[0-9]{1,15}$/,
    maxSpend: /^[0-9]{1,15}$/,
    minOrders: /^[0-9]{1,6}$/,
    sort: /^(since|until|spend|orders)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    paging: /^(pages|prev-next)$/,
  },
  'ordering/admin/delivery-costs': {
    sort: /^(paid|fleet-price|margin)$/,
    direction: /^(asc|desc)$/,
    tab: /^(all|cost-over-cap|in-progress|delivered|cancelled)$/,
    deliveryMethod: /^(instant|same_day|scheduled)$/,
    fleet: /^(mondapac_drive|uber_direct|zoom2u|doordash_drive|auspost|fake_test)$/,
    sellerId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the payment, a dot and the seller order id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    paidFrom: ISO_INSTANT,
    paidTo: ISO_INSTANT,
  },
  'ordering/admin/delivery-costs/export': {
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'sellerOrderId',
      'store',
      'customer',
      'paid',
      'delivery',
      'fleet',
      'fleetPrice',
      'margin',
      'buyerPaid',
      'fallback',
      'absorbed',
      'fees',
      'net',
      'overCap',
    ]),
    ids: EXPORT_IDS,
    zone: EXPORT_ZONE,
    tab: /^(all|cost-over-cap|in-progress|delivered|cancelled)$/,
    deliveryMethod: /^(instant|same_day|scheduled)$/,
    fleet: /^(mondapac_drive|uber_direct|zoom2u|doordash_drive|auspost|fake_test)$/,
    sellerId: UUID,
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    paidFrom: ISO_INSTANT,
    paidTo: ISO_INSTANT,
  },
  'ordering/admin/shipments/export': {
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'store',
      'customer',
      'sellerOrderId',
      'paid',
      'delivery',
      'carrier',
      'carrierProgress',
      'fleet',
      'acceptBy',
      'collectBy',
      'ready',
      'shipped',
      'delivered',
      'cancellation',
      'shipping',
      'total',
      'refunded',
    ]),
    ids: EXPORT_IDS,
    zone: EXPORT_ZONE,
    stage: /^(awaiting-acceptance|to-prepare|ready|shipped|delivered|cancelled|refunded)$/,
    courier: /^(waiting|problems|booked|on-the-way|delivered|all)$/,
    pickup: /^(waiting|collected|uncollected|all)$/,
    deliveryMethod: /^(pickup|instant|same_day|scheduled)$/,
    attention:
      /^(any|no-carrier|carrier-unknown|cancel-unknown|carrier-exception|carrier-cancelled)$/,
    costOverCap: /^true$/,
    cancelKind: /^(admin|seller-rejected|customer|expired|not-ready|uncollected)$/,
    sellerId: UUID,
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    paidFrom: ISO_INSTANT,
    paidTo: ISO_INSTANT,
    shippedFrom: ISO_INSTANT,
    shippedTo: ISO_INSTANT,
  },
  'ordering/admin/refunds': {
    state: /^(pending|succeeded|failed)$/,
    sort: /^(requested|settled|amount)$/,
    direction: /^(asc|desc)$/,
    reason:
      /^(not-received|damaged|wrong-item|not-as-described|seller-cancelled|item-unavailable|seller-rejected|customer-cancelled|acceptance-expired|not-ready-in-time|not-collected|other)$/,
    actor: /^(admin|seller|customer|system)$/,
    lossBearer: /^(seller|platform)$/,
    ledger: /^(waiting|recorded)$/,
    sellerId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the request, a dot and the refund id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
    // An id, a Stripe refund id or a name: free text, up to the box's 80 characters.
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
  },
  'ordering/admin/refunds/export': {
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'refundId',
      'sellerOrderId',
      'store',
      'customer',
      'amount',
      'tax',
      'shipping',
      'reason',
      'actor',
      'lossBearer',
      'requested',
      'settled',
      'ledger',
      'stripeRefundId',
      'creditNote',
    ]),
    ids: EXPORT_IDS,
    zone: EXPORT_ZONE,
    state: /^(pending|succeeded|failed)$/,
    reason:
      /^(not-received|damaged|wrong-item|not-as-described|seller-cancelled|item-unavailable|seller-rejected|customer-cancelled|acceptance-expired|not-ready-in-time|not-collected|other)$/,
    actor: /^(admin|seller|customer|system)$/,
    lossBearer: /^(seller|platform)$/,
    ledger: /^(waiting|recorded)$/,
    sellerId: UUID,
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
  },
  'ordering/admin/documents': {
    kind: /^(order-confirmation|credit-note)$/,
    sort: /^(issued|amount)$/,
    direction: /^(asc|desc)$/,
    sellerId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the issue time, a dot and the document id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
    // An id or a name: free text, up to the box's 80 characters.
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    // Up to 100 order ids, comma separated: an order's other documents under it.
    orderIds: /^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,99}$/,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
  },
  'ordering/admin/documents/export': {
    kind: /^(order-confirmation|credit-note)$/,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'sellerOrderId',
      'store',
      'customer',
      'issued',
      'total',
      'tax',
      'shipping',
      'documentId',
      'documentNumber',
      'refundId',
      'reason',
    ]),
    ids: EXPORT_IDS,
    zone: EXPORT_ZONE,
    sellerId: UUID,
    q: SEARCH_TEXT,
    search: SEARCH_TEXT,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
  },
  'payments/admin/connected-accounts': {
    ...ACCOUNT_LIST_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    // The API's own cursor: epoch milliseconds of the creation, a dot and the seller id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'security/admin/audit-log': {
    view: /^(all|people|system|money|access|views-exports)$/,
    q: SEARCH_TEXT,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    actor: UUID,
    actorType: /^(account|anonymous|system)$/,
    // Codes; the API refuses one it does not know.
    module: /^[a-z][a-z0-9-]{0,59}$/,
    area: /^[a-z][a-z0-9-]{0,59}$/,
    action: /^[a-z][a-z0-9.-]{0,119}$/,
    seller: UUID,
    targetType: /^[a-z][a-z0-9.-]{0,119}$/,
    target: /^[A-Za-z0-9._:-]{1,128}$/,
    request: /^[A-Za-z0-9._-]{8,128}$/,
    sort: /^occurred$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'security/admin/audit-integrity/checks': {
    view: /^(all|problems|unfinished|by-staff)$/,
    // An ID of a check or a record, or the number of a record; the API reads it.
    q: SEARCH_TEXT,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    kind: /^(full|incremental)$/,
    result: /^(nothing-found|problem-found|not-finished|running)$/,
    copy: /^(read|recent|unreadable|not-set-up)$/,
    finding: /^[a-z][a-z-]{0,59}$/,
    severity: /^s[123]$/,
    startedBy: /^(schedule|person)$/,
    sort: /^(started|records|findings)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'security/admin/backups': {
    view: /^(all|backup|drill|restore|failed)$/,
    outcome: /^(done|failed)$/,
    startedBy: /^(schedule|person)$/,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(started|size)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'security/admin/backups/export': {
    format: /^(csv|xlsx)$/,
    // Empty when every optional column is hidden: the file has its fixed columns.
    columns:
      /^((finished|size|last-change|started-by|backup|database|step)(,(finished|size|last-change|started-by|backup|database|step)){0,6})?$/,
    // At most 200 run ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|backup|drill|restore|failed)$/,
    outcome: /^(done|failed)$/,
    startedBy: /^(schedule|person)$/,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(started|size)$/,
    direction: /^(asc|desc)$/,
  },
  'security/admin/alerts/list': {
    view: /^(all|open|acknowledged|critical|resolved)$/,
    severity: /^(s[1-4])(,s[1-4]){0,3}$/,
    rule: /^[a-z][a-z0-9-]{0,59}$/,
    keyType: /^(account|ip|market|event)$/,
    // An account id, an address, the Market code or an event id, exact (the API validates it again).
    keyValue: /^[\s\S]{1,64}$/,
    minEvents: /^[1-9][0-9]{0,8}$/,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(severity|opened|events|last-event)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'security/admin/alerts/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(alert-id|rule|first-event|last-event|acknowledged|resolved|resolution)(,(alert-id|rule|first-event|last-event|acknowledged|resolved|resolution)){0,6}$/,
    // At most 200 alert ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|open|acknowledged|critical|resolved)$/,
    severity: /^(s[1-4])(,s[1-4]){0,3}$/,
    rule: /^[a-z][a-z0-9-]{0,59}$/,
    keyType: /^(account|ip|market|event)$/,
    // An account id, an address, the Market code or an event id, exact (the API validates it again).
    keyValue: /^[\s\S]{1,64}$/,
    minEvents: /^[1-9][0-9]{0,8}$/,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(severity|opened|events|last-event)$/,
    direction: /^(asc|desc)$/,
  },
  'payments/admin/connected-accounts/export': {
    ...ACCOUNT_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    columns:
      /^(cooling-off|paused|last-read|seller-id)(,(cooling-off|paused|last-read|seller-id)){0,3}$/,
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
  },
  'ordering/admin/refund-limits': { sellerId: UUID },
  'certification/admin/seller-certificates/:id/history': {
    beforeId: UUID,
    limit: /^[0-9]{1,3}$/,
  },
  // The cursor is the API's own: epoch milliseconds, a dot and a request id.
  'wallet/admin/credit-requests': {
    // `status` is one status, or the older queue's view (pending, decided or granted).
    view: /^(pending|decided|granted|all)$/,
    status: /^(pending|decided|granted|approved|rejected|expired)$/,
    reason: /^(goodwill|service-recovery|promotion|correction)$/,
    approvalReason: /^(issue-cap|daily-cap)$/,
    // A request or customer account id, or a customer's name or email (the API judges it).
    q: CREDIT_SEARCH_TEXT,
    // An admin account id, or `me` for the caller.
    requestedBy:
      /^(me|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,
    // ISO instants on the request time (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(requested|amount|expires|decided)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'reviews/admin/moderation/list': {
    view: /^(all|held|reported|actioned)$/,
    minRating: /^[1-5]$/,
    maxRating: /^[1-5]$/,
    sellerId: UUID,
    reportReason: /^[a-z][a-z-]{0,39}$/,
    // Free text up to the API's 100 characters, or a review, Offer or product id.
    q: /^[\s\S]{1,100}$/,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(submitted|rating)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'reviews/admin/moderation/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(review-id|product-id|offer-id|seller-id|locale|edited|signals)(,(review-id|product-id|offer-id|seller-id|locale|edited|signals)){0,6}$/,
    // At most 200 review ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|held|reported|actioned)$/,
    minRating: /^[1-5]$/,
    maxRating: /^[1-5]$/,
    sellerId: UUID,
    reportReason: /^[a-z][a-z-]{0,39}$/,
    // Free text up to the API's 100 characters, or a review, Offer or product id.
    q: /^[\s\S]{1,100}$/,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(submitted|rating)$/,
    direction: /^(asc|desc)$/,
  },
  'wallet/admin/credit-requests/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(note|approval-reason|expires|decided-by|decided|decision-reason|journal|left|taken-back)(,(note|approval-reason|expires|decided-by|decided|decision-reason|journal|left|taken-back)){0,8}$/,
    // At most 200 request ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(pending|decided|granted|all)$/,
    status: /^(pending|decided|granted|approved|rejected|expired)$/,
    reason: /^(goodwill|service-recovery|promotion|correction)$/,
    approvalReason: /^(issue-cap|daily-cap)$/,
    // A request or customer account id, or a customer's name or email (the API judges it).
    q: CREDIT_SEARCH_TEXT,
    // An admin account id, or `me` for the caller.
    requestedBy:
      /^(me|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,
    // ISO instants on the request time (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(requested|amount|expires|decided)$/,
    direction: /^(asc|desc)$/,
  },
  'reviews/admin/moderation': {
    tab: /^(held|reported|actioned)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the submission, an underscore and the review id.
    cursor: /^[0-9]{1,15}_[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/money-checks/differences': {
    view: /^(open|closed|cleared|all)$/,
    check:
      /^(seller-transfers|buyer-payments|refunds|stripe-fees|disputes|seller-ledger|store-credit|commission-rewards)$/,
    // A full id, exact: of the difference, of what it is about, or of an object of Stripe.
    q: /^[A-Za-z0-9:_-]{1,204}$/,
    sellerId: UUID,
    // ISO instants on when it was found (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(found|last-found)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of when it was found, a dot and the id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/money-checks/differences/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(seller|stripe-object|last-found|close-reason)(,(seller|stripe-object|last-found|close-reason)){0,3}$/,
    // At most 200 ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(open|closed|cleared|all)$/,
    check:
      /^(seller-transfers|buyer-payments|refunds|stripe-fees|disputes|seller-ledger|store-credit|commission-rewards)$/,
    // A full id, exact: of the difference, of what it is about, or of an object of Stripe.
    q: /^[A-Za-z0-9:_-]{1,204}$/,
    sellerId: UUID,
    // ISO instants on when it was found (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(found|last-found)$/,
    direction: /^(asc|desc)$/,
  },
  'payments/admin/stripe-events': {
    view: /^(attention|failed|waiting|refused|rerun)$/,
    kind: /^(card-payment|dispute|transfer|payout-account)$/,
    // A full id of Stripe, exact: of the event, or of what it is about.
    q: /^(evt|pi|cs|dp|du|tr|acct)_[A-Za-z0-9_]{1,200}$/,
    // ISO instants on when it was received (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^received$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of when it was received, a dot and the event id.
    cursor: /^[0-9]{1,15}\.evt_[A-Za-z0-9_]{1,200}$/,
  },
  'payments/admin/stripe-events/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(type|object|next-try|finished)(,(type|object|next-try|finished)){0,3}$/,
    // At most 200 ids, the cap of a selection.
    ids: /^evt_[A-Za-z0-9_]{1,200}(,evt_[A-Za-z0-9_]{1,200}){0,199}$/,
    view: /^(attention|failed|waiting|refused|rerun)$/,
    kind: /^(card-payment|dispute|transfer|payout-account)$/,
    // A full id of Stripe, exact: of the event, or of what it is about.
    q: /^(evt|pi|cs|dp|du|tr|acct)_[A-Za-z0-9_]{1,200}$/,
    // ISO instants on when it was received (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^received$/,
    direction: /^(asc|desc)$/,
  },
  'commission-payouts/admin/dispute-totals': { period: /^(30d|90d|12m|all)$/ },
  'commission-payouts/admin/disputes': {
    view: /^(all|needs-response|decision-needed|under-review|won|closed)$/,
    filter: /^(needs-response|decision-needed|under-review|won|closed)$/,
    status:
      /^(warning_needs_response|warning_under_review|warning_closed|needs_response|under_review|appeal_needs_response|appeal_under_review|won|lost|prevented)$/,
    money: /^(withdrawn|inquiry|reinstated|none)$/,
    owner: /^(me|none)$/,
    // A dispute id or an order id, exact, or an order reference.
    q: UUID_OR_ORDER_REFERENCE,
    sellerId: UUID,
    // ISO instants: the opening (`to` excluded) and the evidence deadline.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    dueBefore: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The disputed amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(opened|amount|evidence-due|updated)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the opening, a dot and the dispute id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/disputes/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(owner|reason|stripe-status|money|evidence-due|closed|updated|seller-ids)(,(owner|reason|stripe-status|money|evidence-due|closed|updated|seller-ids)){0,7}$/,
    // At most 200 dispute ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|needs-response|decision-needed|under-review|won|closed)$/,
    status:
      /^(warning_needs_response|warning_under_review|warning_closed|needs_response|under_review|appeal_needs_response|appeal_under_review|won|lost|prevented)$/,
    money: /^(withdrawn|inquiry|reinstated|none)$/,
    owner: /^(me|none)$/,
    // A dispute id or an order id, exact, or an order reference.
    q: UUID_OR_ORDER_REFERENCE,
    sellerId: UUID,
    // ISO instants: the opening (`to` excluded) and the evidence deadline.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    dueBefore: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The disputed amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(opened|amount|evidence-due|updated)$/,
    direction: /^(asc|desc)$/,
  },
  'languages/admin/translations': {
    language: /^[a-z]{2,3}$/,
    area: /^[A-Za-z][A-Za-z0-9-]{0,63}$/,
    search: /^.{1,200}$/s,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'languages/admin/translations/export': {
    language: /^[a-z]{2,3}$/,
    kind: /^(site|email|page|admin|seller)$/,
    // The first part of a key, as the key itself is written: capitals too.
    area: /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/,
    part: /^[1-9][0-9]{0,3}$/,
  },
  'languages/admin/translations/ai-draft-parts': { language: /^[a-z]{2,3}$/ },
  'languages/admin/translations/ai-draft-sample': {
    language: /^[a-z]{2,3}$/,
    kind: /^(site|email|page|admin|seller)$/,
    area: /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/,
  },
  'languages/admin/translation-list': {
    language: /^[a-z]{2,3}$/,
    view: /^(to-translate|needs-approval|english-changed|all|my-edits)$/,
    q: /^.{1,200}$/s,
    area: /^[A-Za-z][A-Za-z0-9-]{0,63}$/,
    kind: /^(site|email|page|admin|seller)$/,
    status: /^(missing|draft|reviewed|needs-approval|changed|obsolete)$/,
    claim: /^yes$/,
    placeholders: /^yes$/,
    doubt: /^yes$/,
    unedited: /^yes$/,
    sort: /^(area|uses|updated|english)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'settings/admin/content/blocked-words': {
    language: /^[a-z]{2,3}$/,
    view: /^(live|removed|all)$/,
    q: /^.{1,200}$/s,
    category: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
    source: /^(base|admin)$/,
    sort: /^(word|added|category)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'settings/admin/content/blocked-words/counts': {
    language: /^[a-z]{2,3}$/,
    q: /^.{1,200}$/s,
    category: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
    source: /^(base|admin)$/,
  },
  'settings/admin/content/blocked-words/export': {
    language: /^([a-z]{2,3}|all)$/,
    format: /^(csv|xlsx)$/,
    columns: /^(note|source|added|removed)(,(note|source|added|removed)){0,3}$/,
    // At most 200 word ids (UUIDs).
    ids: /^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,199}$/,
    view: /^(live|removed|all)$/,
    q: /^.{1,200}$/s,
    category: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
    source: /^(base|admin)$/,
    sort: /^(word|added|category)$/,
    direction: /^(asc|desc)$/,
  },
  'languages/admin/translation-list/counts': {
    language: /^[a-z]{2,3}$/,
    q: /^.{1,200}$/s,
    area: /^[A-Za-z][A-Za-z0-9-]{0,63}$/,
    kind: /^(site|email|page|admin|seller)$/,
    status: /^(missing|draft|reviewed|needs-approval|changed|obsolete)$/,
    claim: /^yes$/,
    placeholders: /^yes$/,
    doubt: /^yes$/,
    unedited: /^yes$/,
  },
  'languages/admin/translation-list/export': {
    language: /^[a-z]{2,3}$/,
    format: /^(csv|xlsx)$/,
    columns: /^(key|updated)(,(key|updated))?$/,
    // At most 200 row ids (the first key of each row).
    ids: /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}(,[A-Za-z0-9][A-Za-z0-9._-]{0,199}){0,199}$/,
    view: /^(to-translate|needs-approval|english-changed|all|my-edits)$/,
    q: /^.{1,200}$/s,
    area: /^[A-Za-z][A-Za-z0-9-]{0,63}$/,
    kind: /^(site|email|page|admin|seller)$/,
    status: /^(missing|draft|reviewed|needs-approval|changed|obsolete)$/,
    claim: /^yes$/,
    placeholders: /^yes$/,
    doubt: /^yes$/,
    unedited: /^yes$/,
    sort: /^(area|uses|updated|english)$/,
    direction: /^(asc|desc)$/,
  },
  'pricing/admin/price-holds/list': {
    view: /^(all|regular|special|up|down)$/,
    kind: /^(regular|special)$/,
    change: /^(up|down)$/,
    // A record id or an Offer id, exact.
    q: UUID,
    sellerId: UUID,
    // ISO instants: the submission (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The held amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(submitted|amount)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'pricing/admin/price-holds/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(offer-id|variant-id|seller-id|record-id|window|anchor)(,(offer-id|variant-id|seller-id|record-id|window|anchor)){0,5}$/,
    // At most 200 record ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|regular|special|up|down)$/,
    kind: /^(regular|special)$/,
    change: /^(up|down)$/,
    // A record id or an Offer id, exact.
    q: UUID,
    sellerId: UUID,
    // ISO instants: the submission (`to` excluded).
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The held amount in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(submitted|amount)$/,
    direction: /^(asc|desc)$/,
  },
  'certification/admin/seller-certificates/list': {
    view: /^(all|initial|resubmission|renewal)$/,
    kind: /^(initial|resubmission|renewal)$/,
    type: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    // A certificate id or a submission id, exact.
    q: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(queue|submitted|type)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'certification/admin/seller-certificates/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(certificate-id|submission-id|seller-id|submission-no)(,(certificate-id|submission-id|seller-id|submission-no)){0,3}$/,
    ids: UUID_LIST_200,
    view: /^(all|initial|resubmission|renewal)$/,
    kind: /^(initial|resubmission|renewal)$/,
    type: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    q: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(queue|submitted|type)$/,
    direction: /^(asc|desc)$/,
  },
  'sellers/admin/health-queue/list': {
    view: /^(all|seller-cancellations|late-ready|late-accept|customer-rating|lost-disputes|reports)$/,
    metric: /^(seller-cancellations|late-ready|late-accept|customer-rating|lost-disputes|reports)$/,
    // A store name or slug prefix: 2 to 100 characters.
    q: /^[\s\S]{2,100}$/,
    sellerId: UUID,
    minScore: /^(100|[1-9]?[0-9])$/,
    maxScore: /^(100|[1-9]?[0-9])$/,
    sort: /^(score|name|day)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'sellers/admin/activity-requests': {
    view: /^(open|approved|turned-down|withdrawn|all)$/,
    // A store name prefix, no control characters (the API keys it and checks the length again).
    q: /^[^\p{Cc}]{1,100}$/u,
    activityId: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(requested|decided)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'sellers/admin/activity-requests/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(current|decided-by|request-id)(,(current|decided-by|request-id)){0,2}$/,
    ids: UUID_LIST_200,
    view: /^(open|approved|turned-down|withdrawn|all)$/,
    q: /^[^\p{Cc}]{1,100}$/u,
    activityId: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(requested|decided)$/,
    direction: /^(asc|desc)$/,
  },
  'sellers/admin/health-queue/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(seller-id|day)(,(seller-id|day)){0,1}$/,
    ids: UUID_LIST_200,
    view: /^(all|seller-cancellations|late-ready|late-accept|customer-rating|lost-disputes|reports)$/,
    metric: /^(seller-cancellations|late-ready|late-accept|customer-rating|lost-disputes|reports)$/,
    q: /^[\s\S]{2,100}$/,
    sellerId: UUID,
    minScore: /^(100|[1-9]?[0-9])$/,
    maxScore: /^(100|[1-9]?[0-9])$/,
    sort: /^(score|name|day)$/,
    direction: /^(asc|desc)$/,
  },
  'certification/admin/issuer-requests/list': {
    view: /^all$/,
    type: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    // A request id, exact.
    q: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(submitted|type)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'certification/admin/issuer-requests/export': {
    format: /^(csv|xlsx)$/,
    // Empty is valid: no optional column shown, so the file has its fixed columns only.
    columns: /^$|^(request-id|seller-id|documents)(,(request-id|seller-id|documents)){0,2}$/,
    ids: UUID_LIST_200,
    view: /^all$/,
    type: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    q: UUID,
    sellerId: UUID,
    from: ISO_INSTANT,
    to: ISO_INSTANT,
    sort: /^(submitted|type)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/products': {
    view: /^(active|all|inactive)$/,
    scope: /^(PLATFORM|SELLER)$/,
    status: /^(published|paused|unpublished|withdrawn|retired|matched)$/,
    categoryId: UUID,
    typeCode: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    sellerId: UUID,
    brandId: UUID,
    brandState: /^(none|unlinked)$/,
    brandTextKey: BRAND_NAME_KEY,
    photo: /^needs-attention$/,
    tax: /^(differs|accepted)$/,
    // The names and photos of products a form holds.
    ids: LOOKUP_IDS,
    sort: /^(name|updated|created)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'ordering/admin/orders/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(currency|total|tax|sellers|stores|fulfilment|paid|cancelled)(,(currency|total|tax|sellers|stores|fulfilment|paid|cancelled)){0,7}$/,
    // At most 100 selected order ids, one list page.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,99}$/i,
    status: /^(pending-payment|confirmed|cancelled)$/,
    q: /^[0-9a-f-]{36}$/i,
    paymentState: /^(none|authorised|captured|voided)$/,
    fulfilment: /^(to-ship|shipped|delivered)$/,
    sellerId: UUID,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{8,16}Z$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{8,16}Z$/,
  },
  'catalog/admin/products/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(code|offers|updated|type|scope|seller|created|tags|tax|tax-check)(,(code|offers|updated|type|scope|seller|created|tags|tax|tax-check)){0,9}$/,
    // At most 200 product ids, the cap of the bulk action.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(active|all|inactive)$/,
    scope: /^(PLATFORM|SELLER)$/,
    status: /^(published|paused|unpublished|withdrawn|retired|matched)$/,
    categoryId: UUID,
    typeCode: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    sellerId: UUID,
    brandId: UUID,
    brandState: /^(none|unlinked)$/,
    brandTextKey: BRAND_NAME_KEY,
    photo: /^needs-attention$/,
    tax: /^(differs|accepted)$/,
  },
  'catalog/admin/offer-changes': {
    afterId: UUID,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
    reasons: OFFER_REVIEW_REASONS_LIST,
    sellerId: UUID,
    categoryId: UUID,
    submittedFrom: ISO_INSTANT,
    submittedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
    // The API takes pages 1 to 20 of 1 to 50 rows (its list contract for this route).
    page: PAGE_NUMBER,
    pageSize: /^([1-9]|[1-4][0-9]|50)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^submitted$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/offer-post-reviews': {
    status: /^(open|approved|taken-down|all)$/,
    reasons: POST_REVIEW_REASONS_LIST,
    sellerId: UUID,
    categoryId: UUID,
    openedFrom: ISO_INSTANT,
    openedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
    // The page read of the offer-changes list: pages 1 to 20 of 1 to 50 rows.
    page: PAGE_NUMBER,
    pageSize: /^([1-9]|[1-4][0-9]|50)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(opened|decided)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/diet-reviews': {
    status: /^(open|approved|rejected|superseded|all)$/,
    reasons: DIET_REVIEW_REASONS_LIST,
    sellerId: UUID,
    scope: /^(platform|seller)$/,
    openedFrom: ISO_INSTANT,
    openedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
    // The API takes pages 1 to 20 of 1 to 50 rows.
    page: PAGE_NUMBER,
    pageSize: /^([1-9]|[1-4][0-9]|50)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(opened|decided)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/diet-reviews/export': {
    format: /^(csv|xlsx)$/,
    status: /^(open|approved|rejected|superseded|all)$/,
    reasons: DIET_REVIEW_REASONS_LIST,
    sellerId: UUID,
    scope: /^(platform|seller)$/,
    openedFrom: ISO_INSTANT,
    openedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
    sort: /^(opened|decided)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/offer-post-reviews/export': {
    format: /^(csv|xlsx)$/,
    status: /^(open|approved|taken-down|all)$/,
    reasons: POST_REVIEW_REASONS_LIST,
    sellerId: UUID,
    categoryId: UUID,
    openedFrom: ISO_INSTANT,
    openedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
  },
  'catalog/admin/offer-changes/export': {
    format: /^(csv|xlsx)$/,
    reasons: OFFER_REVIEW_REASONS_LIST,
    sellerId: UUID,
    categoryId: UUID,
    submittedFrom: ISO_INSTANT,
    submittedTo: ISO_INSTANT,
    q: QUEUE_SEARCH_TEXT,
  },
  'catalog/admin/review-queue': {
    kind: /^(offer-first-publication|product-revision)$/,
    q: QUEUE_SEARCH_TEXT,
    // Offers only (the API refuses them with kind=product-revision): the first publication's
    // reason filter and its platform category.
    reasons: OFFER_REVIEW_REASONS_LIST,
    categoryId: UUID,
    submittedFrom: ISO_INSTANT,
    submittedTo: ISO_INSTANT,
    sellerId: UUID,
    firstPublication: /^(true|false)$/,
    hasImages: /^true$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^submitted$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/review-queue/export': {
    format: /^(csv|xlsx)$/,
    kind: /^(offer-first-publication|product-revision)$/,
    q: QUEUE_SEARCH_TEXT,
    reasons: OFFER_REVIEW_REASONS_LIST,
    categoryId: UUID,
    submittedFrom: ISO_INSTANT,
    submittedTo: ISO_INSTANT,
    sellerId: UUID,
    firstPublication: /^(true|false)$/,
    hasImages: /^true$/,
  },
  'catalog/admin/attribute-suggestions': {
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    limit: /^([1-9][0-9]?|100)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^created$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/topic-suggestions': {
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    limit: /^([1-9][0-9]?|100)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^created$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/variant-requests': {
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    limit: /^([1-9][0-9]?|100)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^created$/,
    direction: /^(asc|desc)$/,
  },
  'reporting/admin/daily/export': {
    period: /^(today|7d|30d|month|custom)$/,
    from: /^\d{4}-\d{2}-\d{2}$/,
    to: /^\d{4}-\d{2}-\d{2}$/,
    format: /^(csv|xlsx)$/,
  },
  'reporting/admin/tax-report': TAX_PERIOD_VALUES,
  'reporting/admin/tax-report/export': { ...TAX_PERIOD_VALUES, format: /^(csv|xlsx)$/ },
  'reporting/admin/delivery-report': {
    period: /^(today|7d|30d|month|custom)$/,
    from: /^\d{4}-\d{2}-\d{2}$/,
    to: /^\d{4}-\d{2}-\d{2}$/,
  },
  'reporting/admin/deliveries': {
    ...DELIVERY_FILTER_SHAPES,
    sort: /^(paid|result|courier-cost|buyer-paid|fleet-price|margin)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^[0-9]{1,3}$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the payment, a dot and the seller order id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'reporting/admin/deliveries/export': {
    ...DELIVERY_FILTER_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns([
      'reference',
      'sellerOrderId',
      'store',
      'customer',
      'paid',
      'delivery',
      'state',
      'fleet',
      'courier',
      'deliveryPrice',
      'freeDelivery',
      'freeDeliveryReason',
      'refunded',
      'buyerPaid',
      'fleetPrice',
      'margin',
      'fallback',
      'absorbed',
      'fees',
      'creditedByMistake',
      'courierPrice',
      'priceSource',
      'otherInvoiceCharges',
      'courierCost',
      'costStatus',
      'result',
      'overCap',
    ]),
    ids: EXPORT_IDS,
    zone: EXPORT_ZONE,
  },
  'reporting/admin/delivery-report/export': {
    breakdown: /^(day|courier|state|method|store)$/,
    period: /^(today|7d|30d|month|custom)$/,
    from: /^\d{4}-\d{2}-\d{2}$/,
    to: /^\d{4}-\d{2}-\d{2}$/,
    format: /^(csv|xlsx)$/,
  },
  'catalog/admin/category-tree/export': {
    format: /^(csv|xlsx)$/,
    status: /^(active|hidden|merged|archived)(,(active|hidden|merged|archived)){0,3}$/,
  },
  'catalog/admin/variants': {
    typeCode: /^[a-z][a-z0-9_-]{0,63}$/,
    issue: /^(no-seller-selling|missing-gtin|duplicate-gtin|no-image|missing-language)$/,
    after: UUID,
    limit: /^([1-9][0-9]?|100)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(newest|code|gtin)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/unlinked-brand-names/export': {
    format: /^(csv|xlsx)$/,
    view: /^(open|ignored)$/,
    onlyFromSeveralSellers: /^(true|false)$/,
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    q: /^[^\u0000-\u001f\u007f]{1,100}$/u,
    sort: /^(products|sellers|name|spellings)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/unlinked-brand-names': {
    view: /^(open|ignored)$/,
    onlyFromSeveralSellers: /^(true|false)$/,
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    q: /^[^\u0000-\u001f\u007f]{1,100}$/u,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(products|sellers|name|spellings)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/brands/export': {
    format: /^(csv|xlsx)$/,
    status: /^(draft|active|archived)$/,
    originCountry: /^[A-Z]{2}$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    onlyWithoutLogo: /^(true|false)$/,
    onlyWithoutProducts: /^(true|false)$/,
    onlyProposedBySellers: /^(true|false)$/,
    missingLocale: BRAND_LOCALE,
    // The Similar column of a proposal (brands upgrade 4.2).
    columns: exportColumns(['similar']),
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    q: /^[^\u0000-\u001f\u007f]{1,100}$/u,
  },
  'catalog/admin/variants/issue-counts': { typeCode: /^[a-z][a-z0-9_-]{0,63}$/ },
  'catalog/admin/variants/export': {
    format: /^(csv|xlsx)$/,
    typeCode: /^[a-z][a-z0-9_-]{0,63}$/,
    issue: /^(no-seller-selling|missing-gtin|duplicate-gtin|no-image|missing-language)$/,
  },
  'catalog/admin/saved-filters': { listKey: /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,3}$/ },
  'ordering/admin/saved-filters': { listKey: /^admin\.ordering\.orders$/ },
  'customers/admin/saved-filters': { listKey: /^admin\.customers\.[a-z][a-z0-9-]*$/ },
  'customers/admin/groups': { counts: /^live$/ },
  'ordering/admin/orders': { accountId: UUID },
  'wallet/admin/customers/:id/history': { limit: /^[0-9]{1,3}$/, cursor: CURSOR },
  'promotions/admin/customers/:id/credits': { limit: /^[0-9]{1,3}$/, cursor: CURSOR },
  // Customers phase 2b, part A.
  'promotions/admin/customers/:id/usages': { limit: /^[0-9]{1,3}$/, cursor: CURSOR },
  'lists/admin/saved-filters': { listKey: GENERIC_LIST_KEY },
  'customers/admin/customers/:id/notes': { limit: /^[0-9]{1,3}$/, cursor: CURSOR },
  'catalog/admin/business-activities/:id/revisions': {
    after: /^[0-9]{1,9}$/,
    limit: /^[0-9]{1,2}$/,
  },
  'catalog/admin/business-activities/reach': { categoryIds: LOOKUP_IDS, activityId: UUID },
  'commission-payouts/admin/payouts': {
    view: /^(all|awaiting-approval|sending|paid|failed|not-sent)$/,
    status:
      /^(pending|awaiting-approval|queued|approved|instructing|instructed|paid|failed|not-sent|voided|settled-by-netting)$/,
    q: UUID,
    sellerId: UUID,
    approvalMode: /^(AUTO|MANUAL)$/,
    // ISO instants: the creation time, `to` excluded.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The transfer in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(created|amount|state-changed|slot)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the creation, a dot and the payout id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/payouts/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(gross|netted|approval-mode|approval-reason|slot|state-changed|outcome|seller-id|part)(,(gross|netted|approval-mode|approval-reason|slot|state-changed|outcome|seller-id|part)){0,8}$/,
    // At most 200 payout ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(all|awaiting-approval|sending|paid|failed|not-sent)$/,
    status:
      /^(pending|awaiting-approval|queued|approved|instructing|instructed|paid|failed|not-sent|voided|settled-by-netting)$/,
    q: UUID,
    sellerId: UUID,
    approvalMode: /^(AUTO|MANUAL)$/,
    // ISO instants: the creation time, `to` excluded.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    // The transfer in minor units.
    minAmount: /^[0-9]{1,15}$/,
    maxAmount: /^[0-9]{1,15}$/,
    sort: /^(created|amount|state-changed|slot)$/,
    direction: /^(asc|desc)$/,
  },
  'commission-payouts/admin/ledger': {
    ...MARKET_LEDGER_FILTER_SHAPES,
    sort: /^(recorded|occurred|amount)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the record, a dot and the entry id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/ledger/export': {
    format: /^(csv|xlsx)$/,
    columns: LEDGER_EXPORT_COLUMNS,
    ids: UUID_LIST_200,
    ...MARKET_LEDGER_FILTER_SHAPES,
    sort: /^(recorded|occurred|amount)$/,
    direction: /^(asc|desc)$/,
  },
  'commission-payouts/admin/payouts/:id/orders': {
    ...PAYOUT_ORDER_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'commission-payouts/admin/payouts/:id/orders/export': {
    ...PAYOUT_ORDER_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: /^(paid|rate|other|order-id)(,(paid|rate|other|order-id)){0,3}$/,
    ids: UUID_LIST_200,
  },
  'commission-payouts/admin/payouts/:id/statement': { format: /^(csv|xlsx)$/ },
  'commission-payouts/admin/sellers/:id/ledger': {
    ...LEDGER_FILTER_SHAPES,
    sort: /^(recorded|occurred|amount)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the record, a dot and the entry id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'catalog/admin/products/:id/revision-history': {
    before: /^([2-9]|[1-9][0-9]{1,8})$/,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
  },
  'catalog/admin/brands/:id/merge-impact': { sourceBrandIds: BULK_IDS },
  'catalog/admin/brands/:id/history': {
    after: UUID,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
  },
  'catalog/admin/attributes/:id/revisions': {
    after: /^[0-9]{1,9}$/,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
    bulkOnly: /^(true|false)$/,
  },
  'catalog/admin/attributes/:id/changes': {
    ...ATTRIBUTE_CHANGE_SHAPES,
    ...ATTRIBUTE_CHANGE_PAGE_SHAPES,
  },
  'catalog/admin/attributes/:id/changes/export': {
    ...ATTRIBUTE_CHANGE_SHAPES,
    sort: ATTRIBUTE_CHANGE_PAGE_SHAPES['sort'] as RegExp,
    direction: ATTRIBUTE_CHANGE_PAGE_SHAPES['direction'] as RegExp,
    format: /^(csv|xlsx)$/,
  },
  'catalog/admin/categories/:id/revisions': {
    after: /^[0-9]{1,9}$/,
    limit: /^([1-9]|[1-4][0-9]|50)$/,
    bulkOnly: /^(true|false)$/,
  },
  'catalog/admin/categories/:id/changes': {
    ...ATTRIBUTE_CHANGE_SHAPES,
    ...ATTRIBUTE_CHANGE_PAGE_SHAPES,
  },
  'catalog/admin/categories/:id/changes/export': {
    ...ATTRIBUTE_CHANGE_SHAPES,
    sort: ATTRIBUTE_CHANGE_PAGE_SHAPES['sort'] as RegExp,
    direction: ATTRIBUTE_CHANGE_PAGE_SHAPES['direction'] as RegExp,
    format: /^(csv|xlsx)$/,
  },
  'commission-payouts/admin/sellers/:id/ledger/export': {
    format: /^(csv|xlsx)$/,
    columns: LEDGER_EXPORT_COLUMNS,
    ids: UUID_LIST_200,
    ...LEDGER_FILTER_SHAPES,
    sort: /^(recorded|occurred|amount)$/,
    direction: /^(asc|desc)$/,
  },
  'commission-payouts/admin/held-money': {
    ...HELD_MONEY_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'commission-payouts/admin/held-money/export': {
    ...HELD_MONEY_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: exportColumns(['order', 'scope', 'placed-by', 'seller-id']),
    ids: new RegExp(`^${HELD_KEY}(,${HELD_KEY}){0,199}$`, 'i'),
  },
  'commission-payouts/admin/sellers/:id/payout-holds': {
    ...HOLD_FILTER_SHAPES,
    sort: /^(active-first|placed|released)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the placement, a dot and the hold id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'commission-payouts/admin/sellers/:id/payout-holds/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(release-reason|hold-id)(,(release-reason|hold-id))?$/,
    ids: UUID_LIST_200,
    ...HOLD_FILTER_SHAPES,
    sort: /^(active-first|placed|released)$/,
    direction: /^(asc|desc)$/,
  },
  'sellers/admin/:id/activity': {
    ...ACTIVITY_FILTER_SHAPES,
    sort: /^(occurred|action)$/,
    direction: /^(asc|desc)$/,
    paging: /^(pages|prev-next)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
  },
  'sellers/admin/:id/activity/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(area|acting-as|row-id)(,(area|acting-as|row-id)){0,2}$/,
    ids: UUID_LIST_200,
    ...ACTIVITY_FILTER_SHAPES,
    sort: /^(occurred|action)$/,
    direction: /^(asc|desc)$/,
  },
  'customers/admin/deletion-requests': {
    view: /^(pending|executing|cancelled|completed|all)$/,
    // The older list's name of the pending view.
    status: /^pending$/,
    requestedBy: /^(customer|admin)$/,
    cancelReason: /^(customer|sign-in|admin)$/,
    // A request id or a buyer's account id, exact.
    q: UUID,
    // ISO instants: the request time (`to` excluded) and the deletion date.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    scheduledBefore: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(scheduled|requested|cancelled|completed)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the scheduled date, a dot and the request id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'customers/admin/deletion-requests/export': {
    format: /^(csv|xlsx)$/,
    columns: /^(cancelled|cancel-reason|completed)(,(cancelled|cancel-reason|completed)){0,2}$/,
    // At most 200 request ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(pending|executing|cancelled|completed|all)$/,
    status: /^pending$/,
    requestedBy: /^(customer|admin)$/,
    cancelReason: /^(customer|sign-in|admin)$/,
    q: UUID,
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    scheduledBefore: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(scheduled|requested|cancelled|completed)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/categories': { featureSetId: UUID },
  'catalog/admin/category-proposals': {
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    afterId: UUID,
    limit: /^[0-9]{1,2}$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^created$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/brands/archive-impact': { brandIds: BULK_IDS },
  'catalog/admin/brands': {
    status: /^(draft|active|archived)$/,
    originCountry: /^[A-Z]{2}$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    onlyWithoutLogo: /^(true|false)$/,
    onlyWithoutProducts: /^(true|false)$/,
    onlyProposedBySellers: /^(true|false)$/,
    // A language code: brands with no short description in it.
    missingLocale: BRAND_LOCALE,
    // The names and logos of brands a form holds.
    ids: LOOKUP_IDS,
    limit: /^[0-9]{1,3}$/,
    afterId: UUID,
    // The search text: no control characters (a newline would pass a plain `.`), up to 100.
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    q: /^[^\u0000-\u001f\u007f]{1,100}$/u,
    // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
    search: /^[^\u0000-\u001f\u007f]{1,100}$/u,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(name|status|created|updated|products)$/,
    direction: /^(asc|desc)$/,
  },
  // `targetId` is the picked new parent or merge target, or `top` for a department (C4b).
  'catalog/admin/categories/:id/impact': {
    action: /^(move|merge|archive)$/,
    // `top` is exact (the API maps only `top` to a department); an id may be in either case.
    targetId:
      /^(?:top|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,
  },
  'catalog/admin/business-activities': {
    status: /^(active|inactive)$/,
    categoryId: UUID,
    onlyWithoutCategories: /^true$/,
    onlyUnused: /^true$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    limit: /^[0-9]{1,3}$/,
    afterId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(code|status|created|updated|sellers)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/brand-picker': {
    limit: /^[0-9]{1,2}$/,
  },
  'catalog/admin/topics': {
    status: /^(active|archived)$/,
    group: /^(occasion|cuisine|use)$/,
    createdFrom: ISO_INSTANT,
    createdTo: ISO_INSTANT,
    limit: /^[0-9]{1,3}$/,
    afterId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(slug|status|group|created|updated)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/reports/products-missing-details/export': {
    format: /^(csv|xlsx)$/,
    details: /^(required|food)$/,
    sellerId: UUID,
    familyCode: /^[a-z][a-z0-9_-]{0,63}$/,
    q: SEARCH_TEXT,
    sort: /^(code|name|family|missing)$/,
    direction: /^(asc|desc)$/,
  },
  'catalog/admin/reports/products-missing-details': {
    details: /^(required|food)$/,
    sellerId: UUID,
    familyCode: /^[a-z][a-z0-9_-]{0,63}$/,
    limit: /^[0-9]{1,3}$/,
    afterId: UUID,
    q: SEARCH_TEXT,
    sort: /^(code|name|family|missing)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'catalog/admin/attributes': {
    type: /^(text|long-text|integer|decimal|boolean|date|select|multi-select|measure)$/,
    status: /^(draft|active|archived)$/,
    usedIn: UUID,
    missing: /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$/,
    limit: /^[0-9]{1,3}$/,
    afterId: UUID,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
    sort: /^(code|name|type|status)$/,
    direction: /^(asc|desc)$/,
  },
  'notifications/admin/notices': { show: /^(unread|read|all)$/, before: UUID },
  'notifications/admin/mail-texts': {
    ...MAIL_TEXT_SHAPES,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    paging: /^(pages|prev-next)$/,
  },
  'notifications/admin/mail-texts/counts': MAIL_TEXT_SHAPES,
  'notifications/admin/mail-texts/export': {
    ...MAIL_TEXT_SHAPES,
    format: /^(csv|xlsx)$/,
    columns: /^[a-z]{1,10}(,[a-z]{1,10}){0,5}$/,
    ids: /^[a-z0-9.,-]+$/,
  },
  'promotions/admin/promotions': {
    owner: /^PLATFORM$/,
    type: new RegExp(`^${SLIDE_OFFER_TYPE}(,${SLIDE_OFFER_TYPE}){0,3}$`),
    limit: /^(100|[1-9][0-9]?)$/,
  },
  'storefront/admin/slides': {
    state: /^(draft|pending|scheduled|live|ended|paused|archived)$/,
    position: /^[a-z]+(?:\.[a-z-]+)+$/,
  },
  'blog/admin/posts': {
    view: /^(draft|in_review|changes_requested|approved|scheduled|published|unpublished|archived|all|needs-my-review)$/,
    status:
      /^(draft|in_review|changes_requested|approved|scheduled|published|unpublished|archived)$/,
    kind: /^(product|brand|event|news)$/,
    // A category (with its subcategories and merged ones) or a tag (blog upgrade PR 1.3).
    category: UUID,
    tag: UUID,
    owner: /^(platform|seller)$/,
    sellerId: UUID,
    featured: /^(true|false)$/,
    // Part of a title or slug: no control character, at most 100 characters (the API checks
    // again; a zero-width non-joiner of Persian text is kept).
    q: /^[^\p{Cc}]{1,100}$/u,
    // ISO instants on the last change, `to` excluded.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(created|updated|published|scheduled)$/,
    direction: /^(asc|desc)$/,
    page: PAGE_NUMBER,
    pageSize: /^([1-9][0-9]?|100)$/,
    limit: /^[0-9]{1,3}$/,
    // The API's own cursor: epoch milliseconds of the creation, a dot and the post id.
    cursor: /^[0-9]{1,15}\.[0-9a-f-]{36}$/,
  },
  'blog/admin/posts/export': {
    format: /^(csv|xlsx)$/,
    columns:
      /^(slug|seller-id|stage|featured|scheduled|published|created|category|tags)(,(slug|seller-id|stage|featured|scheduled|published|created|category|tags)){0,8}$/,
    // At most 200 post ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
    view: /^(draft|in_review|changes_requested|approved|scheduled|published|unpublished|archived|all|needs-my-review)$/,
    status:
      /^(draft|in_review|changes_requested|approved|scheduled|published|unpublished|archived)$/,
    kind: /^(product|brand|event|news)$/,
    // A category (with its subcategories and merged ones) or a tag (blog upgrade PR 1.3).
    category: UUID,
    tag: UUID,
    owner: /^(platform|seller)$/,
    sellerId: UUID,
    featured: /^(true|false)$/,
    // Part of a title or slug: no control character, at most 100 characters (the API checks
    // again; a zero-width non-joiner of Persian text is kept).
    q: /^[^\p{Cc}]{1,100}$/u,
    // ISO instants on the last change, `to` excluded.
    from: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    to: /^\d{4}-\d{2}-\d{2}T[0-9:.]{2,15}(Z|[+-]\d{2}:\d{2})$/,
    sort: /^(created|updated|published|scheduled)$/,
    direction: /^(asc|desc)$/,
  },
  'blog/admin/media': { page: PAGE_NUMBER },
  'blog/admin/taxonomy/tags/pick': {
    // Part of a tag name or slug: no control character, at most 100 characters (the API checks
    // again; a zero-width non-joiner of Persian text is kept).
    q: /^[^\p{Cc}]{1,100}$/u,
    // At most 10 tag ids, the most a post holds.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,9}$/i,
  },
  'blog/admin/taxonomy/tags': TAG_LIST_SHAPES,
  'blog/admin/taxonomy/tags/export': {
    ...TAG_LIST_SHAPES,
    format: /^(csv|xlsx)$/,
    // At most 200 tag ids, the cap of a selection.
    ids: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,199}$/i,
  },
  'blog/admin/taxonomy/tags/similar': {
    // A tag name typed in the panel: no control character, at most 100 characters.
    name: /^[^\p{Cc}]{1,100}$/u,
    except: UUID,
  },
  'blog/admin/taxonomy/tags/merge-preview': {
    targetId: UUID,
    // At most 50 tags merged into one.
    sourceIds:
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,49}$/i,
  },
  'storefront/admin/slides/order': {
    position: /^[a-z]+(?:\.[a-z-]+)+$/,
    scope: /^(all|category|product|seller|page)$/,
    scopeId: UUID,
  },
};
/** GET templates with a resource id whose query crosses, and the keys that may cross. */
const QUERY_KEYS_WITH_ID: Readonly<Record<string, readonly string[]>> = {
  'shipping/admin/courier-invoices/:id/lines': [
    'view',
    'q',
    'kind',
    'decision',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'shipping/admin/courier-invoices/:id/lines/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'kind',
    'decision',
    'sort',
    'direction',
  ],
  // One member of a program: which kind the id is.
  'memberships/admin/members/:id': ['audience'],
  // One member of the points program: the next page of its ledger.
  'loyalty/admin/members/:id': ['before'],
  // The studio version of a product photo, for the before and after view (photo studio 1d).
  'catalog/admin/products/:id/images/:id/thumb': ['version'],
  'catalog/admin/products/:id/images/:id/large': ['version'],
  // The Market-wide Ledger page (accounting plan 2.3) and its export.
  'commission-payouts/admin/ledger': [
    'kind',
    'side',
    'sellerId',
    'search',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'limit',
    'cursor',
  ],
  'commission-payouts/admin/ledger/export': [
    'format',
    'columns',
    'ids',
    'kind',
    'side',
    'sellerId',
    'search',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  // The orders of one payout, their export and the payout's statement.
  'commission-payouts/admin/payouts/:id/orders': [
    'view',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'commission-payouts/admin/payouts/:id/orders/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  'commission-payouts/admin/payouts/:id/statement': ['format'],
  // The seller page's compact super lists (ledger 27, payout holds 28) and their exports.
  'commission-payouts/admin/sellers/:id/ledger': [
    'kind',
    'side',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'limit',
    'cursor',
  ],
  'catalog/admin/products/:id/revision-history': ['before', 'limit'],
  // The ticks stored for the revision under review (business activities v2, phase 5).
  'sellers/admin/:id/review/checklist': ['revisionId'],
  'catalog/admin/brands/:id/history': ['after', 'limit'],
  'catalog/admin/brands/:id/merge-impact': ['sourceBrandIds'],
  'catalog/admin/attributes/:id/revisions': ['after', 'limit', 'bulkOnly'],
  'catalog/admin/attributes/:id/changes': [
    'group',
    'q',
    'revision',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'catalog/admin/attributes/:id/changes/export': [
    'format',
    'group',
    'q',
    'revision',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'catalog/admin/categories/:id/revisions': ['after', 'limit', 'bulkOnly'],
  'catalog/admin/categories/:id/changes': [
    'group',
    'q',
    'revision',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'catalog/admin/categories/:id/changes/export': [
    'format',
    'group',
    'q',
    'revision',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'commission-payouts/admin/sellers/:id/ledger/export': [
    'format',
    'columns',
    'ids',
    'kind',
    'side',
    'q',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  'commission-payouts/admin/held-money': [
    'view',
    'q',
    'sellerId',
    'reason',
    'scope',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
    'page',
    'pageSize',
    'paging',
  ],
  'commission-payouts/admin/held-money/export': [
    'format',
    'columns',
    'ids',
    'view',
    'q',
    'sellerId',
    'reason',
    'scope',
    'from',
    'to',
    'minAmount',
    'maxAmount',
    'sort',
    'direction',
  ],
  'commission-payouts/admin/sellers/:id/payout-holds': [
    'status',
    'reason',
    'origin',
    'scope',
    'sellerOrderId',
    'from',
    'to',
    'sort',
    'direction',
    'page',
    'pageSize',
    'limit',
    'cursor',
  ],
  'commission-payouts/admin/sellers/:id/payout-holds/export': [
    'format',
    'columns',
    'ids',
    'status',
    'reason',
    'origin',
    'scope',
    'sellerOrderId',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'sellers/admin/:id/activity': [
    'view',
    'area',
    'q',
    'from',
    'to',
    'sort',
    'direction',
    'paging',
    'page',
    'pageSize',
  ],
  'sellers/admin/:id/activity/export': [
    'format',
    'columns',
    'ids',
    'view',
    'area',
    'q',
    'from',
    'to',
    'sort',
    'direction',
  ],
  'catalog/admin/platform-imports/:id/report': ['kind'],
  'catalog/admin/business-activities/:id/revisions': ['after', 'limit'],
  'catalog/admin/categories/:id/tax-rule/history': ['after', 'limit'],
  'catalog/admin/categories/:id/impact': ['action', 'targetId'],
  'wallet/admin/customers/:id/history': ['cursor', 'limit'],
  'promotions/admin/customers/:id/credits': ['limit', 'cursor'],
  'promotions/admin/promotions/:id/credits': ['limit', 'cursor'],
  'promotions/admin/promotions/:id/activity': ['limit', 'after'],
  // Customers phase 2b, part A.
  'promotions/admin/customers/:id/usages': ['limit', 'cursor'],
  'promotions/admin/customers/:id/coupons': ['limit', 'after'],
  // The older page of a certificate's history: the API's own entry id and a small page size.
  'certification/admin/seller-certificates/:id/history': ['beforeId', 'limit'],
  'customers/admin/customers/:id/notes': ['limit', 'cursor'],
};
/** DELETE templates whose query crosses: the version seen and the closed reason code. */
const DELETE_QUERY_KEYS_WITH_ID: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  'lists/admin/saved-filters/:id': { listKey: GENERIC_LIST_KEY },
  'marketing/admin/campaigns/:id': { expectedVersion: /^[0-9]{1,9}$/ },
  'marketing/admin/campaign-links/:id': { expectedVersion: /^[0-9]{1,9}$/ },
  'marketing/admin/campaign-partners/:id': { expectedVersion: /^[0-9]{1,9}$/ },
  'marketing/admin/campaign-emails/:id': { expectedVersion: /^[0-9]{1,9}$/ },
  'ordering/admin/refund-limits/sellers/:id': { expectedVersion: /^[0-9]{1,9}$/ },
};
/**
 * DELETE queries of the {@link PAGE_ROUTES}. A value of the wrong shape refuses the request (400):
 * dropped, a stale editor would remove a module the API was asked to guard with a 409.
 */
const DELETE_QUERY_KEYS_OF_PAGE_ROUTE: Readonly<Record<string, Readonly<Record<string, RegExp>>>> =
  {
    'storefront/admin/pages/:page/slots/:slot/modules/:placement': {
      layoutRevision: /^[0-9]{1,9}$/,
    },
    'marketing/admin/occasions/:occasion': { expectedVersion: /^[0-9]{1,9}$/ },
  };
const QUERY_VALUE_MAX = 512;
/** A longer value for a key that carries a list: 200 ids of 36 characters and 199 commas. */
const QUERY_VALUE_MAX_FOR: Readonly<Record<string, number>> = {
  // Every email of the list by its name (about 110 of at most 60 characters).
  'notifications/admin/mail-texts/export:ids': 8000,
  'catalog/admin/products:ids': 3700,
  // 100 category ids of 36 characters and 99 commas.
  'catalog/admin/business-activities/reach:categoryIds': 3700,
  'catalog/admin/brands:ids': 3700,
  // 50 brand ids (one bulk decision) and 49 commas.
  'catalog/admin/brands/archive-impact:brandIds': 1850,
  'catalog/admin/brands/:id/merge-impact:sourceBrandIds': 1850,
  'catalog/admin/products/export:ids': 7400,
  'ordering/admin/orders/export:ids': 3700,
  'ordering/admin/documents/export:ids': 7400,
  'ordering/admin/refunds/export:ids': 7400,
  'ordering/admin/shipments/export:ids': 7400,
  'ordering/admin/delivery-costs/export:ids': 7400,
  'reporting/admin/deliveries/export:ids': 7400,
  'commission-payouts/admin/payouts/export:ids': 7400,
  'blog/admin/posts/export:ids': 7400,
  'promotions/admin/list/export:ids': 7400,
  'promotions/admin/free-delivery/areas/export:ids': 7400,
  'promotions/admin/free-delivery/sellers/export:ids': 7400,
  'promotions/admin/coupons/list/export:ids': 7400,
  'promotions/admin/referrals/export:ids': 7400,
  'marketing/admin/campaign-list/export:ids': 7400,
  'marketing/admin/seller-referral-list/export:ids': 7400,
  'promotions/admin/reviews/list/export:ids': 7400,
  'blog/admin/taxonomy/tags/export:ids': 7400,
  'customers/admin/deletion-requests/export:ids': 7400,
  'wallet/admin/credit-requests/export:ids': 7400,
  'commission-payouts/admin/disputes/export:ids': 7400,
  'commission-payouts/admin/ledger/export:ids': 7400,
  'commission-payouts/admin/money-checks/differences/export:ids': 7400,
  // 200 event ids of about 28 characters; Stripe may lengthen them.
  'payments/admin/stripe-events/export:ids': 7400,
  'shipping/admin/courier-invoices/export:ids': 7400,
  'shipping/admin/courier-invoices/:id/lines/export:ids': 7400,
  'system-requests/admin/requests/export:ids': 3700,
  'pricing/admin/price-holds/export:ids': 7400,
  'languages/admin/translation-list/export:ids': 7400,
  'settings/admin/content/blocked-words/export:ids': 7400,
  'sellers/admin/health-queue/export:ids': 7400,
  'sellers/admin/activity-requests/export:ids': 7400,
  'certification/admin/issuer-requests/export:ids': 7400,
  'certification/admin/seller-certificates/export:ids': 7400,
  'commission-payouts/admin/sellers/:id/ledger/export:ids': 7400,
  'commission-payouts/admin/payouts/:id/orders/export:ids': 7400,
  'commission-payouts/admin/sellers/:id/payout-holds/export:ids': 7400,
  // 200 row keys (`seller:` and a UUID) and 199 commas.
  'commission-payouts/admin/held-money/export:ids': 8800,
  'sellers/admin/:id/activity/export:ids': 7400,
  'payments/admin/connected-accounts/export:ids': 7400,
  'security/admin/alerts/export:ids': 7400,
  'security/admin/backups/export:ids': 7400,
  'reviews/admin/moderation/export:ids': 7400,
  'catalog/admin/attributes:search': 120,
  // 100 landing page refs (`landing-page:` and a UUID) and 99 commas.
  'storefront/admin/link-pages:ids': 5000,
  'storefront/admin/site-menus/link-pages:ids': 5000,
  'storefront/admin/mega-menu-settings/pages:targets': 5000,
  // 100 showcase ids of 36 characters and 99 commas.
  'engagement/admin/showcase-stats:ids': 3700,
  // 100 slider ids of 36 characters and 99 commas.
  'engagement/admin/slider-stats:ids': 3700,
  // 100 popup ids of 36 characters and 99 commas.
  'engagement/admin/popup-stats:ids': 3700,
  // 100 ids of 36 characters and 99 commas.
  'marketing/admin/content-campaigns:ids': 3700,
};

/**
 * Query keys that narrow a read to one owner: a malformed value is refused (400), never dropped,
 * so a read meant for one customer can never come back as the whole Market's.
 */
const SCOPE_KEYS: ReadonlySet<string> = new Set([
  'ordering/admin/orders:accountId',
  // One seller or one order of the Market-wide ledger: dropped, it would list every seller's rows.
  'commission-payouts/admin/ledger:sellerId',
  'commission-payouts/admin/ledger:q',
  'commission-payouts/admin/ledger/export:sellerId',
  'commission-payouts/admin/ledger/export:q',
  // One seller or one record of the money checks: dropped, it would list every seller's differences.
  'commission-payouts/admin/money-checks/differences:sellerId',
  'commission-payouts/admin/money-checks/differences:q',
  'commission-payouts/admin/money-checks/differences/export:sellerId',
  'commission-payouts/admin/money-checks/differences/export:q',
  // The seller page's lists (27, 28) are one seller's by their path (a malformed id there is not
  // a route at all); these keys narrow them to one order, and are refused, never dropped.
  'commission-payouts/admin/sellers/:id/ledger:q',
  'commission-payouts/admin/sellers/:id/ledger/export:q',
  'commission-payouts/admin/sellers/:id/payout-holds:sellerOrderId',
  'commission-payouts/admin/sellers/:id/payout-holds/export:sellerOrderId',
  'customers/admin/deletion-requests:q',
  // One customer's credits by name: a search the list cannot take is never the whole Market's.
  'wallet/admin/credit-requests:q',
  // One seller's held money: a malformed id is never the whole Market's.
  'commission-payouts/admin/held-money:sellerId',
]);

/** The path with each UUID segment named `:id`, the way the route tables are keyed. */
const templateOf = (target: string): string =>
  target
    .split('/')
    .map((part) => (UUID.test(part) ? ':id' : part))
    .join('/');

/** Whether the request names a scope key whose value has the wrong shape. */
function badScope(method: string, target: string, requestUrl: string): boolean {
  if (method !== 'GET') return false;
  const source = new URL(requestUrl).searchParams;
  for (const entry of SCOPE_KEYS) {
    // The path may hold `:id`, so the key is what follows the last colon.
    const at = entry.lastIndexOf(':');
    const path = entry.slice(0, at);
    const key = entry.slice(at + 1);
    if (path !== target && path !== templateOf(target)) continue;
    const value = source.get(key);
    const shapes = QUERY_SHAPES[target] ?? QUERY_SHAPES[path];
    if (value !== null && shapes?.[key]?.test(value) !== true) return true;
  }
  return false;
}

/** Keys a strict target refuses to go without: the read is never wider than the one asked. */
export const REQUIRED_QUERY_KEYS: Readonly<Record<string, readonly string[]>> = {
  // The platform offers of a slide (slider PR 1.5): never every promotion of the Market.
  'promotions/admin/promotions': ['owner', 'type'],
};

/**
 * Exports whose query is checked strictly: a known key whose value is out of shape or too long
 * refuses the request (400), instead of being dropped. Dropping a filter of an export would send
 * a wider file than the one asked for.
 */
const STRICT_QUERY_TARGETS: ReadonlySet<string> = new Set([
  // The translator's file: a bad place, area or file number refuses, never makes a wider file.
  'languages/admin/translations/export',
  // The AI drafts of one approval: without its place or area the sample would be of the whole language.
  'languages/admin/translations/ai-draft-sample',
  // The platform offers of a slide: a bad owner or type refuses, never lists sellers' promotions.
  'promotions/admin/promotions',
  // The Promotions list, its counts and its file: a bad filter refuses, never widens the answer.
  'promotions/admin/list',
  'promotions/admin/list/counts',
  'promotions/admin/list/export',
  // Free delivery by area and by seller, their counts and their files: the same.
  'promotions/admin/free-delivery/areas',
  'promotions/admin/free-delivery/areas/counts',
  'promotions/admin/free-delivery/areas/export',
  'promotions/admin/free-delivery/sellers',
  'promotions/admin/free-delivery/sellers/counts',
  'promotions/admin/free-delivery/sellers/export',
  // The Coupons list, its counts and its file: the same, one customer's coupons above all.
  'promotions/admin/coupons/list',
  'promotions/admin/coupons/list/counts',
  'promotions/admin/coupons/list/export',
  // The buyer referrals: the same; and an unknown `before` would answer the newest versions.
  'promotions/admin/referral-program/versions',
  'loyalty/admin/program/versions',
  // The members of the points program: a filter that is not understood must never show them all, nor
  // an unknown `before` the newest page of a ledger again.
  'loyalty/admin/members',
  'loyalty/admin/members/:id',
  'promotions/admin/referrals',
  'promotions/admin/referrals/counts',
  'promotions/admin/referrals/export',
  // The seller referrals: the same.
  'marketing/admin/seller-referral-list',
  'marketing/admin/seller-referral-list/counts',
  'marketing/admin/seller-referral-list/export',
  // The Campaigns list, its counts, its file and the marketing year: the same.
  'marketing/admin/campaign-list',
  'marketing/admin/campaign-list/counts',
  'marketing/admin/campaign-list/export',
  'marketing/admin/calendar',
  'marketing/admin/occasions',
  // A bad id or kind refuses: a hidden popup never reads as shown because it was not asked about.
  'marketing/admin/content-campaigns',
  'promotions/admin/reviews/list',
  'promotions/admin/reviews/list/counts',
  'promotions/admin/reviews/list/export',
  // The Emails list, its counts and its file: a bad filter refuses, never widens what is reset or tested.
  'notifications/admin/mail-texts',
  'notifications/admin/mail-texts/counts',
  'notifications/admin/mail-texts/export',
  // The pages a link names: a bad ref refuses, never answers the first pages of the list instead.
  'storefront/admin/link-pages',
  'storefront/admin/site-menus/link-pages',
  // The menu of a page: a bad target or menu refuses, never answers another set.
  'storefront/admin/mega-menu-settings/pages',
  // The showcase numbers: a bad id or day refuses, never reads other showcases or days.
  'engagement/admin/showcase-stats',
  // The slider numbers: a bad id or day refuses, never reads other sliders or days.
  'engagement/admin/slider-stats',
  // The popup calendar: a bad instant refuses, never answers other days.
  'storefront/admin/popups/calendar',
  // The popup numbers: a bad id or day refuses, never reads other popups or days.
  'engagement/admin/popup-stats',
  // The reach of an activity: a bad id refuses, never counts a narrower set than the one asked.
  'catalog/admin/business-activities/reach',
  // The module numbers: a bad page id or day refuses, never reads another page or span.
  'engagement/admin/block-stats',
  // A bad period or day refuses: the file is never the default period when a range was asked.
  'reporting/admin/daily/export',
  // The same for the tax report and its file.
  'reporting/admin/tax-report',
  'reporting/admin/tax-report/export',
  // The same for the delivery cost report and its file.
  'reporting/admin/delivery-report',
  'reporting/admin/delivery-report/export',
  // A filter dropped from the Deliveries list or its file would show rows nobody asked for.
  'reporting/admin/deliveries',
  'reporting/admin/deliveries/export',
  'payments/admin/connected-accounts/export',
  'security/admin/alerts/export',
  // A filter dropped from the audit would show records nobody asked for.
  'security/admin/audit-log',
  'security/admin/audit-integrity/checks',
  'security/admin/backups/export',
  'certification/admin/issuer-requests/export',
  'certification/admin/seller-certificates/export',
  'reviews/admin/moderation/export',
  // The Translations export: a bad `ids` or filter refuses, never widens the file.
  'languages/admin/translation-list/export',
  'settings/admin/content/blocked-words/export',
  // Super list phase 4 exports (Hassan S1): a bad `ids` or filter refuses, never widens the file.
  'commission-payouts/admin/payouts/export',
  'commission-payouts/admin/disputes/export',
  'commission-payouts/admin/ledger/export',
  'commission-payouts/admin/money-checks/differences/export',
  'payments/admin/stripe-events/export',
  'wallet/admin/credit-requests/export',
  'shipping/admin/courier-invoices/export',
  'shipping/admin/courier-invoices/:id/lines/export',
  'customers/admin/deletion-requests/export',
  'blog/admin/posts/export',
  'blog/admin/taxonomy/tags/export',
  'catalog/admin/attributes/:id/changes/export',
  'catalog/admin/categories/:id/changes/export',
  // The list too: a dropped search or filter would answer every order of the payout.
  'commission-payouts/admin/payouts/:id/orders',
  'commission-payouts/admin/payouts/:id/orders/export',
  'commission-payouts/admin/payouts/:id/statement',
  'commission-payouts/admin/sellers/:id/ledger/export',
  'commission-payouts/admin/sellers/:id/payout-holds/export',
  'commission-payouts/admin/held-money/export',
  'sellers/admin/:id/activity/export',
  // Business activities v2 phase 3: a bad `ids` or filter refuses, never widens the file.
  'sellers/admin/activity-requests/export',
  // The Products export: a bad `ids` or filter refuses, never exports the whole tab.
  'catalog/admin/products/export',
]);

/** Strict targets that also refuse a key they do not know: it may be a filter the relay lacks. */
const CLOSED_QUERY_TARGETS: ReadonlySet<string> = new Set(['catalog/admin/products/export']);

/** The query keys a DELETE of a page route may carry. */
const pageDeleteKeys = (target: string): Readonly<Record<string, RegExp>> | undefined =>
  DELETE_QUERY_KEYS_OF_PAGE_ROUTE[pageRouteOf('DELETE', target.split('/')) ?? ''];

const MAIL_STATE = /^[a-z][a-z0-9-]{0,59}$/;

/** The shaped query keys of a GET of one page route (a path with a segment of its own check). */
const QUERY_SHAPES_OF_PAGE_ROUTE: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  // Without it the API answers the history of the site.
  'languages/admin/languages/:language/history': { surface: /^(site|seller-panel|admin-panel)$/ },
  // The state of an email that has some; without it the API answers not found, never another state.
  'notifications/admin/mail-texts/:mail': { state: MAIL_STATE },
  'notifications/admin/mail-texts/:mail/history': { state: MAIL_STATE, before: /^\d{1,9}$/ },
};
const pageGetShapes = (target: string): Readonly<Record<string, RegExp>> | undefined =>
  QUERY_SHAPES_OF_PAGE_ROUTE[pageRouteOf('GET', target.split('/')) ?? ''];

/** The first known key of a strict target whose value cannot cross, or null. */
function strictQueryRefusal(method: string, target: string, requestUrl: string): string | null {
  if (method === 'DELETE') {
    const source = new URL(requestUrl).searchParams;
    for (const [key, shape] of Object.entries(pageDeleteKeys(target) ?? {})) {
      const values = source.getAll(key);
      if (values.length > 1 || values.some((value) => !shape.test(value))) return key;
    }
    return null;
  }
  const template = templateOf(target);
  const strict = STRICT_QUERY_TARGETS.has(target)
    ? target
    : STRICT_QUERY_TARGETS.has(template)
      ? template
      : null;
  if (method !== 'GET' || strict === null) return null;
  const shapes = QUERY_SHAPES[strict] ?? {};
  const source = new URL(requestUrl).searchParams;
  const known = QUERY_KEYS[strict] ?? QUERY_KEYS_WITH_ID[strict] ?? [];
  if (CLOSED_QUERY_TARGETS.has(strict)) {
    const unknown = [...source.keys()].find((key) => !known.includes(key));
    if (unknown !== undefined) return unknown;
  }
  for (const key of known) {
    const values = source.getAll(key);
    const value = values[0];
    if (value === undefined) continue;
    const max = QUERY_VALUE_MAX_FOR[`${strict}:${key}`] ?? QUERY_VALUE_MAX;
    if (values.length > 1 || value.length > max || shapes[key]?.test(value) === false) return key;
  }
  return REQUIRED_QUERY_KEYS[strict]?.find((key) => !source.has(key)) ?? null;
}

/** The shaped query keys of a DELETE, which also name the keys that cross. */
const deleteQueryShapes = (method: string, target: string) =>
  method === 'DELETE'
    ? (DELETE_QUERY_KEYS_WITH_ID[templateOf(target)] ?? pageDeleteKeys(target))
    : undefined;

function queryKeysOfRequest(method: string, target: string): readonly string[] | undefined {
  if (method === 'GET') {
    const known = QUERY_KEYS[target] ?? QUERY_KEYS_WITH_ID[templateOf(target)];
    if (known !== undefined) return known;
    const ofPage = pageGetShapes(target);
    return ofPage === undefined ? undefined : Object.keys(ofPage);
  }
  const shapes = deleteQueryShapes(method, target);
  return shapes === undefined ? undefined : Object.keys(shapes);
}

/** The query keys that cross for a request: what bff-client-calls.spec.ts holds the pages to. */
export const relayedQueryKeys = (method: string, target: string): readonly string[] =>
  queryKeysOfRequest(method, target) ?? [];

/** The allowed keys of the request's query, capped in length; everything else is dropped. */
function upstreamQuery(method: string, target: string, requestUrl: string): string {
  const template = templateOf(target);
  const deleteKeys = deleteQueryShapes(method, target);
  const keys = queryKeysOfRequest(method, target);
  if (keys === undefined) return '';
  const source = new URL(requestUrl).searchParams;
  const shapes =
    deleteKeys ??
    QUERY_SHAPES[target] ??
    QUERY_SHAPES[template] ??
    (method === 'GET' ? pageGetShapes(target) : undefined);
  const kept = new URLSearchParams();
  for (const key of keys) {
    const value = source.get(key);
    if (
      value === null ||
      value.length >
        (QUERY_VALUE_MAX_FOR[`${target}:${key}`] ??
          QUERY_VALUE_MAX_FOR[`${template}:${key}`] ??
          QUERY_VALUE_MAX)
    ) {
      continue;
    }
    if (shapes?.[key]?.test(value) !== false) kept.set(key, value);
  }
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The storefront page editor's routes (storefront): a page is named by its id or, while a system
 * page was never changed, by its key; a slot by its key; a module by its id. Each segment is
 * checked on its own, so no other path shape reaches the API. The navigation page is not a page
 * key here.
 */
const PAGE_KEYS = [
  'home',
  'offers',
  'express',
  'category',
  'search',
  'product',
  'sellers',
  'seller',
  'cart',
  'checkout',
  'order-confirmation',
  'account',
];
/** The two panels as the languages module names them. */
const PANEL_SURFACE = /^(seller|admin)-panel$/;

const MAIL_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,5}$/;

const PAGE_SEGMENTS: Readonly<Record<string, (value: string) => boolean>> = {
  ':page': (value) => UUID.test(value) || PAGE_KEYS.includes(value),
  // A landing page, which has an id and no key.
  ':landingPage': (value) => UUID.test(value),
  ':slot': (value) => /^[a-z][a-z0-9-]{0,31}$/.test(value),
  ':placement': (value) => UUID.test(value),
  // One version of a page (page editor PR 4.2).
  ':version': (value) => UUID.test(value),
  // One schedule of a page (page editor PR 4.1).
  ':schedule': (value) => UUID.test(value),
  // One saved page layout (page editor PR 3.1).
  ':layout': (value) => UUID.test(value),
  // A code of the supported-language registry: a bare language code (en, fa, ar).
  ':language': (value) => /^[a-z]{2,3}$/.test(value),
  // A panel a language is published on (languages, ADR-0068). The site has routes of its own.
  ':panelSurface': (value) => PANEL_SURFACE.test(value),
  // The account of a translator (languages, ADR-0068).
  ':translator': (value) => UUID.test(value),
  // One lawyer sign-off of a language (languages, phase 10).
  ':signOff': (value) => UUID.test(value),
  // An occasion of the Market and one of its years (marketing plan PR 4.1).
  ':occasion': (value) => /^[a-z][a-z0-9-]{0,39}$/.test(value),
  ':year': (value) => /^2[01][0-9]{2}$/.test(value),
  // An email of the registry, by its name (notifications, email texts plan).
  ':mail': (value) => value.length <= 100 && MAIL_ID.test(value),
  // A service area code (sellers, ADR-0060): lower-case letters, digits and hyphens.
  ':area': (value) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(value),
  // A calendar month and the number of a version of its package (reporting, accounting 3.2).
  ':month': (value) => /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(value),
  ':packageVersion': (value) => /^[1-9][0-9]{0,5}$/.test(value),
  // An event of Stripe (payments, accounting 1.5): its own id, not a UUID.
  ':stripeEvent': (value) => /^evt_[A-Za-z0-9_]{1,200}$/.test(value),
};
const PAGE_ROUTES: Readonly<Record<string, readonly string[]>> = {
  // The history of one buyer language (languages, ADR-0057).
  GET: [
    // One email with its default, the text in force and the draft (notifications, email texts PR 1.7).
    'notifications/admin/mail-texts/:mail',
    // Every text it was sent with, 20 a page (PR 1.8).
    'notifications/admin/mail-texts/:mail/history',
    // One storefront page with its slots and draft, read by the showcase page's Add to a page.
    'storefront/admin/pages/:page',
    'languages/admin/languages/:language/history',
    // The publish gate of one language, and the approval file (a PDF attachment) of one lawyer
    // sign-off, an audited read (languages, phase 10).
    'languages/admin/languages/:language/gate',
    // The fixed-list names that need human review in one language (languages, ADR-0068).
    'languages/admin/languages/:language/fixed-texts',
    // The publish gate of one language on one panel (languages, ADR-0068).
    'languages/admin/languages/:language/panels/:panelSurface/gate',
    // How many buyers keep the language: the Turn off impact line (manage key; a count only).
    'languages/admin/languages/:language/turn-off-impact',
    'languages/admin/legal-sign-offs/:signOff/file',
    // One service area as the Edit area form loads it (sellers, ADR-0060 phase 3).
    'sellers/admin/service-areas/:area/form',
    // The sellers an archive would move (sellers, ADR-0060 phase 3); writes nothing.
    'sellers/admin/service-areas/:area/archive-check',
    // One Stripe event, read again after it was run again (payments, accounting 1.5).
    'payments/admin/stripe-events/:stripeEvent',
    // The files of one version of a month end package, a zip (reporting, accounting 3.2).
    'reporting/admin/month-ends/:month/packages/:packageVersion/file',
  ],
  // The page's settings, replaced as a whole (a draft change; publishing is another route).
  PUT: [
    // The draft of an email's text, saved as a whole at the version seen; nothing that is sent changes.
    'notifications/admin/mail-texts/:mail/draft',
    'storefront/admin/pages/:page',
    // One module's settings and switch, and the order of a slot's modules.
    'storefront/admin/pages/:page/slots/:slot/modules/:placement',
    'storefront/admin/pages/:page/slots/:slot/order',
    // The sections, columns and module places of the draft, saved as a whole (page editor 2.1),
    // and the name of one version (4.2).
    'storefront/admin/pages/:page/draft/layout',
    'storefront/admin/pages/:page/versions/:version/name',
    // A Seller sign-up or Delivery switch of one service area (sellers, ADR-0060 phase 2; step-up).
    'sellers/admin/service-areas/:area/switch',
    // One service area saved: name, region and postcodes (ADR-0060 phase 3; step-up).
    'sellers/admin/service-areas/:area',
    // The days of an occasion in one year, as an admin confirmed them (marketing plan PR 4.1).
    'marketing/admin/occasions/:occasion/:year',
  ],
  // The terms of an occasion, with the version seen.
  PATCH: ['marketing/admin/occasions/:occasion'],
  POST: [
    // Asks for the package of an ended month (reporting, accounting 3.2); the worker makes it.
    'reporting/admin/month-ends/:month/packages',
    // Run a failed Stripe event again (payments, accounting 1.5), behind a two-step code.
    'payments/admin/stripe-events/:stripeEvent/rerun',
    // A refused card payment event, marked as reviewed with a note; it moves no money.
    'payments/admin/stripe-events/:stripeEvent/review',
    // An email as its reader would get it, from the words on the screen; stores and sends nothing.
    'notifications/admin/mail-texts/:mail/preview',
    // The draft of an email's text, back to the default or thrown away; nothing that is sent changes.
    'notifications/admin/mail-texts/:mail/draft/reset',
    'notifications/admin/mail-texts/:mail/draft/discard',
    // The words of an earlier version as the draft.
    'notifications/admin/mail-texts/:mail/draft/restore',
    // The draft put in force (notifications.mail-text.publish, step-up): the API judges both.
    'notifications/admin/mail-texts/:mail/publish',
    // A module added to a slot.
    'storefront/admin/pages/:page/slots/:slot/modules',
    // An earlier version copied into the draft, the draft published (storefront.page.publish) and
    // the page archived (storefront.page.archive): the API judges the keys.
    'storefront/admin/pages/:page/restore',
    // The draft thrown away: the page goes back to its published version (page editor 4.2).
    'storefront/admin/pages/:page/discard-draft',
    'storefront/admin/pages/:page/publish',
    // The draft published with its ticked draft showcases in one unit (both publish keys, page editor 1.2).
    'storefront/admin/pages/:page/publish-with-showcases',
    // The draft frozen for a set time, alone or with its ticked showcases (page editor 4.1).
    'storefront/admin/pages/:page/schedule',
    'storefront/admin/pages/:page/schedule-with-showcases',
    'storefront/admin/pages/:page/archive',
    // A one-time preview link of the draft or the published version (page editor PR 1.1): the
    // API mints it for a signed-in admin with the read permission; no-store either way.
    'storefront/admin/pages/:page/preview',
    // A landing page's structure saved as a layout (storefront.page-layout.manage, PR 3.1).
    'storefront/admin/pages/:page/save-as-layout',
    // A never-published Draft language removed (languages, ADR-0057).
    'languages/admin/languages/:language/remove',
    // Publish (two-step code, gate asked again on the server) and Turn off (a reason) of a
    // language, the lawyer's one sign-off of the site's legal pages (a PDF as base64, its own body
    // cap; ADR-0068) and the native reviewer's sign-off (languages, phase 10). The API judges the keys.
    'languages/admin/languages/:language/publish',
    'languages/admin/languages/:language/turn-off',
    'languages/admin/legal-sign-offs',
    'languages/admin/languages/:language/native-review',
    // The flag "Needs human review" on the names of one fixed list, set or taken off (approve key).
    'languages/admin/languages/:language/fixed-texts/flag',
    'languages/admin/languages/:language/fixed-texts/human-reviewed',
    // The same for one panel (languages, ADR-0068): "pages seen", publish (two-step code) and turn
    // off (a reason); and what a translator's account may work on, set or taken away.
    'languages/admin/languages/:language/panels/:panelSurface/pages-seen',
    'languages/admin/languages/:language/panels/:panelSurface/publish',
    'languages/admin/languages/:language/panels/:panelSurface/turn-off',
    'languages/admin/translator-scopes/:translator',
    'languages/admin/translator-scopes/:translator/remove',
    // One service area archived (sellers, ADR-0060 phase 3; step-up).
    'sellers/admin/service-areas/:area/archive',
  ],
  DELETE: [
    // A landing page that was never published (storefront.page.archive; the API judges the rest).
    // Always by its id: a system page's key never leaves the panel.
    'storefront/admin/pages/:landingPage',
    // A module removed from a slot.
    'storefront/admin/pages/:page/slots/:slot/modules/:placement',
    // A page's schedule, or its automatic return, cancelled (storefront.page.publish; 4.1).
    'storefront/admin/pages/:page/schedules/:schedule',
    // A saved page layout deleted (storefront.page-layout.manage, PR 3.1).
    'storefront/admin/page-layouts/:layout',
    // An occasion no campaign has, taken off the list with the version seen.
    'marketing/admin/occasions/:occasion',
  ],
};

/** The {@link PAGE_ROUTES} template a path matches, each segment by its own check. */
function pageRouteOf(method: string, path: readonly string[]): string | undefined {
  return (PAGE_ROUTES[method] ?? []).find((template) => {
    const parts = template.split('/');
    return (
      parts.length === path.length &&
      parts.every((part, index) => {
        const check = PAGE_SEGMENTS[part];
        return check === undefined ? part === path[index] : check(path[index] ?? '');
      })
    );
  });
}

/** The sizes the editors show, and the whole picture of a popup, which its approver reads. */
const LIBRARY_PICTURE_SIZES: ReadonlySet<string> = new Set([
  'desktop-small',
  'mobile-small',
  'popup-small',
  'popup',
]);

/** A picture of the slide library as buyers get it: only of the Market of this host. */
const isLibraryPicture = (path: readonly string[], marketId: string): boolean =>
  path.length === 5 &&
  path[0] === 'storefront' &&
  path[1] === 'slide-images' &&
  path[2] === marketId &&
  UUID.test(path[3] ?? '') &&
  LIBRARY_PICTURE_SIZES.has(path[4] ?? '');

function isAllowed(method: string, path: readonly string[], marketId: string): boolean {
  if (ALLOWED[method]?.has(path.join('/')) === true) return true;
  if (method === 'GET' && isLibraryPicture(path, marketId)) return true;
  if (pageRouteOf(method, path) !== undefined) return true;
  return (ALLOWED_WITH_ID[method] ?? []).some((template) => {
    const parts = template.split('/');
    return (
      parts.length === path.length &&
      parts.every((part, index) =>
        part === ':id' ? UUID.test(path[index] ?? '') : part === path[index],
      )
    );
  });
}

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
 * The notice reads the bell polls from a hidden tab. Only on these does the header that says so
 * cross to the API, which then does not count the request as the admin's activity.
 */
const BACKGROUND_POLL_HEADER = 'x-background-poll';
const BACKGROUND_POLLS: ReadonlySet<string> = new Set([
  'notifications/admin/notices',
  'notifications/admin/notices/unread-count',
]);

/** Response headers that cross back to the browser (Set-Cookie is handled on its own). */
const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'retry-after',
  // The product, payout and Sales list exports (CSV or XLSX) and the import report CSV arrive as attachments with a file name the API made.
  'content-disposition',
] as const;

/** The API issues the correlation id and returns it in this header (ADR-0034 decision 3). */
const CORRELATION_HEADER = 'x-correlation-id';

/** One structured line per failed relay: ids and codes only, never a body, cookie or token. */
export type RelayLog = (line: Record<string, string | number>) => void;
const stdoutLog: RelayLog = (line) => console.log(JSON.stringify(line));

const MAX_BODY_BYTES = 16 * 1024;
/** The blocked words XLSX import: a file of at most 45,000 bytes as base64 plus the closed body. */
const BLOCKED_WORDS_IMPORT_PATH = /^settings\/admin\/content\/blocked-words\/import(\/check)?$/;
const MAX_BLOCKED_WORDS_IMPORT_BODY_BYTES = 62 * 1024;
/**
 * The import upload carries a file of at most 10 MiB as base64 (about 14 MB). The API accepts
 * 14500 kB for this one path and checks the real size itself; every other path keeps 16 KB.
 */
const UPLOAD_PATH = 'catalog/admin/platform-imports';
/** A blog post's draft: up to 200 blocks of plain text, so more than the usual cap, still under the API's 64 kB JSON limit (blog). */
const BLOG_DRAFT_PATH = /^blog\/admin\/posts\/[0-9a-f-]{36}\/draft$/i;
const MAX_BLOG_DRAFT_BYTES = 60 * 1024;
const MAX_UPLOAD_BODY_BYTES = 14_500 * 1024;
/**
 * Whole documents of plain values that can pass 16 KB: a page's layout (20 sections, 40 modules),
 * the footer (32 links with addresses), a mega menu, a slider and the claim terms of every language (200 a language).
 * Under the API's 64 kB JSON limit, like the blog draft.
 */
const PAGE_LAYOUT_PATH = /^storefront\/admin\/pages\/[a-z0-9-]{1,36}\/draft\/layout$/i;
const FOOTER_DRAFT_PATH = 'storefront/admin/footer/draft';
/** A site menu's document may be 32 KiB (storefront domain/site-menu.ts). */
const SITE_MENU_DRAFT_PATH = /^storefront\/admin\/site-menus\/(?:left|browse)\/draft$/;
/** A mega menu's draft: up to 150 entries with labels and addresses (storefront). */
const MEGA_MENU_DRAFT_PATH = /^storefront\/admin\/mega-menus\/[0-9a-f-]{36}\/draft$/i;
/** The menu of up to 100 pages in one save (storefront). */
const MEGA_MENU_PAGES_PATH = 'storefront/admin/mega-menu-settings/pages';
/** A slider's draft: up to 30 slides with their texts and a picture per language (storefront). */
const SLIDER_DRAFT_PATH = /^storefront\/admin\/sliders\/[0-9a-f-]{36}\/draft$/i;
/** A new slider from a slider file carries a whole document, as a draft does (slider PR 4.2). */
const SLIDERS_PATH = 'storefront/admin/sliders';
const CLAIM_TERMS_COUNT_PATH = 'catalog/admin/claim-terms/impact-count';
/** A certificate type is saved whole: its wording, guide, requirements and checks per language. */
const CERT_TYPE_SAVE_PATH = /^certification\/admin\/types(?:\/[0-9a-f-]{36}\/revisions)?$/i;
/** A brand's page: its short description in every language, 1,000 characters each (catalog). */
const BRAND_PAGE_PATH = /^catalog\/admin\/brands\/[0-9a-f-]{36}\/page$/i;
const MAX_DOCUMENT_BODY_BYTES = 60 * 1024;
/** Every part of an email, saved or shown at once: the API takes at most 48,000 bytes of it (notifications). */
const MAIL_TEXT_WORDS_PATH =
  /^notifications\/admin\/mail-texts\/[a-z0-9.-]{1,100}\/(?:draft|preview)$/;
/**
 * A category image (categories C3c) is a picture of at most 4 MiB as base64 (about 5.6 MB). The API
 * accepts 5800 kB for this one route and checks the real size itself.
 */
const CATEGORY_IMPORT_PATH = /^catalog\/admin\/category-tree\/import\/(?:dry-run|apply)$/;
const CATEGORY_IMAGE_PATH = /^catalog\/admin\/categories\/[0-9a-f-]{36}\/image$/i;
const MAX_IMAGE_BODY_BYTES = 5_800 * 1024;
/**
 * A manufacturer certificate's document (certification) is a file of at most 10 MiB as base64
 * (about 14 MB). The API accepts 14500 kB for this one route and checks the real size itself.
 */
const CERT_DOCUMENT_PATH =
  /^certification\/admin\/product-certificates\/[0-9a-f-]{36}\/documents$/i;
/**
 * The translator's file (languages, translation plan 0.6): at most 10 MiB as base64. The API
 * accepts 14500 kB for this one route and checks the real size itself.
 */
const TRANSLATIONS_IMPORT_PATH = 'languages/admin/translations/import';
/** The upload paths whose body is read only for a request that carries an admin session cookie. */
const needsCookieBeforeBody = (target: string): boolean =>
  target === TRANSLATIONS_IMPORT_PATH || CERT_DOCUMENT_PATH.test(target);
/** A platform product photo upload (catalog, P1): the same base64 photo cap. */
const PRODUCT_IMAGE_PATH = /^catalog\/admin\/platform-products\/[0-9a-f-]{36}\/images$/i;
/** A blog media library upload (blog): the same base64 picture cap. */
const BLOG_MEDIA_PATH = 'blog/admin/media';
/** A brand logo or header upload (catalog, brands v2 phase 2): the same base64 picture cap. */
const BRAND_IMAGES_PATH = 'catalog/admin/brands/images';
/** A site logo picture upload (storefront Appearance): the same base64 picture cap. */
const SITE_LOGO_IMAGES_PATH = 'storefront/admin/appearance/logo/images';
/** The SEO tab pictures (storefront SEO): the share image (5 MiB) and the site icon (2 MiB): the 7.2 MB base64 cap of a 5 MiB file. */
const SEO_IMAGE_PATH = /^storefront\/admin\/seo-images\/(share|site-icon)$/;
/** A slide library picture (wide, and tall if wanted; the panel shrinks each before it is sent). */
const SLIDE_IMAGES_PATH = 'storefront/admin/slide-images';
/** Check a photo (catalog, photo studio 3g): the same base64 picture cap. */
const PHOTO_MARK_CHECK_PATH = 'catalog/admin/photo-studio/check-photo';
/** One picture of an import's photo step (catalog, photo studio phase 3h): the same base64 cap. */
const IMPORT_PHOTO_PATH = /^catalog\/admin\/platform-imports\/[0-9a-f-]{36}\/photos$/i;

/**
 * The customer export (customers) names up to 1000 ticked ids of 36 characters (about 40 kB as
 * JSON); more go as the list's filter. The API caps the ids itself.
 */
const CUSTOMERS_EXPORT_PATH = 'customers/admin/export';
/** The attributions export takes up to 1000 ticked ids (customers, phase 4a): the same cap. */
const ATTRIBUTIONS_EXPORT_PATH = 'customers/admin/seller-attributions/export';
const MAX_EXPORT_BODY_BYTES = 48 * 1024;
/**
 * A promotion (promotions, marketing plan PR 0.4) names up to 500 products and 100 stores by id:
 * about 24 kB as JSON. The same body goes with the test cart. The API caps the ids itself.
 */
const PROMOTION_PATH = /^promotions\/admin\/(preview-quote|promotions(\/[0-9a-f-]{36})?)$/i;
/** The email change of a customer carries one address (at most 254 characters): 1 KB is plenty. */
const EMAIL_CHANGE_PATH = /^customers\/admin\/customers\/[0-9a-f-]{36}\/email$/i;
const MAX_EMAIL_CHANGE_BODY_BYTES = 1024;
/** Adding or removing up to 1000 ticked customers of a group (customers, phase 2a): the same cap. */
const GROUP_MEMBERS_PATH = /^customers\/admin\/groups\/[0-9a-f-]{36}\/members\/(add|remove)$/i;

/**
 * The lawyer's sign-off of the legal pages (languages, ADR-0068) carries a PDF of at most 5 MiB as base64
 * (about 7 MB). The API accepts 7200 kB for this one route and checks the real size itself.
 */
const LEGAL_SIGN_OFF_PATH = 'languages/admin/legal-sign-offs';
const MAX_SIGN_OFF_BODY_BYTES = 7_200 * 1024;

/** A fleet's invoice file (shipping): at most 5 MiB as base64, the same cap as the API's routes. */
const COURIER_INVOICE_FILE_PATHS: ReadonlySet<string> = new Set([
  'shipping/admin/courier-invoices',
  'shipping/admin/courier-invoices/file-columns',
]);
const MAX_COURIER_INVOICE_BODY_BYTES = 7_200 * 1024;

/**
 * An evidence file of a GST change (sellers) or a letter of the tax adviser (tax): at most 5 MiB as
 * base64, the API's own cap.
 */
const TAX_EVIDENCE_PATH =
  /^(?:sellers\/admin\/[0-9a-f-]{36}\/tax-registration\/evidence|tax\/admin\/adviser-letters)$/i;

/** The body cap of a request: the larger upload caps on their own paths, 16 KB for the rest. */
function bodyCapOf(method: string, target: string): number {
  if (method === 'POST' && target === UPLOAD_PATH) return MAX_UPLOAD_BODY_BYTES;
  if ((method === 'POST' || method === 'PATCH') && PROMOTION_PATH.test(target)) {
    return MAX_EXPORT_BODY_BYTES;
  }
  if (method === 'POST' && target === CUSTOMERS_EXPORT_PATH) return MAX_EXPORT_BODY_BYTES;
  if (method === 'POST' && target === ATTRIBUTIONS_EXPORT_PATH) return MAX_EXPORT_BODY_BYTES;
  if (method === 'POST' && GROUP_MEMBERS_PATH.test(target)) return MAX_EXPORT_BODY_BYTES;
  if (method === 'PUT' && EMAIL_CHANGE_PATH.test(target)) return MAX_EMAIL_CHANGE_BODY_BYTES;
  if (method === 'PUT' && BLOG_DRAFT_PATH.test(target)) return MAX_BLOG_DRAFT_BYTES;
  if (method === 'PUT' && PAGE_LAYOUT_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'PUT' && BRAND_PAGE_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if ((method === 'PUT' || method === 'POST') && MAIL_TEXT_WORDS_PATH.test(target)) {
    return MAX_DOCUMENT_BODY_BYTES;
  }
  if (method === 'PUT' && target === FOOTER_DRAFT_PATH) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'PUT' && SITE_MENU_DRAFT_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'PUT' && MEGA_MENU_DRAFT_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'PUT' && target === MEGA_MENU_PAGES_PATH) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'PUT' && SLIDER_DRAFT_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'POST' && target === SLIDERS_PATH) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'POST' && target === CLAIM_TERMS_COUNT_PATH) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'POST' && CERT_TYPE_SAVE_PATH.test(target)) return MAX_DOCUMENT_BODY_BYTES;
  if (method === 'POST' && CATEGORY_IMPORT_PATH.test(target)) return MAX_UPLOAD_BODY_BYTES;
  if (method === 'PUT' && CATEGORY_IMAGE_PATH.test(target)) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && CERT_DOCUMENT_PATH.test(target)) return MAX_UPLOAD_BODY_BYTES;
  if (method === 'POST' && target === TRANSLATIONS_IMPORT_PATH) return MAX_UPLOAD_BODY_BYTES;
  if (method === 'POST' && PRODUCT_IMAGE_PATH.test(target)) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && target === BLOG_MEDIA_PATH) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && target === SITE_LOGO_IMAGES_PATH) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && target === BRAND_IMAGES_PATH) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && target === SLIDE_IMAGES_PATH) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && SEO_IMAGE_PATH.test(target)) return MAX_SIGN_OFF_BODY_BYTES;
  if (method === 'POST' && target === PHOTO_MARK_CHECK_PATH) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && IMPORT_PHOTO_PATH.test(target)) return MAX_IMAGE_BODY_BYTES;
  if (method === 'POST' && target === LEGAL_SIGN_OFF_PATH) return MAX_SIGN_OFF_BODY_BYTES;
  if (method === 'POST' && TAX_EVIDENCE_PATH.test(target)) return MAX_SIGN_OFF_BODY_BYTES;
  if (method === 'POST' && COURIER_INVOICE_FILE_PATHS.has(target)) {
    return MAX_COURIER_INVOICE_BODY_BYTES;
  }
  if (method === 'POST' && BLOCKED_WORDS_IMPORT_PATH.test(target)) {
    return MAX_BLOCKED_WORDS_IMPORT_BODY_BYTES;
  }
  return MAX_BODY_BYTES;
}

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

/**
 * Set on every answer of the relay itself. The panel's `proxy.ts` does not run for `/api/` (its
 * body buffer would cut a large upload), so the one header a file download needs, `nosniff`, is
 * set here: a CSV or workbook from the API is never read as another type.
 */
const withSafetyHeaders = (headers: Record<string, string>): Record<string, string> => ({
  ...headers,
  'x-content-type-options': 'nosniff',
});

const jsonError = (status: number, code: string): Response =>
  new Response(JSON.stringify({ statusCode: status, code }), {
    status,
    headers: withSafetyHeaders({
      'content-type': 'application/json',
      'cache-control': 'no-store',
    }),
  });

const notFound = (): Response =>
  new Response(null, {
    status: 404,
    headers: withSafetyHeaders({ 'cache-control': 'no-store' }),
  });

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
async function readCapped(request: Request, limit: number): Promise<string | null> {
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
  // A cheap filter, not an authentication check: a large upload body is read only for a
  // request that carries an admin session cookie, so a caller with no cookie at all cannot make
  // the relay buffer 14.5 MB. A forged cookie still passes here; the API checks the session.
  if (
    request.method === 'POST' &&
    needsCookieBeforeBody(target) &&
    !/(?:^|;\s*)__Host-session-admin-[^=;]*=/.test(request.headers.get('cookie') ?? '')
  ) {
    return jsonError(401, 'session.invalid');
  }
  const bodyCap = bodyCapOf(request.method, target);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > bodyCap) return jsonError(413, 'request.too-large');
  let body: string | undefined;
  if (request.method !== 'GET') {
    // Read the stream with a hard cap, so a chunked body without Content-Length is refused too.
    const read = await readCapped(request, bodyCap);
    if (read === null) return jsonError(413, 'request.too-large');
    body = read;
  }
  if (badScope(request.method, target, request.url)) return jsonError(400, 'validation.failed');
  if (request.method === 'GET' && malformedSalesExport(target, request.url)) {
    return jsonError(400, 'request.invalid');
  }
  const refused = strictQueryRefusal(request.method, target, request.url);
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
      `${config.apiBaseUrl}/${target}${upstreamQuery(request.method, target, request.url)}`,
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
  // Session answers must never be cached; the API sets no-store itself, this is the default.
  headers.set('cache-control', upstream.headers.get('cache-control') ?? 'private, no-store');
  headers.set('x-content-type-options', 'nosniff');
  for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(upstream.status === 204 ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    headers,
  });
}
