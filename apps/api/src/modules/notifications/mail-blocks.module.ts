import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../platform/clock/clock.module';
import { HostedMarketContexts } from '../../platform/languages/hosted-market-contexts';
import { MAIL_BLOCKS } from '../../platform/mail/mail-blocks';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { NotificationsMailBlocks } from './application/mail-delivery-flow';
import {
  MAIL_ADDRESS_MARKS,
  MAIL_BLOCK_REPOSITORY,
  type MailAddressMarks,
  type MailBlockRepository,
} from './application/ports/mail-block.repository';
import { mailBlockProviders } from './infrastructure/notifications-providers';

/**
 * Binds `platform/mail`'s question whether an address is blocked (Connections PR 9). A module of its
 * own, because the global `MailModule` imports it (as `MailTextStoreModule`).
 */
@Module({
  providers: [
    ...mailBlockProviders,
    HostedMarketContexts,
    {
      provide: MAIL_BLOCKS,
      inject: [
        UNIT_OF_WORK,
        MAIL_BLOCK_REPOSITORY,
        MAIL_ADDRESS_MARKS,
        CLOCK,
        HostedMarketContexts,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        blocks: MailBlockRepository,
        marks: MailAddressMarks,
        clock: Clock,
        hosted: HostedMarketContexts,
      ) => new NotificationsMailBlocks({ unitOfWork, blocks, marks, clock, hosted }),
    },
  ],
  exports: [MAIL_BLOCKS],
})
export class MailBlocksModule {}
