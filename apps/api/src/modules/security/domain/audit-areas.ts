// The Area and the kind of every audited action (Audit log upgrade, PR 1.2), for the filters and the
// views of the Activity page. An action is `<module>.<subject>.<verb>`; its subject decides the area.
// The contract test (test/contracts/audit-action-words.contract.spec.ts) fails when an action has none.

export const AUDIT_AREAS = [
  'access',
  'sellers',
  'customers',
  'catalogue',
  'certificates',
  'orders',
  'delivery',
  'money',
  'tax',
  'marketing',
  'memberships',
  'content',
  'languages',
  'ai',
  'analytics',
  'settings',
] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

/**
 * What an action is: something changed, someone looked at protected data, took a copy of it, or the
 * platform refused or could not do it. An admin who rejects a request is a change.
 */
export const AUDIT_ACTION_KINDS = ['change', 'view', 'export', 'refusal'] as const;
export type AuditActionKind = (typeof AUDIT_ACTION_KINDS)[number];

/** A module whose actions all belong to one area. */
const AREA_OF_MODULE: ReadonlyMap<string, AuditArea> = new Map([
  ['agents', 'sellers'],
  ['assistant', 'ai'],
  ['blog', 'content'],
  ['catalog', 'catalogue'],
  ['certification', 'certificates'],
  ['commission-payouts', 'money'],
  ['customers', 'customers'],
  ['inventory', 'catalogue'],
  ['languages', 'languages'],
  ['lists', 'settings'],
  ['loyalty', 'marketing'],
  ['marketing', 'marketing'],
  ['memberships', 'memberships'],
  ['payments', 'money'],
  ['platform', 'access'],
  ['pricing', 'money'],
  ['promotions', 'marketing'],
  ['reviews', 'customers'],
  ['security', 'access'],
  ['shipping', 'delivery'],
  ['storefront', 'content'],
  ['system-requests', 'access'],
  ['tax', 'tax'],
  ['wallet', 'money'],
]);

/**
 * The subjects of a module with several areas. There is no default here on purpose: a new subject
 * fails the contract test until someone says where an admin looks for it.
 */
const SUBJECTS_OF_AREA: Readonly<
  Record<string, Partial<Readonly<Record<AuditArea, readonly string[]>>>>
> = {
  identity: {
    access: [
      'account',
      'account-role',
      'account-status',
      'admin-session',
      'admin-step-up',
      'agent-invitation',
      'agent-session',
      'invitation',
      'role',
      'second-factor',
      'seller-panel',
      'seller-second-factor-reset',
      'seller-step-up-policy',
    ],
    sellers: ['seller-access', 'seller-member', 'seller-owner', 'team-access'],
  },
  notifications: {
    content: ['automatic-mail', 'mail-text', 'mail-texts'],
    settings: ['email-sending', 'mail-block', 'support-contact'],
  },
  ordering: {
    orders: [
      'order',
      'payment-window',
      'pickup-code',
      'sales-list',
      'saved-filter',
      'seller-order',
    ],
    delivery: ['delivery', 'delivery-flag', 'ship-to', 'ship-to-retention'],
    money: ['customer-refunds', 'refund', 'refund-limit'],
  },
  reporting: {
    analytics: [
      'deliveries',
      'delivery-report',
      'marketplace-daily',
      'month-end-package',
      'seller-daily',
      'seller-goal',
    ],
    tax: ['own-tax-report', 'seller-tax-report'],
  },
  sellers: {
    sellers: [
      'activity-change-request',
      'activity-change-requests',
      'application-reminder',
      'business-activities',
      'business-details',
      'business-identity',
      'category-proposals',
      'cultures',
      'handled-allergens',
      'minimum-order',
      'minimum-order-limit',
      'offer-review-full-review',
      'offer-review-stop',
      'offer-review-trust',
      'order-alerts',
      'pickup-address',
      'pickup-details',
      'register',
      'seller',
      'seller-activity',
      'seller-culture',
      'seller-file',
      'seller-map',
      'store-hours',
      'store-image',
      'store-profile',
      'store-status',
    ],
    ai: ['ai-access'],
    content: ['blog-access'],
    delivery: ['service-area'],
    tax: ['tax-evidence', 'tax-registration', 'tax-report'],
  },
  settings: {
    settings: [
      'admin-alerts-urgent',
      'blocked-word',
      'blocked-word-category',
      'connection',
      'law-rule',
      'law-rule-hold',
      'law-rule-proposal',
      'market-setting',
      'market-text-setting',
      'reviews-blocked-word',
    ],
    ai: ['ai-cap', 'ai-evaluation', 'ai-in-house-model', 'ai-models', 'ai-playground'],
    analytics: ['monthly-revenue-target'],
    customers: ['reviews-team-group'],
    orders: ['order-acceptance-business-days', 'order-acceptance-hours', 'store-hours-busy-steps'],
    tax: ['tax-seller-threshold', 'tax-setting'],
  },
};

