import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  MailTextStore,
  PublishedMailText,
} from '../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MailTextRepository } from './ports/mail-text.repository';

/**
 * notifications' implementation of `platform/mail`'s {@link MailTextStore} (ADR-0075).
 *
 * Not a use case: the code that composes a mail reads it, whoever the mail goes to, and the texts leave
 * the server only in that mail. It reads the Market in a read-only unit of its own and throws when the
 * store cannot be read; the port then answers "no edit".
 */
export class NotificationsMailTextStore implements MailTextStore {
  constructor(
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly mailTexts: MailTextRepository;
    },
  ) {}

  async published(market: MarketContext): Promise<readonly PublishedMailText[]> {
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.mailTexts.published(market)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('notifications: the edited mail texts could not be read');
    return read.value;
  }
}
