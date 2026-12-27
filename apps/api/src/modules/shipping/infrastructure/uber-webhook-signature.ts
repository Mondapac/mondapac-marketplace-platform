import { createHmac, timingSafeEqual } from 'node:crypto';
import type { MarketId } from '@mondapac/shared-kernel';
import type { WebhookSecrets } from './courier-keys';
import type { FleetWebhookSignature } from '../application/ports/fleet-webhook-signature';

const MAX_HEADER_LENGTH = 200;

/**
 * Uber Direct's webhook signature (Uber's public webhook documentation): the `x-uber-signature`
 * header is the lower-case hex HMAC-SHA256 of the raw request body under the webhook signing
 * secret. Upper-case hex is accepted too. The comparison is constant time over the raw bytes; for
 * 24 hours after a change of the secret the one before it counts too (ADR-0080). A secret is never
 * logged.
 */
export class UberWebhookSignature implements FleetWebhookSignature {
  constructor(private readonly secrets: WebhookSecrets) {}

  configuredFor(marketId: string): boolean {
    return this.secrets.has(marketId as MarketId);
  }

  verify(marketId: string, payload: Uint8Array, signature: unknown): boolean {
    if (typeof signature !== 'string' || signature.length > MAX_HEADER_LENGTH) return false;
    const given = signature.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(given)) return false;
    const signature256 = Buffer.from(given, 'hex');
    return this.secrets.signedWith(marketId as MarketId, (secret) =>
      timingSafeEqual(signature256, createHmac('sha256', secret).update(payload).digest()),
    );
  }
}
