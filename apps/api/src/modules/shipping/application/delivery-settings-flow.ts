import { err, ok, parseId, parseMoney, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ChangeScope, LastChanged } from '../../../platform/audit/change-trail';
import {
  auditCode,
  DeliverySettingsChanged,
  DeliverySettingsReverted,
  SellerDeliveryMethodsReverted,
  SellerDeliveryMethodsSet,
} from '../domain/audit';
import type { RevertOutcome, RevertRequest } from '../../system-requests';
import { applyDeliveryMargin, type PricedDelivery } from '../domain/delivery-margin';
import {
  DELIVERY_METHODS,
  isDeliveryMethod,
  type DeliveryMethod,
} from '../domain/delivery-methods';
import {
  checkChoice,
  evaluateMethods,
  formatCutoff,
  parseDeliverySettings,
  parseMethodSet,
  type ChoiceRefusal,
  type DeliverySettings,
  type SellerDeliveryAvailability,
} from '../domain/delivery-settings';
import { sellerIdsOf } from './seller-ids';
import {
  DELIVERY_REVIEW_AREA,
  DELIVERY_SETTINGS_SUBJECT_KIND,
  DELIVERY_SETTINGS_SUBJECT_REF,
  SELLER_METHODS_SUBJECT_KIND,
  deliveryReview,
  requestRef,
  reverterOf,
  settingsInputOf,
  settingsValues,
  unsupportedValues,
  type ShippingRequestRef,
  type ShippingReview,
} from './shipping-review';
import type { ActorId } from './ports/fleet-selection.repository';
import type { ShippingDependencies } from './shipping-dependencies';

// The delivery settings (delivery models, package 4): an admin switches methods on or off for the
// Market, sets the same-day cut-off, the scheduled days and window and the margin, and decides
// which methods each seller supports. Checkout and the basket read what a seller offers now.
// Authorization is the use case's access declaration; the admin functions re-check that the
// actor is an admin account (defence in depth). Every change is audited in the same unit.

type Field = { readonly path: string; readonly code: string };

export type DeliverySettingsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'shipping.seller-not-found' }
  /**
   * The settings changed since the admin read them: read again and retry. `lastChanged` is the
   * winning save, null when it cannot be read.
   */
  | {
      readonly code: 'shipping.delivery-settings-conflict';
      readonly lastChanged?: LastChanged | null;
    }
  | { readonly code: 'shipping.unavailable' };

/** The delivery rules page's read model: the view and the latest change. */
export interface DeliverySettingsPage extends DeliverySettingsView {
  /** Null while the defaults are in force and no seller's methods were set. */
  readonly lastChanged: LastChanged | null;
}

/**
 * The audit rows of the delivery rules page: the Market's settings and the methods set for a
 * seller (the page's last card). Both are Market-wide admin settings, so every target is read.
 */
export const DELIVERY_SETTINGS_CHANGES: ChangeScope = {
  actions: [
    DeliverySettingsChanged.action,
    SellerDeliveryMethodsSet.action,
    DeliverySettingsReverted.action,
    SellerDeliveryMethodsReverted.action,
  ],
  targetId: null,
  fixedFields: {
    [SellerDeliveryMethodsSet.action]: ['sellerMethods'],
    [SellerDeliveryMethodsReverted.action]: ['sellerMethods'],
  },
  ignoreKeys: ['requestId'],
  // The Market's rows hold `settingsShape` (method codes, minutes, margin, rounding). A seller's
  // methods row (`sellerMethods`) is not on the list: shown by name only.
  values: {
    sides: [
      'enabled',
      'sameDayCutoffMinutes',
      'scheduledDaysAhead',
      'scheduledWindowMinutes',
      'readyPrepMinutes',
      'marginKind',
      'marginValue',
      'roundingStepMinor',
    ],
  },
};

export interface DeliverySettingsView {
  readonly settings: DeliverySettings;
  /** The Market currency, in which a fixed margin and the rounding steps are counted. */
  readonly currency: string;
  /** The Market's own zone: the fallback of a seller without one. */
  readonly marketZone: string;
  /** Whether a save is reviewed in Admin Inbox › System requests: the page then asks for a note. */
  readonly review: ShippingReview;
  /** The review the save opened; null on a read, when delivery is not reviewed or nothing changed. */
  readonly request: ShippingRequestRef;
}

