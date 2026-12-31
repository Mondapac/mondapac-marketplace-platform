import type { AuditActionDefinition } from '@mondapac/shared-kernel';

// What a viewer of the admin Activity page may see of a record's fields (platform-audit.md 10,
// decision D3). A list row shows field names only. A record shows values, and only by the kind the
// action DECLARED in the catalogue: a field the catalogue does not declare, or a record of an
// action that is no longer registered, is named and never shown. An amount, a rate, points and a
// postcode need the key of the page of the owning module where that number lives.

type FieldKind = NonNullable<AuditActionDefinition['after']>[string];

/** One side of a field. The panel says "Not recorded" for absent and "None" for a null value. */
export type AuditFieldSide =
  | { readonly state: 'absent' }
  /** Recorded, and never shown: not declared, or a session or two-step proof. */
  | { readonly state: 'hidden' }
  /** Recorded, and shown to an admin who also holds the module's key. */
  | { readonly state: 'withheld' }
  | { readonly state: 'value'; readonly value: unknown };

export interface AuditFieldView {
  readonly name: string;
  /** The declared kind in the catalogue's words, such as `optional(money)`; null when undeclared. */
  readonly kind: string | null;
  readonly changed: boolean;
  readonly before: AuditFieldSide;
  readonly after: AuditFieldSide;
}

/** The two-step proof of an act: it says that a code was given, and is never a field of the page. */
const TWO_STEP_FIELDS: ReadonlySet<string> = new Set(['stepUpSessionId', 'stepUpVerifiedAt']);
/** Named, never shown. */
const NEVER_SHOWN: ReadonlySet<string> = new Set(['sessionId', 'keptSessionId']);
/** Whole numbers that are money, a rate or points by their name. */
const GUARDED_NUMBER =
  /(?:Bps|Minor|[mM]icroUsd|UsdCents|Amount|[pP]oints)$|^(?:bps|amount|marginValue|available|perMajor|baseRate|activitiesBudget|activitiesMonthCap|bandPercent)$/;
/**
 * Whole numbers with a plain name that hold money, a rate or points in these actions only. Every
 * whole number that neither rule guards is on the reviewed list of
 * test/contracts/audit-plain-numbers.json, so a new field is decided on, never shown by default.
 */
const GUARDED_IN: readonly (readonly [actionPrefix: string, field: string])[] = [
  ['commission-payouts.market-commission.', 'number'],
  ['commission-payouts.seller-setting.', 'number'],
  ['loyalty.points-limit.', 'number'],
  ['promotions.promotion-limit.', 'number'],
  ['settings.law-rule', 'values'],
];
/** One action holds every numeric setting of a Market: these of its targets are rates and amounts. */
const NUMBER_SETTING = 'settings.market-setting.number-changed';
const GUARDED_SETTING = /-(?:bps|amount|minor)$/;

function leafOf(kind: FieldKind): string {
  return kind.kind === 'optional' || kind.kind === 'listOf'
    ? leafOf(kind.of as FieldKind)
    : kind.kind;
}

/**
 * Whether a declared field is an amount, a rate, points or a postcode. Without a target, a field
 * that is one for some targets of the action counts.
 */
export function isGuardedField(
  action: string,
  name: string,
  kind: FieldKind,
  targetId: string | null,
): boolean {
  const leaf = leafOf(kind);
  if (leaf === 'money' || leaf === 'postcode') return true;
  if (leaf !== 'integer') return false;
  if (action === NUMBER_SETTING && name === 'value') {
    return targetId === null || GUARDED_SETTING.test(targetId);
  }
  return (
    GUARDED_NUMBER.test(name) ||
    GUARDED_IN.some(([prefix, field]) => field === name && action.startsWith(prefix))
  );
}

/**
 * The view keys a guarded value needs, all of them, by the beginning of the action; the longest
 * that fits decides. They are the keys of the owning module's own read of that number. An action no line names shows no guarded value to anybody. The contract test fails
 * when a guarded action has no line and is not listed as closed on purpose, when a key is not in
 * the registry, or when a key is of another module.
 */
