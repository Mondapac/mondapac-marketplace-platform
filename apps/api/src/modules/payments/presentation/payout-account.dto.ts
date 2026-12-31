import { ApiProperty } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type {
  AccountListPage,
  ConnectedAccountRow,
} from '../application/use-cases/admin-list-connected-accounts.use-case';
import type { ConnectedAccountDetail } from '../application/use-cases/admin-view-connected-account.use-case';
import type {
  PayoutAccountLink,
  PayoutAccountView,
  PayoutChangeView,
} from '../application/use-cases/view-payout-account.use-case';
import { ACCOUNT_STATUSES } from '../domain/connected-account';
import { REPORT_CHANNELS, REPORT_RESOLUTIONS } from '../domain/payout-account-report';
import { CHANGE_KINDS } from '../domain/payout-change';

// Answers of the payout-account routes: a status, counts, flags and the kind and time of each
// bank change. No Stripe id, bank detail or requirement content ever leaves the module.

export class PayoutChangeReportBody {
  @ApiProperty({
    enum: ['open', 'withdrawn', 'settled'],
    description: '`withdrawn`: the owner took it back; payouts wait until an admin has settled it.',
  })
  state!: string;

  @ApiProperty({
    enum: [...REPORT_CHANNELS],
    description: 'A report that support made cannot be taken back in the seller panel.',
  })
  channel!: string;

  @ApiProperty({ description: 'ISO 8601 instant (UTC).' })
  reportedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  withdrawnAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "When Stripe's payouts went on again (after 14 days) with the report still open.",
  })
  pauseEndedAt!: string | null;

  @ApiProperty({ type: String, enum: [...REPORT_RESOLUTIONS], nullable: true })
  resolution!: string | null;

  @ApiProperty({ type: String, nullable: true })
  resolvedAt!: string | null;
}

export class PayoutChangeBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'ISO 8601 instant (UTC).' })
  detectedAt!: string;

  @ApiProperty({ enum: [...CHANGE_KINDS] })
  kind!: string;

  @ApiProperty({
    type: PayoutChangeReportBody,
    nullable: true,
    description: '"This wasn\'t me": the report of this change, or null.',
  })
  report!: PayoutChangeReportBody | null;
}

export class PayoutAccountBody {
  @ApiProperty({ enum: [...ACCOUNT_STATUSES, 'not-connected'] })
  status!: string;

  @ApiProperty({
    description: 'Stripe can pay this seller (status enabled) and no waiting period is running.',
  })
  ready!: boolean;

  @ApiProperty({ description: 'How many items Stripe still asks of the seller.' })
  requirementsDue!: number;

  @ApiProperty()
  requirementsPastDue!: boolean;

  @ApiProperty({ description: 'The signed-in Seller Owner has two-step sign-in on.' })
  secondFactorActive!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ISO 8601 instant: the end of the waiting period after a bank change.',
  })
  coolingOffUntil!: string | null;

  @ApiProperty({ description: 'Stripe payouts are paused for the waiting period.' })
  payoutsPaused!: boolean;

  @ApiProperty({
    type: String,
    enum: ['available', 'under-review'],
    nullable: true,
    description:
      'Set when the account is closed at Stripe: the owner can connect a new one, or waits until an ' +
      'open report is settled.',
  })
  replacement!: string | null;

  @ApiProperty({
    type: [PayoutChangeBody],
    description: 'Newest first: the last 10, and older ones with an open report.',
  })
  changes!: PayoutChangeBody[];
}

export class PayoutAccountLinkBody extends PayoutAccountBody {
  @ApiProperty({
    description:
      'The one-time hosted Stripe page: open it at once, do not store or log it. The answer is no-store.',
  })
  url!: string;
}

export class ConnectedAccountRowBody {
  @ApiProperty({ format: 'uuid' })
  sellerId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The seller's public store name; null when sellers cannot say.",
  })
  sellerName!: string | null;

  @ApiProperty({ enum: [...ACCOUNT_STATUSES] })
  status!: string;

  @ApiProperty()
  ready!: boolean;

  @ApiProperty()
  requirementsDue!: number;

  @ApiProperty()
  requirementsPastDue!: boolean;

  @ApiProperty({ type: String, nullable: true })
  coolingOffUntil!: string | null;

  @ApiProperty()
  payoutsPaused!: boolean;

  @ApiProperty({ type: String, nullable: true })
  lastReadAt!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class ConnectedAccountDetailBody extends ConnectedAccountRowBody {
  @ApiProperty({ description: '1, and one more for each account that replaced a closed one.' })
  accountNumber!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'When the account was closed at Stripe; null too for one Stripe only rejected.',
  })
  closedAt!: string | null;

  @ApiProperty({ description: 'There is an account at Stripe that can be closed.' })
  closable!: boolean;

  @ApiProperty({
    type: [PayoutChangeBody],
    description: 'Newest first: the last 10, and older ones with an open report.',
  })
  changes!: PayoutChangeBody[];
}

