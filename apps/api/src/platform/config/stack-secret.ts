import { hkdfSync } from 'node:crypto';
import type { AppConfig } from './app-config';

/** 32 random bytes in hex, as `openssl rand -hex 32` writes them. */
export const STACK_SECRET_FORMAT = /^[0-9a-f]{64}$/;

const SECRET_BYTES = 32;

/** The parts of the configuration a secret of this server is made from. */
export type StackSecretSource = Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'> &
  Partial<Pick<AppConfig, 'stackSecret'>>;

/** Who owns a derived secret. A name is part of the derivation: never change or reuse one. */
export type StackSecretOwner =
  | 'cart'
  | 'catalog'
  | 'certification'
  | 'identity.throttle'
  | 'inventory'
  | 'notifications'
  | 'platform.rate-limit'
  | 'sellers';

/**
 * The secret of one owner, derived with HKDF-SHA-256 from the server's own `STACK_SECRET`
 * (ADR-0084), or null when the server has none: then the owner uses its local stand-in, which starts
 * only on an explicit development or test `NODE_ENV`. One owner's secret says nothing about another's
 * or about `STACK_SECRET`. Never logged.
 */
export function deployedStackSecret(
  { stackSecret }: Pick<StackSecretSource, 'stackSecret'>,
  owner: StackSecretOwner,
): Uint8Array | null {
  if (stackSecret === undefined || stackSecret === null) return null;
  if (!STACK_SECRET_FORMAT.test(stackSecret))
    throw new TypeError('STACK_SECRET is 32 bytes in hex');
  return new Uint8Array(
    hkdfSync(
      'sha256',
      Buffer.from(stackSecret, 'hex'),
      new Uint8Array(0),
      `mondapac.stack-secret.${owner}.v1`,
      SECRET_BYTES,
    ),
  );
}