const AREA_OF_SUBJECT: ReadonlyMap<string, AuditArea> = new Map(
  Object.entries(SUBJECTS_OF_AREA).flatMap(([module, areas]) =>
    (Object.entries(areas) as [AuditArea, readonly string[]][]).flatMap(([area, subjects]) =>
      subjects.map((subject): [string, AuditArea] => [`${module}.${subject}`, area]),
    ),
  ),
);

/** The one area of an action; null for an action no rule above covers. */
export function areaOfAuditAction(action: string): AuditArea | null {
  const [module = '', subject = ''] = action.split('.');
  return AREA_OF_MODULE.get(module) ?? AREA_OF_SUBJECT.get(`${module}.${subject}`) ?? null;
}

const ACTIONS_OF_KIND: Readonly<Record<Exclude<AuditActionKind, 'change'>, readonly string[]>> = {
  view: [
    'certification.document.downloaded',
    'certification.history.viewed',
    'certification.issuer-request.document-downloaded',
    'certification.issuer-request.viewed',
    'certification.issuer.expert-reference-viewed',
    'certification.product-certificate.number-viewed',
    'certification.review-page.viewed',
    'commission-payouts.dispute.evidence-open',
    'customers.customer-address.revealed',
    'customers.customer-page.opened',
    'identity.account.sign-in-address-revealed',
    'identity.seller-owner.email-revealed',
    'identity.seller-panel.opened',
    'identity.seller-panel.viewed',
    'notifications.mail-block.looked-up',
    'security.audit-log.entry-viewed',
    'security.audit-log.viewed',
    'sellers.business-details.viewed',
    'sellers.business-identity.read-for-invoice',
    'sellers.pickup-address.read-by-buyer',
    'sellers.pickup-details.read-for-carrier',
    'sellers.seller-map.postcode-opened',
    'sellers.tax-evidence.downloaded',
    'tax.adviser-letter.download',
  ],
  export: [
    'commission-payouts.held-money.exported',
    'customers.customer-section.exported',
    'customers.customer-timeline.exported',
    'customers.customers.exported',
    'customers.seller-attributions.exported',
    'customers.seller-customers.exported',
    'languages.translations.exported',
    'loyalty.members.exported',
    'memberships.members.exported',
    'ordering.customer-refunds.exported',
    'ordering.sales-list.exported',
    'payments.customer-disputes.exported',
    'payments.customer-payments.exported',
    'reporting.deliveries.exported',
    'reporting.delivery-report.exported',
    'reporting.marketplace-daily.exported',
    'reporting.month-end-package.downloaded',
    'reporting.own-tax-report.exported',
    'reporting.seller-daily.exported',
    'reporting.seller-tax-report.exported',
    'security.audit-integrity.exported',
    'security.audit-log.exported',
    'sellers.activity-change-requests.exported',
    'sellers.seller-activity.exported',
  ],
  refusal: [
    'agents.join-code.dead',
    'identity.admin-step-up.refused',
    'payments.payout-pause.failed',
    'pricing.offer-write.refusals-suppressed',
    'pricing.offer-write.refused',
    'promotions.referral.release-stopped',
    'security.backup.failed',
  ],
};

const KIND_OF_ACTION: ReadonlyMap<string, AuditActionKind> = new Map(
  (Object.entries(ACTIONS_OF_KIND) as [AuditActionKind, readonly string[]][]).flatMap(
    ([kind, actions]) => actions.map((action): [string, AuditActionKind] => [action, kind]),
  ),
);

/** The kind of an action. The contract test refuses a view, an export or a refusal listed nowhere. */
export function kindOfAuditAction(action: string): AuditActionKind {
  return KIND_OF_ACTION.get(action) ?? 'change';
}

/** Every action with a kind of its own, for the contract test: none may name an action that is gone. */
export const AUDIT_ACTIONS_WITH_KIND: readonly string[] = [...KIND_OF_ACTION.keys()];
