import type { MarketId } from '@mondapac/shared-kernel';
import type { Connections } from '../../../platform/connections/connections';
import type { LiveCourierSwitches } from '../../../platform/market-config/courier-switches';

/** The keys of one courier for one call. Holds secrets: never log, never keep in a field. */
export interface CourierKeys {
  /** Another text after a change of the keys: a token made with the last ones is not used again. */
  readonly revision: string;
  /** The value of a field of the courier's connection; throws for any other name. */
  get(field: string): string;
}

/** The keys that count for a Market now, or null when the courier has none there. */
export type CourierKeysOf = (marketId: MarketId) => CourierKeys | null;

/** The keys of a courier from the Connections page or the server's environment (ADR-0080). */
export const courierKeysFrom =
  (connections: Connections, courier: string): CourierKeysOf =>
  (marketId) => {
    const state = connections.stateOf(marketId, courier);
    if (state.source === 'none') return null;
    const { revision, values } = state;
    return { revision, get: (field) => values.get(field) };
  };

/**
 * Whether the switches of a Market and the keys of each courier that is on there were read since this
 * server started, and no key waits for a store or key service that did not answer. The store of the keys is read apart from the switches, so one can come first.
 */
export const couriersKnownFrom =
  (
    switches: Pick<LiveCourierSwitches, 'isRead' | 'isOn' | 'couriersOf'>,
    connections: Pick<Connections, 'stateOf'>,
  ) =>
  (marketId: MarketId): boolean =>
    switches.isRead(marketId) &&
    switches.couriersOf(marketId).every((courier) => {
      if (!switches.isOn(marketId, courier)) return true;
      const state = connections.stateOf(marketId, courier);
      return state.source !== 'none' || (state.reason !== 'starting' && state.retrying !== true);
    });

/** The secrets a courier signs its events with. */
export interface WebhookSecrets {
  /** Whether the Market has one now. */
  has(marketId: MarketId): boolean;
  /** Whether a secret that counts now matches; `matches` compares in constant time. */
  signedWith(marketId: MarketId, matches: (secret: string) => boolean): boolean;
}

/** The one in force and, for 24 hours after a change, the one before it. */
export const webhookSecretsFrom = (
  connections: Connections,
  courier: string,
  field = 'webhook-secret',
): WebhookSecrets => ({
  has: (marketId) => {
    const state = connections.stateOf(marketId, courier);
    return state.source !== 'none' && state.values.has(field);
  },
  signedWith: (marketId, matches) => connections.signedWith(marketId, courier, field, matches),
});

/** Fixed secrets by Market, for the test fleet. */
export const fixedWebhookSecrets = (secrets: Readonly<Record<string, string>>): WebhookSecrets => ({
  has: (marketId) => Object.hasOwn(secrets, marketId),
  signedWith: (marketId, matches) =>
    Object.hasOwn(secrets, marketId) && matches(secrets[marketId]!),
});