export const AUDIT_VALUE_KEYS: readonly (readonly [actionPrefix: string, ...keys: string[]])[] = [
  ['assistant.settings.', 'assistant.settings.view'],
  ['commission-payouts.category-difference.', 'commission-payouts.market-commission.view'],
  ['commission-payouts.commission-rate.', 'commission-payouts.settlement.view'],
  ['commission-payouts.commission-reward.', 'commission-payouts.settlement.view'],
  ['commission-payouts.dispute.', 'commission-payouts.dispute.view'],
  ['commission-payouts.market-commission.', 'commission-payouts.market-commission.view'],
  ['commission-payouts.payout-terms.', 'commission-payouts.payout-terms.view'],
  ['commission-payouts.payout.', 'commission-payouts.payout.view'],
  [
    'commission-payouts.seller-setting.',
    'commission-payouts.payout-terms.view',
    'commission-payouts.settlement.view',
  ],
  ['loyalty.', 'loyalty.program.view'],
  ['loyalty.points.corrected', 'loyalty.member.view'],
  ['marketing.campaign.', 'marketing.campaign.view'],
  ['marketing.seller-referral-terms.', 'marketing.seller-referral.view'],
  ['ordering.order.', 'ordering.order.view'],
  ['ordering.refund-limit.', 'ordering.refund-limits.view'],
  ['ordering.refund.', 'ordering.order.view'],
  ['payments.transfer-permit.', 'payments.connected-account.view'],
  ['pricing.', 'pricing.price-hold.view'],
  ['promotions.', 'promotions.promotion.view'],
  ['promotions.first-order-settings.', 'promotions.settings.view'],
  ['promotions.promotion-limit.', 'promotions.settings.view'],
  ['promotions.referral-program.', 'promotions.referral.view'],
  ['promotions.referral.', 'promotions.referral.view'],
  ['sellers.minimum-order', 'sellers.seller.view'],
  ['sellers.seller-map.', 'sellers.seller.view', 'sellers.business-details.view'],
  ['settings.ai-', 'settings.ai-gateway.view'],
  ['settings.law-rule', 'settings.law-rules.view'],
  [NUMBER_SETTING, 'settings.agents.view'],
  ['settings.monthly-revenue-target.', 'settings.monthly-revenue-target.view'],
  ['settings.tax-seller-threshold.', 'settings.tax.view'],
  ['shipping.courier-invoice.', 'shipping.courier-invoice.view'],
  ['shipping.delivery-', 'shipping.delivery-settings.view'],
  ['tax.', 'tax.strategy.view'],
  ['wallet.', 'wallet.credit.view'],
  ['wallet.limit.', 'wallet.settings.view'],
];

/** The keys, or null: closed to everybody. */
export function auditValueKeysOf(action: string): readonly string[] | null {
  let best: (typeof AUDIT_VALUE_KEYS)[number] | null = null;
  for (const line of AUDIT_VALUE_KEYS) {
    if (action.startsWith(line[0]) && (best === null || line[0].length > best[0].length)) {
      best = line;
    }
  }
  return best === null ? null : best.slice(1);
}

/** Whether the action declares a value that needs a module's key, on this target or on any (null). */
export function hasGuardedValue(
  definition: AuditActionDefinition | undefined,
  targetId: string | null,
): boolean {
  if (definition === undefined) return false;
  return [definition.before, definition.after].some(
    (side) =>
      side !== null &&
      Object.entries(side).some(([name, kind]) =>
        isGuardedField(definition.action, name, kind as FieldKind, targetId),
      ),
  );
}

type Side = Readonly<Record<string, unknown>> | null;

/** Whether the row records that the admin gave a two-step code for the act. */
export function hasTwoStepProof(before: Side, after: Side): boolean {
  return [before, after].some((side) => typeof side?.stepUpVerifiedAt === 'string');
}

/** Field names of a list row, without the two-step proof. */
export function listedFieldNames(names: readonly string[]): readonly string[] {
  return names.filter((name) => !TWO_STEP_FIELDS.has(name));
}

/** The fields of one record, sorted by name, as this viewer may see them. */
export function fieldsOfEntry(
  definition: AuditActionDefinition | undefined,
  kinds: Readonly<Record<'before' | 'after', Readonly<Record<string, string>> | null>>,
  entry: { readonly targetId: string; readonly before: Side; readonly after: Side },
  mayViewGuarded: boolean,
): readonly AuditFieldView[] {
  const sideView = (side: 'before' | 'after', name: string): AuditFieldSide => {
    const recorded = entry[side];
    if (recorded === null || !Object.hasOwn(recorded, name)) return { state: 'absent' };
    const declared = definition?.[side];
    const kind =
      declared !== null && declared !== undefined && Object.hasOwn(declared, name)
        ? (declared[name] as FieldKind)
        : undefined;
    if (kind === undefined || NEVER_SHOWN.has(name)) return { state: 'hidden' };
    if (isGuardedField(definition!.action, name, kind, entry.targetId) && !mayViewGuarded)
      return { state: 'withheld' };
    return { state: 'value', value: recorded[name] };
  };
  const names = new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})]);
  return [...names]
    .filter((name) => !TWO_STEP_FIELDS.has(name))
    .sort()
    .map((name) => ({
      name,
      kind: own(kinds.after, name) ?? own(kinds.before, name),
      changed: JSON.stringify(entry.before?.[name]) !== JSON.stringify(entry.after?.[name]),
      before: sideView('before', name),
      after: sideView('after', name),
    }));
}

const own = (side: Readonly<Record<string, string>> | null, name: string): string | null =>
  side !== null && Object.hasOwn(side, name) ? side[name]! : null;
