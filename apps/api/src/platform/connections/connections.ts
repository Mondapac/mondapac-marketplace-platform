import type { MarketId, Temporal } from '@mondapac/shared-kernel';
import type { ConnectionValues } from './connection-values';

/**
 * What a service may use right now. `none` means the service is off, whatever the server's environment
 * holds, except for `not-set`, where neither place has a value:
 * - `removed`: an admin removed the key or marked it as leaked;
 * - `unreadable`: a key is stored and this server cannot open it;
 * - `starting`: this process has not read the store yet;
 * - `unconfirmed`: a key is stored and no admin has confirmed whose account it belongs to;
 * - `not-offered`: a key is stored for a service that this server may not use.
 */
export type ConnectionOffReason =
  'not-set' | 'removed' | 'unreadable' | 'starting' | 'unconfirmed' | 'not-offered';

export type ConnectionState =
  | {
      readonly source: 'panel' | 'server';
      /** Another text means another set of values: drop tokens and clients made from the last one. */
      readonly revision: string;
      readonly values: ConnectionValues;
      /**
       * The signing secrets that changed last, and until when the ones before count too; null when none
       * do. They are reached only through {@link Connections.signedWith}.
       */
      readonly overlap: {
        readonly until: Temporal.Instant;
        readonly fields: readonly string[];
      } | null;
    }
  | {
      readonly source: 'none';
      readonly revision: string;
      readonly reason: ConnectionOffReason;
      /** Set while the store or the key service did not answer: asked again within seconds. */
      readonly retrying?: true;
    };

/**
 * The keys of outside services, for the adapters that call them (ADR-0080 decision 5). Answers from
 * memory, so ask on every call and keep nothing: a value kept in a constructor outlives its removal.
 */
export interface Connections {
  stateOf(marketId: MarketId, service: string): ConnectionState;

  /** The same for a service whose one set is for the whole site; throws for one that is per Market. */
  siteStateOf(service: string): ConnectionState;

  /**
   * Whether an event of the service is signed with a secret that counts now: the one in force, or the
   * one before it for 24 hours. `matches` compares in constant time and is asked about each. A match
   * with a saved one in force is remembered as its first event.
   */
  signedWith(
    marketId: MarketId,
    service: string,
    field: string,
    matches: (secret: string) => boolean,
  ): boolean;
}

export const CONNECTIONS = Symbol('CONNECTIONS');
