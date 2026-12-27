import type { MarketId } from '@mondapac/shared-kernel';
import type { ConnectionValues } from './connection-values';

/**
 * What a service may use right now. `none` means the service is off, whatever the server's environment
 * holds, except for `not-set`, where neither place has a value:
 * - `removed`: an admin removed the key or marked it as leaked;
 * - `unreadable`: a key is stored and this server cannot open it;
 * - `starting`: this process has not read the store yet.
 */
export type ConnectionState =
  | {
      readonly source: 'panel' | 'server';
      /** Another text means another set of values: drop tokens and clients made from the last one. */
      readonly revision: string;
      readonly values: ConnectionValues;
    }
  | {
      readonly source: 'none';
      readonly revision: string;
      readonly reason: 'not-set' | 'removed' | 'unreadable' | 'starting';
    };

/**
 * The keys of outside services, for the adapters that call them (ADR-0080 decision 5). Answers from
 * memory, so ask on every call and keep nothing: a value kept in a constructor outlives its removal.
 */
export interface Connections {
  stateOf(marketId: MarketId, service: string): ConnectionState;
}

export const CONNECTIONS = Symbol('CONNECTIONS');