export interface SellerDeliveryMethodsView {
  readonly sellerId: Id<'Seller'>;
  /** What the seller supports, whatever the Market has on. */
  readonly supported: readonly DeliveryMethod[];
  /** What the Market has on, so a screen can show a method as "off for the platform". */
  readonly platformEnabled: Readonly<Record<DeliveryMethod, boolean>>;
  /** Whether a change is reviewed in Admin Inbox › System requests: the page then asks for a note. */
  readonly review: ShippingReview;
  /** The review the change opened; null on a read, when delivery is not reviewed or nothing changed. */
  readonly request: ShippingRequestRef;
}

const adminOf = (context: CallContext): ActorId | null => {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
};

const sellerIdOf = (value: unknown): Id<'Seller'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Seller'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

type AuditMethod = 'pickup' | 'instant' | 'same-day' | 'scheduled';
const auditMethods = (methods: readonly DeliveryMethod[]): AuditMethod[] =>
  methods.map((method) => auditCode<AuditMethod>(method));

/** What an audit row records of the settings. */
function settingsShape(settings: DeliverySettings) {
  const { margin } = settings;
  return {
    enabled: auditMethods(DELIVERY_METHODS.filter((method) => settings.enabled[method])),
    sameDayCutoffMinutes: settings.sameDayCutoffMinutes,
    scheduledDaysAhead: settings.scheduledDaysAhead,
    scheduledWindowMinutes: settings.scheduledWindowMinutes,
    readyPrepMinutes: settings.readyPrepMinutes,
    marginKind: margin.kind,
    marginValue:
      margin.kind === 'percent'
        ? margin.basisPoints
        : margin.kind === 'fixed'
          ? margin.amountMinor
          : 0,
    roundingStepMinor: settings.roundingStepMinor,
    version: settings.version,
  };
}

const viewOf = (
  deps: ShippingDependencies,
  context: CallContext,
  settings: DeliverySettings,
  review: ShippingReview,
  request: ShippingRequestRef,
): DeliverySettingsView => ({
  settings,
  currency: deps.policy.currency(context.market),
  marketZone: deps.policy.timeZone(context.market),
  review,
  request,
});

/** `view-delivery-settings`: the Market's settings (the defaults while nothing was saved). */
export function viewDeliverySettings(
  deps: ShippingDependencies,
  context: CallContext,
): Promise<Result<DeliverySettingsView, DeliverySettingsFailure>> {
  if (adminOf(context) === null) return Promise.resolve(err({ code: 'access.denied' }));
  return viewDeliverySettingsReviewed(deps, context);
}

async function viewDeliverySettingsReviewed(
  deps: ShippingDependencies,
  context: CallContext,
): Promise<Result<DeliverySettingsView, DeliverySettingsFailure>> {
  // Its own read-only unit, before this one (units do not nest).
  const review = await deliveryReview(deps, context);
  return deps.unitOfWork.run<DeliverySettingsView, DeliverySettingsFailure>(
    context.market,
    async () =>
      ok(viewOf(deps, context, await deps.deliverySettings.settings(context.market), review, null)),
    { readOnly: true },
  );
}

/**
 * `set-delivery-settings`: saves the whole set of settings; `expectedVersion` (0 before the
 * first save) guards a stale page, and a stale one is `shipping.delivery-settings-conflict`.
 */