export class ConnectedAccountCheckBody {
  @ApiProperty({
    enum: ['checked', 'recent'],
    description: '`recent`: a read that is only moments old, or a newer one, is shown.',
  })
  outcome!: string;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'False when the bank account could not be compared with the one on record. Null for `recent`.',
  })
  bankCompared!: boolean | null;

  @ApiProperty({ type: ConnectedAccountDetailBody })
  account!: ConnectedAccountDetailBody;
}

export class PayoutAccountReminderBody {
  @ApiProperty({ enum: ['reminded-today'] })
  state!: string;
}

export class AccountListRowBody extends ConnectedAccountRowBody {
  @ApiProperty({
    type: [String],
    enum: ['open'],
    description: 'The row actions the caller may run.',
  })
  actions!: string[];
}

export class AccountStatusCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty({ name: 'not-started' }) 'not-started'!: number;
  @ApiProperty() pending!: number;
  @ApiProperty() enabled!: number;
  @ApiProperty() restricted!: number;
  @ApiProperty() rejected!: number;
}

export class ConnectedAccountPageBody {
  @ApiProperty({ type: [AccountListRowBody] })
  items!: AccountListRowBody[];

  @ApiProperty({
    type: AccountStatusCountsBody,
    nullable: true,
    description: 'Per status tab for the same search and filters; null in Previous/Next.',
  })
  counts!: AccountStatusCountsBody | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Null in Previous/Next.' })
  total!: number | null;

  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The older card\'s "Show more": set when rows are newest created first and more follow.',
  })
  nextCursor!: string | null;
  @ApiProperty({
    description:
      'The store search matched more stores than it can carry: the rows, total and counts cover ' +
      'only those it answered. Narrow the search.',
  })
  searchCapped!: boolean;
}

const text = (instant: Temporal.Instant): string => instant.toString();
const optionalText = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : text(instant);

const changeBody = (change: PayoutChangeView): PayoutChangeBody => ({
  id: change.id,
  detectedAt: text(change.detectedAt),
  kind: change.kind,
  report:
    change.report === null
      ? null
      : {
          state: change.report.state,
          channel: change.report.channel,
          reportedAt: text(change.report.reportedAt),
          withdrawnAt: optionalText(change.report.withdrawnAt),
          pauseEndedAt: optionalText(change.report.pauseEndedAt),
          resolution: change.report.resolution,
          resolvedAt: optionalText(change.report.resolvedAt),
        },
});

export const payoutAccountBody = (view: PayoutAccountView): PayoutAccountBody => ({
  status: view.status,
  ready: view.ready,
  requirementsDue: view.requirementsDue,
  requirementsPastDue: view.requirementsPastDue,
  secondFactorActive: view.secondFactorActive,
  coolingOffUntil: optionalText(view.coolingOffUntil),
  payoutsPaused: view.payoutsPaused,
  replacement: view.replacement,
  changes: view.changes.map(changeBody),
});

export const payoutAccountLinkBody = (link: PayoutAccountLink): PayoutAccountLinkBody => ({
  ...payoutAccountBody(link),
  url: link.url,
});

export const connectedAccountRowBody = (row: ConnectedAccountRow): ConnectedAccountRowBody => ({
  sellerId: row.sellerId,
  sellerName: row.sellerName,
  status: row.status,
  ready: row.ready,
  requirementsDue: row.requirementsDue,
  requirementsPastDue: row.requirementsPastDue,
  coolingOffUntil: optionalText(row.coolingOffUntil),
  payoutsPaused: row.payoutsPaused,
  lastReadAt: optionalText(row.lastReadAt),
  createdAt: text(row.createdAt),
});

export const connectedAccountDetailBody = (
  detail: ConnectedAccountDetail,
): ConnectedAccountDetailBody => ({
  ...connectedAccountRowBody(detail),
  accountNumber: detail.accountNumber,
  closedAt: optionalText(detail.closedAt),
  closable: detail.closable,
  changes: detail.changes.map(changeBody),
});

export const connectedAccountPageBody = (page: AccountListPage): ConnectedAccountPageBody => ({
  items: page.items.map((row) => ({ ...connectedAccountRowBody(row), actions: [...row.actions] })),
  counts: page.counts === null ? null : { ...page.counts },
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
  nextCursor: page.nextCursor,
  searchCapped: page.searchCapped,
});

export class PayoutAccountCodeRequest {
  @ApiProperty({
    description: 'A current 6-digit code from the authenticator app, or a recovery code.',
  })
  code!: string;
}

export class ResolvePayoutReportRequest {
  @ApiProperty({
    enum: [...REPORT_RESOLUTIONS],
    description:
      '`owner-confirmed` only after the owner took the report back; `account-closed` only for an ' +
      'account that Stripe closed.',
  })
  resolution!: string;
}
