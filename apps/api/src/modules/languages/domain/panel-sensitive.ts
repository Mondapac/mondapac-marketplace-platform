import { PANEL_KEY_PREFIX, panelOfKey, type Panel } from '@mondapac/translation-kit';

// Which panel texts need a second person (ADR-0068 decision 6, approved by the owner on
// 25 Dec 2026). A panel is read by sellers and admins, not by a buyer who relies on a claim, so the
// claim-word rule of the site does not decide it. This list does: seller declarations, certificate
// decisions, money, and every text about deleting or removing.
// `panel-sensitive.spec.ts` also reads the English: a question such as "Delete this account?" that is
// not on the list fails the test.
//
// OWNER NOTE. The owner of the project decides what is on this list. Adding a prefix is always
// allowed. Taking one away, or making one narrower, needs the owner's word first, because texts
// under it are then shown after one person's work. A new page that states a promise of a seller,
// decides about a certificate or moves money adds its prefix here in the same pull request.
//
// A change here counts from the next save of a text: rows saved before keep the mark they have.

/**
 * Prefixes of the keys inside a panel's message file, by the reason they are sensitive. `deletes` holds
 * only what the rule below cannot see: places whose key does not say that something is deleted.
 */
export const PANEL_SENSITIVE_PREFIXES: Readonly<
  Record<
    Panel,
    Readonly<Record<'declarations' | 'certificates' | 'money' | 'deletes', readonly string[]>>
  >
> = {
  seller: {
    declarations: [
      'sellers.business.tax.',
      'sellers.submit.',
      'certification.form.claim',
      'certification.form.correct',
      'certification.form.declaration.',
      'catalog.badges.',
      'catalog.edit.food.',
      'catalog.edit.food-verify.',
      'catalog.offer.attest',
      'catalog.offer.not-attested',
      'catalog.offer-edit.attestation',
      'store-settings.handled-allergens.',
    ],
    certificates: [
      'certification.add.',
      'certification.approved.',
      'certification.changes.',
      'certification.declined.',
      'certification.edit-warning.',
      'certification.expired',
      'certification.expiring.',
      'certification.form.requirements',
      'certification.history.',
      'certification.issuer-not-recognised.',
      'certification.renewal-',
      'certification.review.',
      'certification.withdraw.',
    ],
    money: [
      'campaigns.dialog.',
      'campaigns.terms.',
      'customers.perks.cashback.',
      'customers.perks.commission.',
      'disputes.',
      'earnings.',
      'orders.reject.',
      'orders.unavailable.',
      'payout.',
      'payouts.held.',
      'payouts.history.',
      'payouts.next.',
      'referrals.terms.',
    ],
    deletes: [],
  },
  admin: {
    declarations: ['offer-review.decide.checklist.'],
    certificates: [
      'catalog.productForm.certs.',
      'certificates.issuers.activate.',
      'certificates.issuers.close.',
      'certificates.issuers.derecognise.',
      'certificates.issuers.expert.',
      'certificates.issuers.proposal.',
      'certificates.issuers.reactivate.',
      'certificates.requests.answer.',
      'certificates.review.check',
      'certificates.review.confirmation.',
      'certificates.review.decision.',
      'certificates.review.outcome.',
      'certificates.review.reason.',
      'certificates.review.scope.',
      'certificates.types.conditions.',
      'certificates.types.creation.',
      'certificates.types.deactivate.',
      'certificates.types.policy.',
      'certificates.types.proposal.',
      'certificates.types.reactivate.',
      'certificates.types.revise.',
      'certificates.types.self.',
    ],
    money: [
      'buyer-referral.panel.',
      'commission-settings.',
      'commission.back',
      'commission.categories-review',
      'commission.change-title',
      'commission.general-now',
      'commission.new-rate',
      'commission.notice',
      'commission.own-switch',
      'commission.review-title',
      'commission.steps',
      'commission.waits-note',
      'coupons.bulk-cancel.',
      'coupons.cancel.',
      'coupons.give.',
      'coupons.pending.',
      'delivery-costs.invoices.check.confirm.',
      'delivery-costs.invoices.lines.ask.',
      'disputes.decision.',
      'disputes.part.',
      'disputes.review.',
      'orders.actions.',
      'payments.accounts.close.',
      'payments.accounts.report.',
      'payouts.account.',
      'payouts.approval.',
      'payouts.approve',
      'payouts.list.hold.',
      'payouts.outcome.',
      'payouts.seller.holds.list.dialog.',
      'payouts.seller.holds.place',
      'payouts.seller.holds.release',
      'payouts.seller.holds.scope.',
      'payouts.seller.terms.',
      'payouts.why.',
      'pricing.holds.dialog.',
      'promotions.dialog.',
      'refund-limits.',
      'system-requests.decide.',
      'tax-answers.',
      'tax.',
      'wallet.credit.',
      'wallet.list.approve',
      'wallet.list.reject',
      'wallet.meaning.',
      'wallet.reason.',
      'wallet.result.',
      'wallet.settings.',
      'wallet.settle.',
    ],
    deletes: [
      'account-deletion.buyer.',
      'account-deletion.cancel-request.',
      'account-deletion.reason.',
      'account-deletion.settings.confirm.',
      'blog.publish.unschedule',
      'business-activities.page.confirm.',
      'catalog.productForm.discard.',
      'catalog.version.photos.take-down',
      'dashboard.kpis.target.editor.clear',
      'law-rules.',
      'sellers.register-name.confirm.',
      'ship-to-retention.',
    ],
  },
};

/** A filter taken off a list deletes nothing. */
const LIST_CHROME = /(?:^|\.)(?:chip-remove|filter\.remove)$/u;

/**
 * A text about deleting or removing something, on any page: a name in the key holds the word. This
 * is a rule and not a list, so the dialogs of a new page are covered from their first day.
 */
const DELETES = /(?:^|[.-])(?:delete|remove|retire|revoke|void)(?=[.-]|$)/u;

/** The rules above as one text: what a reader is shown depends on them, so a cache tag names them. */
export const PANEL_SENSITIVE_RULES = JSON.stringify([
  PANEL_SENSITIVE_PREFIXES,
  LIST_CHROME.source,
  DELETES.source,
]);

export type PanelSensitiveReason = keyof (typeof PANEL_SENSITIVE_PREFIXES)[Panel];

/** Why a panel text is sensitive; empty when it is not, and for a key that belongs to no panel. */
export function panelSensitiveReasons(catalogueKey: string): readonly PanelSensitiveReason[] {
  const panel = panelOfKey(catalogueKey);
  if (panel === null) return [];
  const key = catalogueKey.slice(PANEL_KEY_PREFIX[panel].length);
  const lists = Object.entries(PANEL_SENSITIVE_PREFIXES[panel]) as [
    PanelSensitiveReason,
    readonly string[],
  ][];
  const reasons = lists.flatMap(([reason, list]) =>
    list.some((prefix) => key.startsWith(prefix)) ? [reason] : [],
  );
  if (!reasons.includes('deletes') && DELETES.test(key) && !LIST_CHROME.test(key))
    reasons.push('deletes');
  return reasons;
}

/** Whether a panel text needs a second person. False for a key that belongs to no panel. */
export const isSensitivePanelKey = (catalogueKey: string): boolean =>
  panelSensitiveReasons(catalogueKey).length > 0;
