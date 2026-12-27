import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { RegisterNameHasher } from '../application/ports/register-name-hasher';
import type { SellerKeyDestroyed } from '../application/ports/seller-file-cipher';
import type { BusinessName } from '../domain/draft-fields';
import { SHOWN_REGISTER_NAME_HASH_PURPOSE } from './seller-file-labels';

/** {@link RegisterNameHasher} on the platform `SubjectKeyService`: the subject is the seller id. */
export class SubjectKeyRegisterNameHasher implements RegisterNameHasher {
  constructor(private readonly keys: SubjectKeyService) {}

  async hash(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    name: BusinessName,
  ): Promise<Result<Uint8Array, SellerKeyDestroyed>> {
    const hex = await this.keys.hmac(
      market,
      sellerId,
      SHOWN_REGISTER_NAME_HASH_PURPOSE,
      new TextEncoder().encode(name),
    );
    return hex.ok ? ok(Uint8Array.from(Buffer.from(hex.value, 'hex'))) : hex;
  }
}
