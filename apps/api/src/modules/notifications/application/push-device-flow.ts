import type { CallContext, Clock, IdGenerator, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade, OrderAlertSession } from '../../identity';
import type { OrderingFacade } from '../../ordering';
import { PUSH_DEVICE_DAYS, type PushDevice } from '../domain/push-device';
import type {
  PushDeviceRepository,
  PushSubscriptionSealer,
  PushTransport,
} from './ports/push-devices';

export interface PushDeviceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly devices: PushDeviceRepository;
  readonly sealer: PushSubscriptionSealer;
  readonly transport: PushTransport;
  readonly identity: Pick<IdentityFacade, 'orderAlertSessions'>;
  readonly ordering: Pick<OrderingFacade, 'orderNotice' | 'waitingOrderCounts'>;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The most devices one send or one check reads: identity answers at most 500 sessions a call. */
export const MAX_DEVICES_PER_READ = 500;

/** The oldest renewal still kept: a device last confirmed before it is never sent to. */
export function pushDeviceEdge(clock: Clock): Temporal.Instant {
  return clock.now().subtract({ hours: PUSH_DEVICE_DAYS * 24 });
}

/**
 * Splits devices into those whose member may see the seller's orders now and the rest, by asking
 * identity (never a cached answer). Null when identity could not say: the caller then neither sends
 * nor deletes.
 */
export async function splitByAccess(
  deps: Pick<PushDeviceDependencies, 'identity'>,
  context: CallContext,
  devices: readonly PushDevice[],
): Promise<{ readonly allowed: PushDevice[]; readonly refused: PushDevice[] } | null> {
  if (devices.length === 0) return { allowed: [], refused: [] };
  const sessions: OrderAlertSession[] = devices.map(({ accountId, sessionId, sellerId }) => ({
    accountId,
    sessionId,
    sellerId,
  }));
  const answer = await deps.identity.orderAlertSessions(context, sessions);
  if (!answer.ok) return null;
  const allowed: PushDevice[] = [];
  const refused: PushDevice[] = [];
  for (const device of devices) {
    (answer.value.has(device.sessionId) ? allowed : refused).push(device);
  }
  return { allowed, refused };
}
