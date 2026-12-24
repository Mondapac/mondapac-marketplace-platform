import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CertificationFacade } from '../../certification';
import type { StoreCertificateLabels } from '../application/ports/store-certificate-labels';
import type { StoreCertificateLabel } from '../domain/published-store';

/** Certification's valid-types call takes at most 20 type codes. */
const TYPE_BATCH = 20;

/**
 * {@link StoreCertificateLabels} over certification's `certificationTypes` (active types) and
 * `sellerValidCertificateTypes`, the measure the store directory and the claim decision share, so
 * an expired, withdrawn or waiting certificate gives no label. Any refusal, fault or answer of the
 * wrong shape is `null`, never "no certificates". No certificate number, issuer, date or review
 * state passes here.
 */
export class CertificationStoreCertificateLabels implements StoreCertificateLabels {
  readonly #logger = new Logger('CertificationStoreCertificateLabels');

  constructor(private readonly certification: CertificationFacade) {}

  async heldBy(
    context: CallContext,
    sellerId: Id<'Seller'>,
    locales: readonly string[],
  ): Promise<readonly StoreCertificateLabel[] | null> {
    try {
      const types = await this.certification.certificationTypes(context, { status: 'active' });
      if (!types.ok) return this.#unavailable(context, types.error.code);
      const checked = types.value.filter(
        (type) => type.verificationMode === 'THIRD_PARTY_DOCUMENT',
      );
      const held = new Set<string>();
      for (let start = 0; start < checked.length; start += TYPE_BATCH) {
        const codes = checked.slice(start, start + TYPE_BATCH).map((type) => String(type.code));
        const answer = await this.certification.sellerValidCertificateTypes(
          context,
          [sellerId],
          codes,
        );
        if (!answer.ok) return this.#unavailable(context, answer.error.code);
        const [row, ...rest] = answer.value;
        if (row === undefined || rest.length > 0 || row.sellerId !== sellerId) {
          return this.#unavailable(context, 'malformed');
        }
        for (const code of row.validTypeCodes) held.add(code);
      }
      return checked
        .filter((type) => held.has(String(type.code)))
        .map((type) => {
          const found = locales.find((locale) => Object.hasOwn(type.locales, locale));
          const text = found === undefined ? Object.values(type.locales)[0] : type.locales[found];
          const description = text?.customerDescription.trim() ?? '';
          return {
            code: String(type.code),
            name: text?.name ?? String(type.code),
            description: description === '' ? null : description,
          };
        });
    } catch (error) {
      return this.#unavailable(context, error instanceof Error ? error.name : 'unknown');
    }
  }

  #unavailable(context: CallContext, reason: string): null {
    this.#logger.warn({
      msg: 'sellers.store-certificates.unavailable',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
