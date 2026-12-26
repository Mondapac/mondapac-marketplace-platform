import type { MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import { EDITABLE_MAIL_IDS } from '../../../platform/mail/texts/edited-text';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MailTextRepository } from '../application/ports/mail-text.repository';

/** {@link MailTextRepository} on `notifications.mail_texts`, scoped by `marketId`. */
export class PrismaMailTextRepository implements MailTextRepository {
  constructor(private readonly prisma: PrismaService) {}

  async published(market: MarketContext) {
    const rows = await this.prisma.tx(market).notificationsMailText.findMany({
      where: {
        marketId: market.marketId,
        // Rows of a mail that the code no longer has, or never had, are not loaded.
        mailId: { in: [...EDITABLE_MAIL_IDS] },
        publishedParts: { not: Prisma.DbNull },
      },
      select: {
        mailId: true,
        stateId: true,
        publishedParts: true,
        publishedBaseFingerprint: true,
      },
      orderBy: [{ mailId: 'asc' }, { stateId: 'asc' }],
    });
    return rows.map((row) => ({
      mailId: row.mailId,
      stateId: row.stateId,
      text: row.publishedParts,
      // A CHECK keeps the two together.
      baseFingerprint: row.publishedBaseFingerprint!,
    }));
  }
}
