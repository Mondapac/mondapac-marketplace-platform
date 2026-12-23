// How the sellers' phone notifications go (Web Push), as `GET notifications/admin/push-delivery`
// answers it.

export const PUSH_DELIVERY_PATH = 'notifications/admin/push-delivery';

export const PUSH_SERVICES = ['google', 'apple', 'mozilla', 'microsoft'] as const;
export type PushService = (typeof PUSH_SERVICES)[number];

export interface PushServiceDelivery {
  readonly service: PushService;
  readonly sent: number;
  readonly refused: number;
  /** Requests without an answer; each retry counts. */
  readonly failed: number;
  readonly alert: { readonly reason: 'refused' | 'no-answer'; readonly since: string } | null;
}

export interface PushDelivery {
  /** Whether the server has a key to send with. */
  readonly ready: boolean;
  readonly hours: number;
  readonly services: readonly PushServiceDelivery[];
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function alertOf(value: unknown): PushServiceDelivery['alert'] | undefined {
  if (value === null) return null;
  const { reason, since } = record(value);
  if (reason !== 'refused' && reason !== 'no-answer') return undefined;
  if (typeof since !== 'string' || Number.isNaN(Date.parse(since))) return undefined;
  return { reason, since };
}

/** The answer checked; null when malformed. A service this panel does not know is left out. */
export function pushDeliveryOf(value: unknown): PushDelivery | null {
  const { ready, hours, services } = record(value);
  if (typeof ready !== 'boolean' || !isCount(hours) || !Array.isArray(services)) return null;
  const rows: PushServiceDelivery[] = [];
  for (const one of services) {
    const { service, sent, refused, failed, alert: raw } = record(one);
    const known = PUSH_SERVICES.find((name) => name === service);
    if (known === undefined) continue;
    const alert = alertOf(raw);
    if (!isCount(sent) || !isCount(refused) || !isCount(failed) || alert === undefined) return null;
    rows.push({ service: known, sent, refused, failed, alert });
  }
  return { ready, hours, services: rows };
}