export async function setDeliverySettings(
  deps: ShippingDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<DeliverySettingsView, DeliverySettingsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const isBody = typeof input === 'object' && input !== null && !Array.isArray(input);
  const version = isBody ? (input as Record<string, unknown>).expectedVersion : undefined;
  // The note is the review's, not a setting: it is checked by the recorder, not the parser.
  const { note, ...settingsBody } = isBody
    ? (input as Record<string, unknown>)
    : { note: undefined };
  const parsed = parseDeliverySettings(isBody ? settingsBody : input);
  const fields: Field[] = [
    ...(parsed.ok ? [] : parsed.fields),
    ...(typeof version === 'number' && Number.isInteger(version) && version >= 0
      ? []
      : [{ path: 'expectedVersion', code: 'range' }]),
  ];
  if (!parsed.ok || typeof version !== 'number' || fields.length > 0) {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  const reviewPolicy = await deliveryReview(deps, context);
  return deps.unitOfWork.run<DeliverySettingsView, DeliverySettingsFailure>(
    context.market,
    async () => {
      const before = await deps.deliverySettings.settings(context.market);
      if (before.version !== version) return err({ code: 'shipping.delivery-settings-conflict' });
      const saved = await deps.deliverySettings.saveSettings(
        context.market,
        {
          ...parsed.value,
          readyPrepMinutes: parsed.value.readyPrepMinutes ?? before.readyPrepMinutes,
        },
        version,
        admin,
        now,
      );
      if (saved === 'conflict') return err({ code: 'shipping.delivery-settings-conflict' });
      await deps.audit.record(
        context,
        DeliverySettingsChanged.entry('market', {
          before: settingsShape(before),
          after: settingsShape(saved),
        }),
      );
      // The change is live; its review opens in the same unit (a refusal rolls the change back).
      const review = await deps.review.openReview(context, {
        area: DELIVERY_REVIEW_AREA,
        subjectKind: DELIVERY_SETTINGS_SUBJECT_KIND,
        subjectRef: DELIVERY_SETTINGS_SUBJECT_REF,
        before: settingsValues(before),
        after: settingsValues(saved),
        note,
      });
      if (!review.ok) return err(review.error);
      return ok(viewOf(deps, context, saved, reviewPolicy, requestRef(review.value)));
    },
  );
}

async function readSellerMethods(
  deps: ShippingDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<Result<SellerDeliveryMethodsView, DeliverySettingsFailure>> {
  const review = await deliveryReview(deps, context);
  return deps.unitOfWork.run<SellerDeliveryMethodsView, DeliverySettingsFailure>(
    context.market,
    async () => {
      const [settings, unsupported] = await Promise.all([
        deps.deliverySettings.settings(context.market),
        deps.deliverySettings.unsupportedOf(context.market, [sellerId]),
      ]);
      const taken = new Set(unsupported.get(sellerId) ?? []);
      return ok({
        sellerId,
        supported: DELIVERY_METHODS.filter((method) => !taken.has(method)),
        platformEnabled: settings.enabled,
        review,
        request: null,
      });
    },
    { readOnly: true },
  );
}

/** `view-seller-delivery-methods`: what a seller supports (every method until an admin says otherwise). */
export async function viewSellerDeliveryMethods(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown },
): Promise<Result<SellerDeliveryMethodsView, DeliverySettingsFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const sellerId = sellerIdOf(input?.sellerId);
  if (sellerId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  const known = await deps.sellers.exists(context, sellerId);
  if (known === 'unavailable') return err({ code: 'shipping.unavailable' });
  if (!known) return err({ code: 'shipping.seller-not-found' });
  return readSellerMethods(deps, context, sellerId);
}

/** `set-seller-delivery-methods`: the methods the seller supports; the rest are taken away. */
export async function setSellerDeliveryMethods(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown; readonly supported: unknown; readonly note?: unknown },
): Promise<Result<SellerDeliveryMethodsView, DeliverySettingsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const sellerId = sellerIdOf(input?.sellerId);
  const supported = parseMethodSet(input?.supported);
  const fields: Field[] = [
    ...(sellerId === null ? [{ path: 'sellerId', code: 'format' }] : []),
    ...(supported === null ? [{ path: 'supported', code: 'value' }] : []),
  ];
  if (sellerId === null || supported === null) return err({ code: 'validation.failed', fields });
  const known = await deps.sellers.exists(context, sellerId);
  if (known === 'unavailable') return err({ code: 'shipping.unavailable' });
  if (!known) return err({ code: 'shipping.seller-not-found' });
  const now = deps.clock.now();
  const unsupported = DELIVERY_METHODS.filter((method) => !supported.includes(method));
  const reviewPolicy = await deliveryReview(deps, context);
  return deps.unitOfWork.run<SellerDeliveryMethodsView, DeliverySettingsFailure>(
    context.market,
    async () => {
      const before =
        (await deps.deliverySettings.unsupportedOf(context.market, [sellerId])).get(sellerId) ?? [];
      await deps.deliverySettings.setUnsupported(context.market, sellerId, unsupported, admin, now);
      await deps.audit.record(
        context,
        SellerDeliveryMethodsSet.entry(sellerId, {
          before: { unsupported: auditMethods(before) },
          after: { unsupported: auditMethods(unsupported) },
        }),
      );
      // The change is live; its review opens in the same unit (a refusal rolls the change back).
      const review = await deps.review.openReview(context, {
        area: DELIVERY_REVIEW_AREA,
        subjectKind: SELLER_METHODS_SUBJECT_KIND,
        subjectRef: sellerId,
        before: unsupportedValues(before),
        after: unsupportedValues(unsupported),
        note: input.note,
      });
      if (!review.ok) return err(review.error);
      const settings = await deps.deliverySettings.settings(context.market);
      return ok({
        sellerId,
        supported,
        platformEnabled: settings.enabled,
        review: reviewPolicy,
        request: requestRef(review.value),
      });
    },
  );
}

