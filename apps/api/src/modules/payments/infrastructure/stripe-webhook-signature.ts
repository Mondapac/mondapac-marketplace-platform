import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Clock, MarketId } from '@mondapac/shared-kernel';
import type { Connections } from '../../../platform/connections/connections';
import type { SignatureKind, StripeSignature } from '../application/ports/stripe-signature';

/** How far the signed timestamp may be from now, either way: Stripe's own default. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const MAX_HEADER_LENGTH = 2048;
const MAX_SIGNATURES = 8;

const SIGNATURE_KINDS: readonly SignatureKind[] = ['platform', 'connect'];

/** The signing secrets that count now, by Market and endpoint. */
export interface StripeSigningSecrets {
  has(marketId: string, kind: SignatureKind): boolean;
  /** Whether one that counts now matches; `matches` compares in constant time. */
  signedWith(marketId: string, kind: SignatureKind, matches: (secret: string) => boolean): boolean;
}

/** From the Connections page or the server: the one in force and, for 24 hours, the one before it. */
export const savedSigningSecrets = (connections: Connections): StripeSigningSecrets => ({
  has: (marketId, kind) => {
    const state = connections.stateOf(marketId as MarketId, 'stripe-webhooks');
    return state.source !== 'none' && state.values.has(`${kind}-secret`);
  },
  signedWith: (marketId, kind, matches) =>
    connections.signedWith(marketId as MarketId, 'stripe-webhooks', `${kind}-secret`, matches),
});

/** Fixed secrets by Market. */
export const fixedSigningSecrets = (
  platform: Readonly<Record<string, string>>,
  connect: Readonly<Record<string, string>> = {},
): StripeSigningSecrets => {
  const of = (marketId: string, kind: SignatureKind): string | null => {
    const secrets = kind === 'platform' ? platform : connect;
    return Object.hasOwn(secrets, marketId) ? secrets[marketId]! : null;
  };
  return {
    has: (marketId, kind) => of(marketId, kind) !== null,
    signedWith: (marketId, kind, matches) => {
      const secret = of(marketId, kind);
      return secret !== null && matches(secret);
    },
  };
};

/**
 * Stripe's webhook signature scheme, without the SDK: the header is
 * `t=<unix seconds>,v1=<hex>[,v1=<hex>...]` and each `v1` is the HMAC-SHA256, keyed with the
 * signing secret of the Market's endpoint, of `<t>.<raw body>`. One matching `v1` within the tolerance passes;
 * the comparison is constant time. Other schemes (`v0`) are ignored. The secret is never logged.
 */
export class StripeWebhookSignature implements StripeSignature {
  constructor(
    private readonly secrets: StripeSigningSecrets,
    private readonly clock: Clock,
  ) {}

  configuredFor(marketId: string): boolean {
    return SIGNATURE_KINDS.some((kind) => this.secrets.has(marketId, kind));
  }

  verify(marketId: string, payload: Uint8Array, header: unknown): SignatureKind | null {
    // Both kinds are always tried, so the time taken does not say which one matched.
    const matched = SIGNATURE_KINDS.filter((kind) =>
      this.secrets.signedWith(marketId, kind, (secret) => this.matches(secret, payload, header)),
    );
    return matched[0] ?? null;
  }

  private matches(secret: string, payload: Uint8Array, header: unknown): boolean {
    if (typeof header !== 'string' || header.length > MAX_HEADER_LENGTH) return false;
    let timestamp: string | null = null;
    const signatures: Buffer[] = [];
    for (const part of header.split(',')) {
      const [key, value, extra] = part.split('=');
      if (extra !== undefined || value === undefined) return false;
      if (key === 't') {
        if (timestamp !== null || !/^[0-9]{1,12}$/.test(value)) return false;
        timestamp = value;
      } else if (key === 'v1') {
        if (!/^[0-9a-f]{64}$/.test(value)) return false;
        signatures.push(Buffer.from(value, 'hex'));
      }
    }
    if (timestamp === null || signatures.length === 0 || signatures.length > MAX_SIGNATURES) {
      return false;
    }
    const now = Math.floor(this.clock.now().epochMilliseconds / 1000);
    if (Math.abs(now - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;
    // The signed payload uses `t` exactly as sent, as Stripe's own libraries do.
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest();
    // Every candidate is compared, so the time taken does not depend on which one matched.
    return signatures.reduce(
      (matched, candidate) => timingSafeEqual(candidate, expected) || matched,
      false,
    );
  }
}
