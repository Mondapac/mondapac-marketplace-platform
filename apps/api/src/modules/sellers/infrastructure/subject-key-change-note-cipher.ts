import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { ChangeNoteCipher } from '../application/ports/change-note-cipher';
import type { SellerKeyDestroyed } from '../application/ports/seller-file-cipher';
import type { SealedChangeNote } from '../domain/changes-request';
import { CHANGE_NOTE_LABEL } from './seller-file-labels';

/** {@link ChangeNoteCipher} on the platform `SubjectKeyService`; the subject is the seller id. */
export class SubjectKeyChangeNoteCipher implements ChangeNoteCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  async seal(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    note: string,
  ): Promise<Result<SealedChangeNote, SellerKeyDestroyed>> {
    const sealed = await this.keys.encrypt(market, sellerId, CHANGE_NOTE_LABEL, note);
    return sealed as Result<SealedChangeNote, SellerKeyDestroyed>;
  }

  open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sealed: SealedChangeNote,
  ): Promise<Result<string, SellerKeyDestroyed>> {
    return this.keys.decrypt(market, sellerId, CHANGE_NOTE_LABEL, sealed);
  }
}
