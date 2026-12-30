import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { LegalFacade } from '../../legal';
import { CUSTOMER_PUSH_DEVICE_DAYS, type CustomerPushDevice } from '../domain/customer-push';
import { parsePushSubscription, type PushFieldError } from '../domain/push-device';
import { isActingAs } from './in-app-notice-flow';
import type { CustomerPushDeviceRepository } from './ports/customer-push-devices';
import type { MarketingMailRules } from './ports/marketing-mail-rules';
import type { NotificationsPolicy } from './ports/notifications-policy';
import type { PushSubscriptionSealer, PushTransport } from './ports/push-devices';

export interface CustomerPushDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly customerDevices: CustomerPushDeviceRepository;
  readonly sealer: PushSubscriptionSealer;
  readonly transport: Pick<PushTransport, 'publicKey'>;
  readonly legal: Pick<LegalFacade, 'ownPushConsent' | 'setOwnPushConsent'>;
  readonly policy: Pick<NotificationsPolicy, 'customerPushEnabled' | 'marketTimezone'>;
  readonly rules: MarketingMailRules;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The oldest renewal still kept: a device last confirmed before it is never sent to. */
export function customerPushEdge(clock: Clock): Temporal.Instant {
  return clock.now().subtract({ hours: CUSTOMER_PUSH_DEVICE_DAYS * 24 });
}

/** The key a customer's browser may subscribe with, or null while the Market or server has it off. */
export async function customerPublicKey(
  deps: Pick<CustomerPushDependencies, 'transport' | 'policy'>,
  context: CallContext,
): Promise<string | null> {
  return (await deps.policy.customerPushEnabled(context)) ? deps.transport.publicKey : null;
}

/** The signed-in customer of the request, or null: nobody else, and no acting-as session. */
export function pushCustomerOf(
  context: CallContext,
): { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> } | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'customer' || isActingAs(context)) {
    return null;
  }
  return { accountId: actor.accountId, sessionId: actor.sessionId };
}

/** What a browser sends of itself. */
export interface CustomerPushBrowser {
  readonly endpoint: unknown;
  readonly keys: unknown;
  /** The coarse device of the request (`chrome.android`), never the raw header. */
  readonly device: string | null;
}

export type CustomerPushRefusal =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly PushFieldError[] }
  | { readonly code: 'notifications.push-unavailable' };

/** A checked request of a browser: whose it is, its address hashed and sealed. */
export interface CheckedBrowser {
  readonly accountId: Id<'Account'>;
  readonly sessionId: Id<'Session'>;
  readonly endpointHash: Uint8Array;
  readonly sealed: string;
}

/**
 * Checks the customer, the switches and the push address, and seals it. Outside any unit: the key
 * service may call out (P 3.1 row 5).
 */
export async function checkBrowser(
  deps: CustomerPushDependencies,
  context: CallContext,
  input: CustomerPushBrowser,
): Promise<Result<CheckedBrowser, CustomerPushRefusal>> {
  const customer = pushCustomerOf(context);
  if (customer === null) return err({ code: 'access.denied' });
  if ((await customerPublicKey(deps, context)) === null) {
    return err({ code: 'notifications.push-unavailable' });
  }
  const parsed = parsePushSubscription(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.fields });
  const sealed = await deps.sealer.seal(context.market, customer.accountId, parsed.value);
  if (!sealed.ok) return err({ code: 'access.denied' });
  const endpointHash = deps.sealer.hashOf(parsed.value.endpoint);
  return ok({ ...customer, endpointHash, sealed: sealed.value });
}

/** One of the customer's devices as the site receives it. Never the push address or a key. */
export interface CustomerPushDeviceView {
  readonly id: Id<'CustomerPushDevice'>;
  readonly device: string | null;
  /** ISO 8601 instants (UTC). */
  readonly createdAt: string;
  readonly renewedAt: string;
  /** Whether it was turned on, or last confirmed, with the session of this request. */
  readonly current: boolean;
}

export function viewOfCustomerDevice(
  device: CustomerPushDevice,
  sessionId: Id<'Session'>,
): CustomerPushDeviceView {
  return {
    id: device.id,
    device: device.device,
    createdAt: device.createdAt.toString(),
    renewedAt: device.renewedAt.toString(),
    current: device.sessionId === sessionId,
  };
}