// ---------------------------------------------------------------------------------------------
// Reverts (Admin Inbox › System requests): run in the open unit of a reviewer's decision

const sameValues = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Restores the delivery settings before a rejected or withdrawn save, as a new version with its
 * audit row (naming the request), only while the Market still holds the settings after it.
 * Settings the rules no longer allow are gone.
 */
export async function revertDeliverySettings(
  deps: ShippingDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<RevertOutcome> {
  const admin = reverterOf(context);
  const restore = parseDeliverySettings(settingsInputOf(request.before));
  const expected = parseDeliverySettings(settingsInputOf(request.after));
  if (!restore.ok || !expected.ok) return 'gone';
  const current = await deps.deliverySettings.settings(context.market);
  const expectedSettings = {
    ...expected.value,
    readyPrepMinutes: expected.value.readyPrepMinutes ?? current.readyPrepMinutes,
  };
  if (!sameValues(settingsValues(current), settingsValues(expectedSettings))) {
    return 'changed-since';
  }
  const saved = await deps.deliverySettings.saveSettings(
    context.market,
    {
      ...restore.value,
      readyPrepMinutes: restore.value.readyPrepMinutes ?? current.readyPrepMinutes,
    },
    current.version,
    admin,
    deps.clock.now(),
  );
  if (saved === 'conflict') return 'changed-since';
  await deps.audit.record(
    context,
    DeliverySettingsReverted.entry('market', {
      before: settingsShape(current),
      after: { ...settingsShape(saved), requestId: request.requestId },
    }),
  );
  return 'reverted';
}

/** Methods of a stored `{unsupported: [...]}`, or null when it is not one. */
function unsupportedOfValues(values: unknown): readonly DeliveryMethod[] | null {
  const list = (values as { readonly unsupported?: unknown } | null)?.unsupported;
  if (!Array.isArray(list) || !list.every((item) => isDeliveryMethod(item))) return null;
  return DELIVERY_METHODS.filter((method) => list.includes(method));
}

/**
 * Restores the methods a seller supports before a rejected or withdrawn change, audited with the
 * request, only while the seller still holds the set after it. A seller that no longer exists is
 * gone. (Whether the seller exists is asked of the sellers module; an unreadable answer fails the
 * decision as a whole, so the request stays open.)
 */
export async function revertSellerDeliveryMethods(
  deps: ShippingDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<RevertOutcome> {
  const admin = reverterOf(context);
  const sellerId = sellerIdOf(request.subjectRef);
  const restore = unsupportedOfValues(request.before);
  const expected = unsupportedOfValues(request.after);
  if (sellerId === null || restore === null || expected === null) return 'gone';
  const known = await deps.sellers.exists(context, sellerId);
  if (known === 'unavailable') throw new Error('shipping: the sellers module cannot be read');
  if (!known) return 'gone';
  const current =
    (await deps.deliverySettings.unsupportedOf(context.market, [sellerId])).get(sellerId) ?? [];
  if (!sameValues(unsupportedValues(current), unsupportedValues(expected))) return 'changed-since';
  await deps.deliverySettings.setUnsupported(
    context.market,
    sellerId,
    restore,
    admin,
    deps.clock.now(),
  );
  await deps.audit.record(
    context,
    SellerDeliveryMethodsReverted.entry(sellerId, {
      before: { unsupported: auditMethods(current) },
      after: { unsupported: auditMethods(restore), requestId: request.requestId },
    }),
  );
  return 'reverted';
}

// ---------------------------------------------------------------------------------------------
// What a seller offers now (checkout, and the basket of package 5)

type OfferFailure = { readonly code: 'shipping.unavailable' };

/** A zone the polyfill can use, else null (a stored zone is checked at write; this is defence in depth). */
const usableZone = (zone: string | undefined, now: Temporal.Instant): string | null => {
  if (zone === undefined) return null;
  try {
    now.toZonedDateTimeISO(zone);
    return zone;
  } catch {
    return null;
  }
};

interface OfferFacts {
  readonly settings: DeliverySettings;
  readonly unsupported: ReadonlyMap<Id<'Seller'>, readonly DeliveryMethod[]>;
  readonly postcodes: ReadonlyMap<Id<'Seller'>, string>;
  readonly zones: ReadonlyMap<Id<'Seller'>, string>;
}

/** Reads the settings, the sellers' methods, their pickup addresses and zones; any failed read fails the whole. */
async function readOfferFacts(
  deps: ShippingDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<OfferFacts, OfferFailure>> {
  let stored: Pick<OfferFacts, 'settings' | 'unsupported'>;
  try {
    const read = await deps.unitOfWork.run<
      Pick<OfferFacts, 'settings' | 'unsupported'>,
      OfferFailure
    >(
      context.market,
      async () =>
        ok({
          settings: await deps.deliverySettings.settings(context.market),
          unsupported: await deps.deliverySettings.unsupportedOf(context.market, sellerIds),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    stored = read.value;
  } catch {
    return err({ code: 'shipping.unavailable' });
  }
  const [postcodes, zones] = await Promise.all([
    deps.pickups.postcodesOf(context, sellerIds),
    deps.pickups.zonesOf(context, sellerIds),
  ]);
  if (!postcodes.ok || !zones.ok) return err({ code: 'shipping.unavailable' });
  return ok({ ...stored, postcodes: postcodes.value, zones: zones.value });
}

function factsOf(
  deps: ShippingDependencies,
  context: CallContext,
  offer: OfferFacts,
  sellerId: Id<'Seller'>,
  now: Temporal.Instant,
) {
  const zone =
    usableZone(offer.zones.get(sellerId), now) ??
    usableZone(deps.policy.timeZone(context.market), now) ??
    'UTC';
  return {
    zone,
    facts: {
      settings: offer.settings,
      sellerUnsupported: new Set(offer.unsupported.get(sellerId) ?? []),
      hasPickupAddress: offer.postcodes.has(sellerId),
      now,
      zone,
    },
  };
}

/** What `readAvailability` knows of the asked sellers. */
export interface AvailabilityRead {
  readonly availability: ReadonlyMap<Id<'Seller'>, SellerDeliveryAvailability>;
  /** The Market's settings, for the margin of a quote. */
  readonly settings: DeliverySettings;
  /** The pickup postcode of each seller that has an approved pickup address. */
  readonly pickupPostcodes: ReadonlyMap<Id<'Seller'>, string>;
}

/**
 * The delivery methods each of up to 100 distinct sellers offers now, with the reason for every
 * one that is not, and what was read to say so. Platform off, then seller does not support it,
 * then the rule of the method (pickup address; same-day cut-off in the seller's zone). Any failed
 * read fails the whole, never "all open".
 */
export async function readAvailability(
  deps: ShippingDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<AvailabilityRead, OfferFailure>> {
  const offer = await readOfferFacts(deps, context, sellerIds);
  if (!offer.ok) return offer;
  const now = deps.clock.now();
  const availability = new Map<Id<'Seller'>, SellerDeliveryAvailability>();
  for (const sellerId of sellerIds) {
    const { zone, facts } = factsOf(deps, context, offer.value, sellerId, now);
    availability.set(sellerId, {
      sellerId,
      zone,
      methods: evaluateMethods(facts),
      sameDayCutoff: formatCutoff(offer.value.settings.sameDayCutoffMinutes),
      scheduledDaysAhead: offer.value.settings.scheduledDaysAhead,
      scheduledWindowMinutes: offer.value.settings.scheduledWindowMinutes,
    });
  }
  return ok({
    availability,
    settings: offer.value.settings,
    pickupPostcodes: offer.value.postcodes,
  });
}

/**
 * `delivery-availability`: for each asked seller (at most 100), the four delivery methods now
 * with the reason for every one that is unavailable. The answer is the same for every caller. A
 * failed read is `shipping.unavailable`, never "all open".
 */
export async function deliveryAvailability(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerIds: unknown },
): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerDeliveryAvailability>, DeliverySettingsFailure>> {
  const parsed = sellerIdsOf(input?.sellerIds);
  if (!parsed.ok) return parsed;
  if (parsed.value.length === 0) return ok(new Map());
  const read = await readAvailability(deps, context, parsed.value);
  return read.ok ? ok(read.value.availability) : read;
}

export interface DeliveryChoiceVerdict {
  readonly allowed: boolean;
  /** Why not: a method reason or a window reason; null when allowed. */
  readonly reason: ChoiceRefusal | null;
  /** Minutes the Market gives a seller to get a paid order ready. */
  readonly readyPrepMinutes: number;
}

const windowOf = (
  value: unknown,
): { start: Temporal.Instant; end: Temporal.Instant } | null | 'bad' => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'bad';
  const { start, end } = value as Record<string, unknown>;
  try {
    if (typeof start !== 'string' || typeof end !== 'string') return 'bad';
    return { start: Temporal.Instant.from(start), end: Temporal.Instant.from(end) };
  } catch {
    return 'bad';
  }
};

/**
 * `delivery-choice`: whether one seller order may be delivered the way the buyer chose: the
 * method is available now for the seller and, for scheduled, the window is one the Market offers.
 * The answer is the same for every caller. A failed read is `shipping.unavailable`.
 */
export async function deliveryChoice(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown; readonly method: unknown; readonly window: unknown },
): Promise<Result<DeliveryChoiceVerdict, DeliverySettingsFailure>> {
  const sellerId = sellerIdOf(input?.sellerId);
  const window = windowOf(input?.window);
  const fields: Field[] = [
    ...(sellerId === null ? [{ path: 'sellerId', code: 'format' }] : []),
    ...(isDeliveryMethod(input?.method) ? [] : [{ path: 'method', code: 'value' }]),
    ...(window === 'bad' ? [{ path: 'window', code: 'format' }] : []),
  ];
  if (sellerId === null || !isDeliveryMethod(input.method) || window === 'bad') {
    return err({ code: 'validation.failed', fields });
  }
  const offer = await readOfferFacts(deps, context, [sellerId]);
  if (!offer.ok) return offer;
  const { facts } = factsOf(deps, context, offer.value, sellerId, deps.clock.now());
  const reason = checkChoice(facts, { method: input.method, window });
  return ok({
    allowed: reason === null,
    reason,
    readyPrepMinutes: offer.value.settings.readyPrepMinutes,
  });
}

/**
 * `price-delivery`: what the buyer pays for a delivery whose fleet quote is `quote`: the quote
 * plus the Market's margin, rounded up to its step (`applyDeliveryMargin`). The quote must be in
 * the Market currency and not negative. Nothing is stored or audited.
 */
export async function priceDelivery(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly quote: unknown },
): Promise<Result<PricedDelivery, DeliverySettingsFailure>> {
  const currency = deps.policy.currency(context.market);
  const quote = parseMoney(
    (input?.quote as { amount?: unknown } | null | undefined)?.amount,
    (input?.quote as { currency?: unknown } | null | undefined)?.currency,
  );
  if (!quote.ok || quote.value.currency !== currency || quote.value.amount < 0n) {
    return err({ code: 'validation.failed', fields: [{ path: 'quote', code: 'value' }] });
  }
  try {
    const settings = await deps.unitOfWork.run<DeliverySettings, DeliverySettingsFailure>(
      context.market,
      async () => ok(await deps.deliverySettings.settings(context.market)),
      { readOnly: true },
    );
    if (!settings.ok) return settings;
    return ok(applyDeliveryMargin(quote.value, settings.value));
  } catch {
    return err({ code: 'shipping.unavailable' });
  }
}
