import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { CertificationFacade } from '../../certification';
import type { CertificateWords } from '../application/ports/certificate-words';

/** {@link CertificateWords} over `certification.addTypeLanguage`. Anything but a full answer is "not yet". */
export class CertificationCertificateWords implements CertificateWords {
  readonly #logger = new Logger('CertificationCertificateWords');

  constructor(private readonly certification: CertificationFacade) {}

  async ready(context: CallContext, language: string): Promise<boolean> {
    const about = {
      msg: 'catalog.certificate-words.not-ready',
      language,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    };
    try {
      const answer = await this.certification.addTypeLanguage(context, language);
      if (!answer.ok) {
        this.#logger.warn({ ...about, reason: answer.error.code });
        return false;
      }
      const { waiting, withoutWords } = answer.value;
      if (waiting.length === 0 && withoutWords.length === 0) return true;
      this.#logger.warn({ ...about, waiting, withoutWords });
    } catch (error) {
      this.#logger.warn({ ...about, reason: error instanceof Error ? error.name : 'unknown' });
    }
    return false;
  }
}
