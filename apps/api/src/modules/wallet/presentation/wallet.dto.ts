import { ApiProperty } from '@nestjs/swagger';
import type { HistoryView } from '../application/use-cases/view-my-history.use-case';
import type { MyWalletView } from '../application/use-cases/view-my-wallet.use-case';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import type { SettingsPage } from '../application/use-cases/view-wallet-settings.use-case';
import { WALLET_STATUS_REASONS, WALLET_STATUSES } from '../domain/wallet-status';

// Bodies of the wallet routes. Amounts are minor-unit strings; ids and codes only.

class ExpiringBody {
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ description: 'Minor units.' }) amount!: string;
}

export class MyWalletBody {
  @ApiProperty({ description: 'ISO 4217, the Market currency.' }) currency!: string;
  @ApiProperty({ description: 'Minor units the customer can spend now.' }) available!: string;
  @ApiProperty({ description: 'Minor units set aside for orders in progress.' }) held!: string;
  @ApiProperty({ enum: [...WALLET_STATUSES] }) marketStatus!: string;
  @ApiProperty({ type: [ExpiringBody], description: 'Promo credit expiring soon, soonest first.' })
  expiringSoon!: ExpiringBody[];
  @ApiProperty({
    description:
      'Whether checkout takes store credit in this Market. The wallet must also be active.',
  })
  spendsAtCheckout!: boolean;
}

class HistoryEntryBody {
  @ApiProperty({ format: 'uuid' }) journalId!: string;
  @ApiProperty({
    enum: [
      'grant-promo',
      'grant-refund',
      'hold',
      'capture',
      'release',
      'expire',
      'clawback',
      'return',
      'settle',
      'reverse',
    ],
  })
  kind!: string;
  @ApiProperty({ description: 'Minor units, signed: credit positive, spend negative.' })
  amount!: string;
  @ApiProperty() reasonCode!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'One of your own orders. Null for credit given or taken back: it can be for the order of a friend you invited.',
  })
  orderId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class HistoryBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [HistoryEntryBody], description: 'Newest first.' })
  entries!: HistoryEntryBody[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export class SettingsBody {
  @ApiProperty({ enum: [...WALLET_STATUSES] }) status!: string;
  @ApiProperty({ enum: [...WALLET_STATUS_REASONS], nullable: true, type: String })
  reason!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) updatedAt!: string | null;
  @ApiProperty({
    type: Number,
    minimum: 0,
    description: '0 while never switched. Send it back as expectedVersion.',
  })
  version!: number;
  @ApiProperty({
    type: LastChangedDto,
    nullable: true,
    description: 'Who switched the wallet last and when; null while it was never switched.',
  })
  lastChanged!: LastChangedDto | null;
}

/** The System requests review a switch opened (Admin Inbox › System requests, area money). */
export class ReviewRequestRef {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Shown as SR-<number>.' }) number!: number;
}

export class SettingsChangeBody extends SettingsBody {
  @ApiProperty({
    type: ReviewRequestRef,
    nullable: true,
    description:
      'The review this switch opened in Admin Inbox › System requests; null when the Market ' +
      'does not review area money or nothing changed.',
  })
  request!: ReviewRequestRef | null;
}

export class SetSettingsRequest {
  @ApiProperty({ enum: [...WALLET_STATUSES] }) status!: string;
  @ApiProperty({
    enum: [...WALLET_STATUS_REASONS],
    required: false,
    description: 'Required for paused and frozen; not allowed for off and active.',
  })
  reasonCode?: string;
  @ApiProperty({
    type: Number,
    minimum: 0,
    description:
      'The `version` the admin saw. A different current version answers 409 wallet.settings-conflict.',
  })
  expectedVersion!: number;
  @ApiProperty({
    required: false,
    description:
      "The admin's note for the reviewer, 1 to 500 characters; required while the Market " +
      'reviews area money in Admin Inbox › System requests (else 400 on note), ignored otherwise.',
  })
  note?: string;
}

export const myWalletBody = (view: MyWalletView): MyWalletBody => ({
  currency: view.currency,
  available: view.available.toString(),
  held: view.held.toString(),
  marketStatus: view.marketStatus,
  expiringSoon: view.expiringSoon.map((lot) => ({
    expiresAt: lot.expiresAt.toString(),
    amount: lot.amount.toString(),
  })),
  spendsAtCheckout: view.spendsAtCheckout,
});

export const historyBody = (view: HistoryView): HistoryBody => ({
  currency: view.currency,
  entries: view.entries.map((entry) => ({
    journalId: entry.journalId,
    kind: entry.kind,
    amount: entry.amount.toString(),
    reasonCode: entry.reasonCode,
    orderId: entry.orderId,
    createdAt: entry.createdAt.toString(),
  })),
  nextCursor: view.nextCursor,
});

export const settingsBody = (view: SettingsPage): SettingsBody => ({
  status: view.status,
  reason: view.reason,
  updatedAt: view.updatedAt === null ? null : view.updatedAt.toString(),
  version: view.version,
  lastChanged: lastChangedBody(view.lastChanged),
});

export const settingsChangeBody = (
  view: SettingsPage & {
    readonly request: { readonly id: string; readonly number: number } | null;
  },
): SettingsChangeBody => ({
  ...settingsBody(view),
  request: view.request === null ? null : { id: view.request.id, number: view.request.number },
});
