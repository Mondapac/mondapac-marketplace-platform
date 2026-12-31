import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { deployedStackSecret, type StackSecretSource } from '../../../platform/config/stack-secret';
import type { RateCounterKeys } from '../application/ports/rate-counters';
import type { RateCounterKind } from '../domain/rate-limits';

const SECRET_BYTES = 32;

/** The HKDF info of the rate-counter key: distinct from every other module's label. */
const RATE_COUNTER_INFO = 'certification.rate-counter';

/**
 * {@link RateCounterKeys} (data design 3.12): HMAC-SHA-256 under a key derived with HKDF-SHA-256
 * from the certification stack secret. The parts are a JSON array (kind, Market, subject), so no
 * two different inputs share a message and two kinds never share a key. The secret and the
 * derived key are never logged.
 */
export class HmacRateCounterKeys implements RateCounterKeys {
  readonly #key: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) {
      throw new TypeError('The certification secret is 32 bytes');
    }
    this.#key = Buffer.from(
      hkdfSync('sha256', secret, new Uint8Array(0), RATE_COUNTER_INFO, SECRET_BYTES),
    );
  }

  keyOf(market: MarketContext, kind: RateCounterKind, subject: string): Uint8Array {
    if (typeof subject !== 'string' || subject.length === 0) {
      throw new TypeError('A rate counter subject is a non-empty string');
    }
    return new Uint8Array(
      createHmac('sha256', this.#key)
        .update(JSON.stringify([kind, market.marketId, subject]))
        .digest(),
    );
  }
}

/** The stand-in was asked to start outside an explicit development or test environment. */
export class LocalCertificationSecretRefusedError extends Error {
  override readonly name = 'LocalCertificationSecretRefusedError';
  constructor() {
    super(
      'The certification stack secret is a local stand-in: it starts only when NODE_ENV is explicitly ' +
        '"development" or "test". A server needs STACK_SECRET (ADR-0084)',
    );
  }
}

/**
 * Certification's stack secret: derived from the server's own `STACK_SECRET` (ADR-0084). Without one,
 * the local and CI stand-in: derived from a constant of this file, so it is NOT a secret, which is why
 * it refuses to start unless `NODE_ENV` was explicitly set to `development` or `test`.
 */
export function certificationStackSecret(environment: StackSecretSource): Uint8Array {
  const deployed = deployedStackSecret(environment, 'certification');
  if (deployed !== null) return deployed;
  const { nodeEnv, nodeEnvExplicit } = environment;
  if (nodeEnvExplicit !== true || (nodeEnv !== 'development' && nodeEnv !== 'test')) {
    throw new LocalCertificationSecretRefusedError();
  }
  new Logger('CertificationRateCounterKeys').warn({
    msg: 'certification.stack-secret.local-stand-in',
    nodeEnv,
    note: 'certification rate-counter keys use the local stand-in secret, which protects nothing',
  });
  return new Uint8Array(
    createHash('sha256').update('mondapac.certification.secret.stand-in.v1').digest(),
  );
}
