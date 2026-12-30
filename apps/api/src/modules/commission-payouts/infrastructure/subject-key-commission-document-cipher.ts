import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { CommissionDocumentCipher } from '../application/ports/commission-documents';
import type {
  CommissionDocumentParties,
  CommissionDocumentParty,
} from '../domain/commission-document';

/** The label the sealed names of a document are bound to. */
export const COMMISSION_DOCUMENT_PARTIES_LABEL = fieldLabel(
  'commission-payouts.commission-document.parties',
);

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Reads back sealed names. Only the issuing wrote them: a bad shape means damage, so it throws. */
export function commissionDocumentPartiesFromJson(json: string): CommissionDocumentParties {
  // Never the parse error or the value: either would quote a name.
  const damaged = () => new Error('commission-payouts.stored-document-parties-invalid');
  const partyOf = (raw: unknown): CommissionDocumentParty => {
    const party = raw as Partial<Record<string, unknown>> | null | undefined;
    const number = party?.businessNumber as Partial<Record<string, unknown>> | null | undefined;
    if (!isText(party?.legalName) || number === undefined) throw damaged();
    if (number === null) return { legalName: party.legalName, businessNumber: null };
    if (!isText(number.scheme) || !isText(number.number)) throw damaged();
    return {
      legalName: party.legalName,
      businessNumber: { scheme: number.scheme, number: number.number },
    };
  };
  let value: Partial<Record<string, unknown>> | null;
  try {
    value = JSON.parse(json) as Partial<Record<string, unknown>> | null;
  } catch {
    throw damaged();
  }
  return { issuer: partyOf(value?.issuer), recipient: partyOf(value?.recipient) };
}

/**
 * {@link CommissionDocumentCipher} on the platform's subject keys: the subject is the document, never
 * the seller, whose erasure must not touch a tax record.
 */
export class SubjectKeyCommissionDocumentCipher implements CommissionDocumentCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  async seal(
    market: MarketContext,
    documentId: Id<'CommissionDocument'>,
    { issuer, recipient }: CommissionDocumentParties,
  ) {
    await this.keys.createKey(market, documentId);
    const sealed = await this.keys.encrypt(
      market,
      documentId,
      COMMISSION_DOCUMENT_PARTIES_LABEL,
      JSON.stringify({ issuer, recipient }),
    );
    if (!sealed.ok) throw new Error('commission document: its key was made just now');
    return sealed.value;
  }

  async open(market: MarketContext, documentId: Id<'CommissionDocument'>, sealed: string) {
    const opened = await this.keys.decrypt(
      market,
      documentId,
      COMMISSION_DOCUMENT_PARTIES_LABEL,
      sealed,
    );
    return opened.ok ? commissionDocumentPartiesFromJson(opened.value) : null;
  }
}
