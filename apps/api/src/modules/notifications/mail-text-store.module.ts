import { Module } from '@nestjs/common';
import { MAIL_TEXT_STORE } from '../../platform/mail/texts/mail-texts-in-force';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { NotificationsMailTextStore } from './application/mail-text-store';
import {
  MAIL_TEXT_REPOSITORY,
  type MailTextRepository,
} from './application/ports/mail-text.repository';
import { mailTextRepositoryProvider } from './infrastructure/notifications-providers';

/**
 * Binds `platform/mail`'s store of edited texts (ADR-0075). A module of its own, because the global
 * `MailModule` imports it: `NotificationsModule` imports almost every module that sends mail.
 */
@Module({
  providers: [
    mailTextRepositoryProvider,
    {
      provide: MAIL_TEXT_STORE,
      inject: [UNIT_OF_WORK, MAIL_TEXT_REPOSITORY],
      useFactory: (unitOfWork: UnitOfWork, mailTexts: MailTextRepository) =>
        new NotificationsMailTextStore({ unitOfWork, mailTexts }),
    },
  ],
  exports: [MAIL_TEXT_STORE],
})
export class MailTextStoreModule {}
