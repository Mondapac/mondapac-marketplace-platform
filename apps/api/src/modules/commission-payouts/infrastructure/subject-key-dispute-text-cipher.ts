import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { DisputeTextCipher } from '../application/ports/dispute-text-cipher';
import type { DisputeNoteKind } from '../domain/dispute-case-work';

const LABELS = {
  note: fieldLabel('commission-payouts.dispute-note.body'),
  'seller-answer': fieldLabel('commission-payouts.dispute-seller-answer.body'),
} as const satisfies Record<DisputeNoteKind, unknown>;

/** {@link DisputeTextCipher} on the platform `SubjectKeyService`; this module never creates a key. */
export class SubjectKeyDisputeTextCipher implements DisputeTextCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  seal(market: MarketContext, buyerId: Id<'Account'>, kind: DisputeNoteKind, text: string) {
    return this.keys.encrypt(market, buyerId, LABELS[kind], text);
  }

  open(market: MarketContext, buyerId: Id<'Account'>, kind: DisputeNoteKind, sealed: string) {
    return this.keys.decrypt(market, buyerId, LABELS[kind], sealed);
  }
}
