import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// The browser code of the wallet pages and the step-up dialog calls the relay with literal
// paths. This reads those calls from the source and sends each through the real relay, so a route
// the client uses but the allowlist lacks fails here (the relay answers 404 for it).
const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'AU' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};
const ID = '0190a000-0000-7000-8000-000000000001';
const src = path.join(import.meta.dirname, '..');
const files = [
  ...readdirSync(path.join(src, 'wallet'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'wallet', name)),
  // The Credit requests list's own folder: its approve and reject dialogs call the API.
  ...readdirSync(path.join(src, 'wallet', 'list'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'wallet', 'list', name)),
  ...readdirSync(path.join(src, 'disputes'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'disputes', name)),
  ...readdirSync(path.join(src, 'ledger'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'ledger', name)),
  ...readdirSync(path.join(src, 'money-checks'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'money-checks', name)),
  ...readdirSync(path.join(src, 'stripe-events'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'stripe-events', name)),
  ...readdirSync(path.join(src, 'reviews'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'reviews', name)),
  ...readdirSync(path.join(src, 'reviews', 'moderation-list'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'reviews', 'moderation-list', name)),
  ...readdirSync(path.join(src, 'payouts'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'payouts', name)),
  // The seller page's payout holds list (28) and commission ledger list (27).
  ...readdirSync(path.join(src, 'payouts', 'holds'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'payouts', 'holds', name)),
  // The orders of one payout.
  path.join(src, 'payouts', 'orders', 'payout-orders.tsx'),
  ...readdirSync(path.join(src, 'held-money'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'held-money', name)),
  path.join(src, 'commission', 'ledger-card.tsx'),
  ...readdirSync(path.join(src, 'commission', 'ledger'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'commission', 'ledger', name)),
  ...readdirSync(path.join(src, 'account-deletion'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'account-deletion', name)),
  // The Blog posts list (its other folders call the editor and review routes).
  ...readdirSync(path.join(src, 'blog'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'blog', name)),
  ...readdirSync(path.join(src, 'account-deletion', 'list'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'account-deletion', 'list', name)),
  ...readdirSync(path.join(src, 'orders'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'orders', name)),
  ...readdirSync(path.join(src, 'customers'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'customers', name)),
  // The helper the three Sales lists share (their saved filters).
  ...readdirSync(path.join(src, 'sales'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'sales', name)),
  ...readdirSync(path.join(src, 'sales', 'shipments'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'sales', 'shipments', name)),
  ...readdirSync(path.join(src, 'sales', 'delivery-costs'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'sales', 'delivery-costs', name)),
  ...readdirSync(path.join(src, 'sales', 'delivery-costs', 'report'))
    .filter((name) => /\.tsx?$/.test(name) && !/\.(spec|fixture)\./.test(name))
    .map((name) => path.join(src, 'sales', 'delivery-costs', 'report', name)),
  ...readdirSync(path.join(src, 'sales', 'delivery-costs', 'invoices'))
    .filter((name) => /\.tsx?$/.test(name) && !/\.(spec|fixture)\./.test(name))
    .map((name) => path.join(src, 'sales', 'delivery-costs', 'invoices', name)),
  ...readdirSync(path.join(src, 'sales', 'refunds'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'sales', 'refunds', name)),
  ...readdirSync(path.join(src, 'sales', 'invoices'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'sales', 'invoices', name)),
  ...readdirSync(path.join(src, 'lists-settings'))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.spec.'))
    .map((name) => path.join(src, 'lists-settings', name)),
  // The Offer review queue (risk-based Offer approval slice 5): the drawer's decisions and the
  // reload of one held edit. The flag dialogs build their paths in helpers, so bff.spec.ts checks them.
  path.join(src, 'offer-review', 'detail.tsx'),
  path.join(src, 'offer-review', 'queue.tsx'),
  // The post-publication review (slice 6): approve, take down and the row's own read.
  path.join(src, 'offer-review', 'post-review-detail.tsx'),
  path.join(src, 'offer-review', 'take-down-dialog.tsx'),
  path.join(src, 'step-up', 'step-up.tsx'),
];
const CALL = /(?:callApi|guarded)(?:<[^(]*>)?\(\s*'(GET|PUT|POST|DELETE)',\s*(['`])([^'`]+)\2/g;

function calls(): { method: string; target: string }[] {
  const found: { method: string; target: string }[] = [];
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(CALL)) {
      const method = match[1]!;
      const template = (match[3] ?? '').split('?')[0]!;
      // `${kind}` is approve or reject; any other placeholder is an id.
      // `${action}` is one of the five buyer-review moderation actions.
      // The Offer review drawer: an edit can also be rejected, a first publication cannot.
      // `${credits}` is what a take-back takes from: an admin's credit or a promotion's.
      const variants = template.includes('${credits}')
        ? ['credit-requests', 'promotion-credits'].map((of) => template.replace('${credits}', of))
        : template.startsWith('catalog/admin/offer-changes/') && template.includes('${action}')
          ? ['approve', 'request-changes', 'reject'].map((action) =>
              template.replace('${action}', action),
            )
          : template.startsWith('catalog/admin/offers/') && template.includes('${action}')
            ? ['approve', 'request-changes'].map((action) => template.replace('${action}', action))
            : template.includes('${kind}')
              ? ['approve', 'reject'].map((kind) => template.replace('${kind}', kind))
              : template.includes('${action}')
                ? ['publish', 'hide', 'restore', 'remove', 'dismiss-reports'].map((action) =>
                    template.replace('${action}', action),
                  )
                : [template];
      for (const variant of variants) {
        found.push({
          method,
          target: variant.replace(
            /\$\{encodeURIComponent\([^}]*\)\}|\$\{[^}]*\}/g,
            // An event of Stripe goes by its own id.
            template.startsWith('payments/admin/stripe-events/') ? 'evt_1AbCdEf' : ID,
          ),
        });
      }
    }
  }
  return found;
}

describe('every path the wallet, dispute, review moderation, account deletion, seller ledger and holds, blog posts list, shipments, refunds, invoices and step-up client code calls passes the relay allowlist', () => {
  const found = calls();

  it('finds the calls it is meant to check', () => {
    const keys = found.map((call) => `${call.method} ${call.target.replaceAll(ID, ':id')}`);
    expect(new Set(keys)).toEqual(
      new Set([
        'GET wallet/admin/settings',
        // Business activities v2, phase 5: the review checklist of a seller's first Offer.
        'GET catalog/admin/offers/:id/review-checklist',
        // Fulfilment phase 5: the Fleet board of the Shipments page.
        'GET shipping/admin/fleet-board',
        // Delivery cost report, PR 3.4: the courier invoices and the decisions on their lines.
        'GET shipping/admin/courier-invoices',
        'GET shipping/admin/courier-invoices/:id',
        'POST shipping/admin/courier-invoices/:id/lines/decisions',
        'PUT wallet/admin/settings',
        'GET wallet/admin/customers/:id',
        // Customers phase 2b, part A: the promotions a customer used.
        'GET promotions/admin/customers/:id/usages',
        'POST wallet/admin/credits',
        'GET wallet/admin/credit-requests',
        'POST wallet/admin/credit-requests/:id/approve',
        'POST wallet/admin/credit-requests/:id/reject',
        'GET wallet/admin/credit-summary',
        'GET wallet/admin/credit-requests/:id/take-back',
        'POST wallet/admin/credit-requests/:id/take-back',
        'GET wallet/admin/promotion-credits/:id/take-back',
        'POST wallet/admin/promotion-credits/:id/take-back',
        'POST wallet/admin/customers/:id/settlements',
        'GET wallet/admin/settlements/waiting',
        'POST wallet/admin/settlements/:id/approve',
        'POST wallet/admin/settlements/:id/reject',
        'GET commission-payouts/admin/disputes',
        'GET commission-payouts/admin/ledger',
        'GET reviews/admin/moderation/list',
        'GET reviews/admin/moderation/:id',
        'POST reviews/admin/moderation/:id/publish',
        'POST reviews/admin/moderation/:id/hide',
        'POST reviews/admin/moderation/:id/restore',
        'POST reviews/admin/moderation/:id/remove',
        'POST reviews/admin/moderation/:id/dismiss-reports',
        'POST reviews/admin/moderation/:id/photos/:id/remove',
        'GET commission-payouts/admin/disputes/:id',
        'POST commission-payouts/admin/disputes/:id/seller-orders/:id/decision',
        // Accounting 1.4: the money checks and the differences they found.
        'GET commission-payouts/admin/money-checks',
        'GET commission-payouts/admin/money-checks/differences',
        'GET commission-payouts/admin/money-checks/differences/:id',
        'POST commission-payouts/admin/money-checks/differences/:id/close',
        // Accounting 1.5: the Stripe events that were not applied, and running one again.
        'GET payments/admin/stripe-events',
        'GET payments/admin/stripe-events/evt_1AbCdEf',
        'POST payments/admin/stripe-events/evt_1AbCdEf/rerun',
        'GET commission-payouts/admin/dispute-totals',
        'GET commission-payouts/admin/dispute-owners',
        'GET commission-payouts/admin/disputes/:id/work',
        'PUT commission-payouts/admin/disputes/:id/owner',
        'POST commission-payouts/admin/disputes/:id/notes',
        'POST commission-payouts/admin/disputes/:id/seller-orders/:id/answer',
        'POST commission-payouts/admin/disputes/:id/seller-orders/:id/reminder',
        'POST commission-payouts/admin/disputes/:id/evidence-pack',
        'GET commission-payouts/admin/payouts',
        'GET commission-payouts/admin/payouts/:id',
        'POST commission-payouts/admin/payouts/:id/approve',
        'GET commission-payouts/admin/sellers/:id/payout-terms',
        'GET commission-payouts/admin/sellers/:id/payout-holds',
        'POST commission-payouts/admin/sellers/:id/payout-holds',
        'POST commission-payouts/admin/payout-holds/:id/release',
        'GET commission-payouts/admin/held-money',
        'GET commission-payouts/admin/sellers/:id/ledger',
        'POST identity/admin/step-up/verify',
        'POST catalog/admin/offer-changes/:id/approve',
        'POST catalog/admin/offer-changes/:id/request-changes',
        'POST catalog/admin/offer-changes/:id/reject',
        'POST catalog/admin/offers/:id/approve',
        'POST catalog/admin/offers/:id/request-changes',
        'GET catalog/admin/offer-changes/:id',
        'POST catalog/admin/offer-post-reviews/:id/approve',
        'POST catalog/admin/offer-post-reviews/:id/take-down',
        'GET catalog/admin/offer-post-reviews/:id',
        'POST ordering/admin/orders/:id/cancel',
        'POST ordering/admin/orders/:id/notes',
        'POST ordering/admin/orders/:id/seller-orders/:id/pickup-code/reissue',
        'POST ordering/admin/orders/:id/seller-orders/:id/delivery-check',
        'POST ordering/admin/orders/:id/seller-orders/:id/delivery-rebook',
        'POST ordering/admin/orders/:id/seller-orders/:id/refunds',
        'GET ordering/admin/orders',
        'GET blog/admin/posts',
        'GET ordering/admin/shipments',
        'GET reporting/admin/deliveries',
        'GET ordering/admin/refunds',
        'GET ordering/admin/documents',
        'GET ordering/admin/saved-filters',
        'POST ordering/admin/saved-filters',
        'PUT ordering/admin/saved-filters/:id',
        'DELETE ordering/admin/saved-filters/:id',
        'GET lists/admin/saved-filters',
        'POST lists/admin/saved-filters',
        'PUT lists/admin/saved-filters/order',
        'PUT lists/admin/saved-filters/:id',
        'DELETE lists/admin/saved-filters/:id',
        'GET customers/admin/account-deletion-settings',
        'PUT customers/admin/account-deletion-settings',
        'GET customers/admin/deletion-requests',
        'DELETE customers/admin/deletion-requests/:id',
        'POST customers/admin/buyers/:id/deletion-requests',
        'GET settings/admin/market-settings',
        'PUT settings/admin/market-settings',
        'POST customers/admin/list',
        'GET customers/admin/sellers/:id/customers/summary',
        'POST customers/admin/sellers/:id/customers/list',
        'POST customers/admin/seller-attributions/list',
        'POST customers/admin/seller-attributions/list/ids',
        'POST customers/admin/seller-attributions/decide',
        'POST sellers/admin/list',
        'GET customers/admin/saved-filters',
        'POST customers/admin/saved-filters',
        'PUT customers/admin/saved-filters/:id',
        'DELETE customers/admin/saved-filters/:id',
        'GET customers/admin/customers/:id',
        'POST customers/admin/customers/:id/tab-opened',
        // Customers phase 2a: groups, notes, activity and the name edit.
        'GET customers/admin/customers/:id/notes',
        'GET customers/admin/groups',
        'GET customers/admin/groups/:id',
        'POST customers/admin/customers/:id/activity',
        // Customers phase 2b, part C: the cart and behaviour reads (the eight super lists post to a
        // computed path; bff.spec.ts checks those and their exports one by one).
        'GET customers/admin/customers/:id/cart',
        'GET customers/admin/customers/:id/behaviour',
        'POST customers/admin/customers/:id/notes',
        'POST customers/admin/groups',
        'POST customers/admin/groups/preview',
        'POST customers/admin/groups/:id/members/add',
        'POST customers/admin/groups/:id/members/remove',
        'PUT customers/admin/customers/:id/display-name',
        'PUT customers/admin/customers/:id/email',
        'DELETE customers/admin/customers/:id/email-change',
        'PUT customers/admin/groups/:id',
        // Customers phase 2b, part B: account and security.
        'GET customers/admin/customers/:id/sessions',
        'GET customers/admin/customers/:id/addresses',
        'GET customers/admin/customers/:id/consent',
        'GET customers/admin/customers/:id/behaviour',
        'POST customers/admin/customers/:id/sign-ins',
        'POST customers/admin/customers/:id/sign-ins/:id/reveal',
        'POST customers/admin/customers/:id/sessions/end',
        'POST customers/admin/customers/:id/password-reset',
        'POST customers/admin/customers/:id/addresses/:id/reveal',
        'POST customers/admin/customers/:id/consent-history',
        'POST identity/admin/customers/:id/disable',
        'POST identity/admin/customers/:id/enable',
      ]),
    );
  });

  it.each(found.map((call) => [call.method, call.target] as const))(
    '%s %s is relayed, not refused as unknown',
    async (method, target) => {
      const upstream = vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response('{}', { status: 200 })),
      );
      const request = new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          host: 'admin.localhost:3002',
          origin: 'http://admin.localhost:3002',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: '{}' }),
      });
      const response = await relay(config, request, target.split('/'), upstream);
      expect(response.status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    },
  );
});
