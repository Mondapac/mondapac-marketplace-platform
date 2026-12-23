import { createHash } from 'node:crypto';
import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { PushSubscriptionSealer } from '../application/ports/push-devices';
import type { PushSubscriptionData } from '../domain/push-device';

/** The label a push subscription is sealed under (platform subject keys, PF 4 row 3). */
export const PUSH_SUBSCRIPTION_LABEL = fieldLabel('notifications.push-device.subscription');

/**
 * {@link PushSubscriptionSealer} on the platform `SubjectKeyService`: the subject is the member's
 * account (its key is identity's), so erasing the account makes the push address unreadable. The
 * address is a capability (whoever holds it and the platform's key can reach the phone), so only
 * its SHA-256 is stored in the clear; it is long and random, so the hash gives nothing back.
 */
export class SubjectKeyPushSubscriptionSealer implements PushSubscriptionSealer {
  constructor(private readonly keys: SubjectKeyService) {}

  hashOf(endpoint: string): Uint8Array {
    return new Uint8Array(createHash('sha256').update(endpoint, 'utf8').digest());
  }

  async seal(market: MarketContext, accountId: Id<'Account'>, subscription: PushSubscriptionData) {
    const { endpoint, p256dh, auth } = subscription;
    const plain = JSON.stringify({ endpoint, p256dh, auth });
    const sealed = await this.keys.encrypt(market, accountId, PUSH_SUBSCRIPTION_LABEL, plain);
    return sealed.ok ? ok(sealed.value) : sealed;
  }

  async open(
    market: MarketContext,
    accountId: Id<'Account'>,
    sealed: string,
  ): Promise<PushSubscriptionData | null> {
    const plain = await this.keys.decrypt(market, accountId, PUSH_SUBSCRIPTION_LABEL, sealed);
    // Authenticated encryption of the JSON written above: what decrypts is what was sealed.
    return plain.ok ? (JSON.parse(plain.value) as PushSubscriptionData) : null;
  }
}
