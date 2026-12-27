import { randomBytes } from 'node:crypto';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { openEnvelope, sealEnvelope } from '../subject-keys/envelope';
import { KeyWrapperUnavailableError } from '../subject-keys/kms-key-wrapper';
import type { ConnectionKeyBinding, ConnectionKeyWrapper } from './connection-key-binding';
import type { ConnectionService, PlainConnectionValues } from './connection-service';
import type { SealedConnectionValues } from './connection-store';

const DOMAIN = 'mondapac.connection.v1';
const KEY_BYTES = 32;

/** The key service did not answer. Says nothing about the stored set, which may be fine. */
export class ConnectionVaultUnavailableError extends Error {
  override readonly name = 'ConnectionVaultUnavailableError';
}

/** The stored set cannot be opened by this server: another key, a moved row, or a changed value. */
export class ConnectionUnreadableError extends Error {
  override readonly name = 'ConnectionUnreadableError';
  constructor() {
    super('The stored connection cannot be opened');
  }
}

/** `none`: no wrapping key is configured, so the panel can neither save nor read keys. */
export type ConnectionVaultMode = 'none' | 'file' | 'kms';

/**
 * Seals and opens a whole set of values (ADR-0080 decision 2): one fresh data key per entered set, each
 * field AES-256-GCM under it, bound to the holder, the service, the set and the field. The data key is
 * stored wrapped only. Errors carry no value and no cause.
 */
export class ConnectionVault {
  constructor(
    private readonly wrapper: ConnectionKeyWrapper | null,
    readonly mode: ConnectionVaultMode,
  ) {}

  /** Why this server may not keep these values, or null. */
  refusal(
    service: ConnectionService,
    values: PlainConnectionValues,
  ): 'no-key' | 'high-risk' | null {
    if (this.wrapper === null) return 'no-key';
    if (this.mode !== 'file') return null;
    const { highRisk } = service;
    return highRisk === true || highRisk(values) ? 'high-risk' : null;
  }

  async seal(
    service: ConnectionService,
    marketId: MarketId,
    valueId: Id<'ServiceConnectionValue'>,
    values: PlainConnectionValues,
  ): Promise<SealedConnectionValues> {
    if (this.wrapper === null || this.refusal(service, values) !== null) {
      throw new ConnectionVaultUnavailableError('This server may not keep this connection');
    }
    const binding = bindingOf(service, marketId, valueId);
    const dataKey = randomBytes(KEY_BYTES);
    try {
      const wrapped = await this.wrapper.wrap(binding, dataKey);
      const fields = service.fields.map(({ code }) => [
        code,
        sealEnvelope(dataKey, fieldOf(binding, code), values[code]!),
      ]);
      return { ...wrapped, fields: Object.fromEntries(fields) as Record<string, string> };
    } catch {
      // The cause is dropped: nothing about a value may follow it.
      throw new ConnectionVaultUnavailableError('The connection could not be sealed');
    } finally {
      dataKey.fill(0);
    }
  }

  async open(
    service: ConnectionService,
    marketId: MarketId,
    valueId: Id<'ServiceConnectionValue'>,
    sealed: SealedConnectionValues,
  ): Promise<PlainConnectionValues> {
    if (this.wrapper === null) throw new ConnectionUnreadableError();
    const binding = bindingOf(service, marketId, valueId);
    let dataKey: Uint8Array;
    try {
      const { wrappedKey, wrappingKeyId } = sealed;
      dataKey = await this.wrapper.unwrap(binding, { wrappedKey, wrappingKeyId });
    } catch (error) {
      if (error instanceof KeyWrapperUnavailableError) {
        throw new ConnectionVaultUnavailableError('The key service is unavailable');
      }
      throw new ConnectionUnreadableError();
    }
    try {
      // Exactly the fields the service has today: a set from before a field was added is not half used.
      const stored = Object.keys(sealed.fields);
      if (stored.length !== service.fields.length) throw new ConnectionUnreadableError();
      return Object.fromEntries(
        service.fields.map(({ code }) => [
          code,
          openEnvelope(dataKey, fieldOf(binding, code), sealed.fields[code]!),
        ]),
      );
    } catch {
      throw new ConnectionUnreadableError();
    } finally {
      dataKey.fill(0);
    }
  }
}

const bindingOf = (
  service: ConnectionService,
  marketId: MarketId,
  valueId: Id<'ServiceConnectionValue'>,
): ConnectionKeyBinding => ({
  holder: service.scope === 'site' ? 'site' : marketId,
  service: service.code,
  valueId,
});

const fieldOf = ({ holder, service, valueId }: ConnectionKeyBinding, field: string) => ({
  domain: DOMAIN,
  parts: [holder, service, valueId, field],
});
