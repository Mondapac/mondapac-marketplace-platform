// Phone notifications of new orders (Web Push): the answers of `notifications/seller/push`
// (docs/modules/notifications/web-push.md).

export const PUSH_PATH = 'notifications/seller/push';
export const PUSH_DEVICES_PATH = 'notifications/seller/push/devices';

/** One of the member's own devices. */
export interface PushDevice {
  readonly id: string;
  /** `<browser>.<system>`, as in Signed-in devices. */
  readonly device: string | null;
  readonly createdAt: string;
  readonly renewedAt: string;
  readonly lastSentAt: string | null;
  /** Turned on or last confirmed with this session. */
  readonly current: boolean;
}

export interface PushView {
  /** What a browser subscribes with; null while phone notifications can't be turned on. */
  readonly publicKey: string | null;
  readonly limit: number;
  readonly devices: readonly PushDevice[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** One device checked; null when malformed. */
export function pushDeviceOf(value: unknown): PushDevice | null {
  if (!isRecord(value)) return null;
  const { id, device, createdAt, renewedAt, lastSentAt, current } = value;
  if (typeof id !== 'string' || typeof createdAt !== 'string' || typeof renewedAt !== 'string') {
    return null;
  }
  return {
    id,
    device: typeof device === 'string' ? device : null,
    createdAt,
    renewedAt,
    lastSentAt: typeof lastSentAt === 'string' ? lastSentAt : null,
    current: current === true,
  };
}

/** The answer checked; null when malformed. */
export function pushViewOf(value: unknown): PushView | null {
  if (!isRecord(value) || !Array.isArray(value['devices'])) return null;
  const { publicKey, limit } = value;
  if (publicKey !== null && typeof publicKey !== 'string') return null;
  if (typeof limit !== 'number') return null;
  const devices = value['devices'].map(pushDeviceOf);
  return devices.every((device) => device !== null) ? { publicKey, limit, devices } : null;
}
