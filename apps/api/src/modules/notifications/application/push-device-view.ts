import type { Id } from '@mondapac/shared-kernel';
import type { PushDevice } from '../domain/push-device';

/** One of the member's devices as the panel receives it. Never the push address or a key. */
export interface PushDeviceView {
  readonly id: Id<'PushDevice'>;
  /** `<browser>.<system>`, for example `chrome.android`; null when unknown. */
  readonly device: string | null;
  /** ISO 8601 instants (UTC). */
  readonly createdAt: string;
  readonly renewedAt: string;
  readonly lastSentAt: string | null;
  /** Whether it was turned on, or last confirmed, with the session of this request. */
  readonly current: boolean;
}

export function viewOfPushDevice(device: PushDevice, sessionId: Id<'Session'>): PushDeviceView {
  return {
    id: device.id,
    device: device.device,
    createdAt: device.createdAt.toString(),
    renewedAt: device.renewedAt.toString(),
    lastSentAt: device.lastSentAt?.toString() ?? null,
    current: device.sessionId === sessionId,
  };
}
