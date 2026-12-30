import { ApiProperty } from '@nestjs/swagger';
import type { AdminCreditView } from '../application/use-cases/issue-admin-credit.use-case';
import type {
  AdminCreditListPage,
  AdminCreditRow,
} from '../application/use-cases/list-admin-credit-requests.use-case';
import type { TakeBackView } from '../application/use-cases/view-take-back.use-case';
import type { CreditSummaryView } from '../application/use-cases/view-credit-summary.use-case';
import type { CustomerWalletSummary } from '../application/use-cases/view-customer-wallet.use-case';
import {
  ADMIN_CREDIT_REASONS,
  ADMIN_CREDIT_REJECT_REASONS,
  ADMIN_CREDIT_STATUSES,
  APPROVAL_REASONS,
  MAX_NOTE_LENGTH,
} from '../domain/admin-credit';
import { CREDIT_ROW_ACTIONS } from '../domain/admin-credit-list';
import { TAKE_BACK_REASONS } from '../domain/credit-settlement';
import { WALLET_STATUSES } from '../domain/wallet-status';

// Bodies of the admin credit routes (package 2a). Amounts are minor-unit strings; ids and codes.

export class IssueCreditRequest {
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty({ description: 'Minor units of the Market currency, digits only.', example: '2500' })
  amount!: string;
  @ApiProperty({ description: 'ISO 4217; must be the Market currency.' }) currency!: string;
  @ApiProperty({ enum: [...ADMIN_CREDIT_REASONS] }) reasonCode!: string;
  @ApiProperty({
    required: false,
    maxLength: MAX_NOTE_LENGTH,
    description: 'Free text for the admins only; stored, shown in the admin list, sent nowhere.',
  })
  note?: string;
  @ApiProperty({ description: '8 to 128 of A-Z a-z 0-9 . _ : -; one per issue.' })
  idempotencyKey!: string;
}

export class RejectCreditRequest {
  @ApiProperty({ enum: [...ADMIN_CREDIT_REJECT_REASONS] }) reasonCode!: string;
}

export class AdminCreditBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty({ description: 'Minor units.' }) amount!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: [...ADMIN_CREDIT_REASONS] }) reasonCode!: string;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty({ enum: [...ADMIN_CREDIT_STATUSES] }) status!: string;
  @ApiProperty({ enum: [...APPROVAL_REASONS], nullable: true, type: String })
  approvalReason!: string | null;
  @ApiProperty({ format: 'uuid' }) requestedBy!: string;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) expiresAt!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) decidedBy!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ enum: [...ADMIN_CREDIT_REJECT_REASONS], nullable: true, type: String })
  decisionReason!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) journalId!: string | null;
}

const NAMED = 'Personal data. Null when unknown, or without identity.customer-account.view.';

export class CreditRowBody extends AdminCreditBody {
  @ApiProperty({ nullable: true, type: String, description: NAMED }) customerName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: NAMED }) customerEmail!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'The display name of the admin.' })
  requestedByName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'The display name of the admin.' })
  decidedByName!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Minor units of it not spent, not set aside for an order and not expired; null when it was not given.',
  })
  left!: string | null;
  @ApiProperty({ description: 'Minor units of it that admins took back.' }) takenBack!: string;
  @ApiProperty({
    enum: [...CREDIT_ROW_ACTIONS],
    isArray: true,
    description:
      'The row Actions menu: open always; approve and reject on a pending request of another ' +
      'admin that has not expired, for a caller with wallet.credit.approve; take-back while ' +
      'something is left of it, for a caller with wallet.credit.settle.',
  })
  actions!: string[];
}

class CreditCountsBody {
  @ApiProperty() pending!: number;
  @ApiProperty() decided!: number;
  @ApiProperty() granted!: number;
  @ApiProperty() all!: number;
}

export class CreditListBody {
  @ApiProperty({ type: [CreditRowBody], description: "In the list's sort (newest first)." })
  entries!: CreditRowBody[];
  @ApiProperty({
    type: CreditCountsBody,
    description: 'The number of requests per view for the Market, whatever the filter.',
  })
  counts!: CreditCountsBody;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers: the requests that match. Previous/Next: null.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Page numbers: the page; else null.' })
  page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Previous/Next: the cursor of the next page, or null on the last one.',
  })
  nextCursor!: string | null;
  @ApiProperty({
    enum: ['shown', 'hidden', 'unavailable'],
    description:
      'Whether customers could be named. hidden: the caller lacks identity.customer-account.view, ' +
      'so a searched name matches nobody.',
  })
  names!: string;
  @ApiProperty({
    description: 'The searched name stands for more than 200 customers: only 200 were looked at.',
  })
  searchCapped!: boolean;
}

export class CustomerWalletBody {
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty({ nullable: true, type: String, description: NAMED }) customerName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: NAMED }) customerEmail!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: [...WALLET_STATUSES] }) marketStatus!: string;
  @ApiProperty({ enum: ['active', 'frozen', 'closed', 'none'] }) accountStatus!: string;
  @ApiProperty({ description: 'Minor units.' }) available!: string;
  @ApiProperty({ description: 'Minor units of `available` that are promotional credit.' })
  availablePromo!: string;
  @ApiProperty({ description: 'Minor units of `available` that came from refunds.' })
  availableRefund!: string;
  @ApiProperty({ description: 'Minor units.' }) held!: string;
  @ApiProperty({ description: 'Minor units.' }) balanceCap!: string;
  @ApiProperty({ description: 'Minor units that may still be granted before the cap.' })
  roomUnderCap!: string;
  @ApiProperty({ description: 'Minor units; above it an issue needs a second admin.' })
  issueCap!: string;
  @ApiProperty({ description: 'Minor units per admin per day in the Market time zone.' })
  dailyCap!: string;
  @ApiProperty({
    description: 'Minor units the calling admin counted today (granted, pending, approved).',
  })
  usedToday!: string;
  @ApiProperty({
    description:
      'A settlement of all this credit waits for a second admin: no other can be asked for.',
  })
  settlementWaits!: boolean;
}

const instant = (value: { toString(): string } | null): string | null =>
  value === null ? null : value.toString();

export const adminCreditBody = (view: AdminCreditView): AdminCreditBody => ({
  id: view.id,
  customerAccountId: view.customerAccountId,
  amount: view.amount.toString(),
  currency: view.currency,
  reasonCode: view.reasonCode,
  note: view.note,
  status: view.status,
  approvalReason: view.approvalReason,
  requestedBy: view.requestedBy,
  requestedAt: view.requestedAt.toString(),
  expiresAt: instant(view.expiresAt),
  decidedBy: view.decidedBy,
  decidedAt: instant(view.decidedAt),
  decisionReason: view.decisionReason,
  journalId: view.journalId,
});

const creditRowBody = (row: AdminCreditRow): CreditRowBody => ({
  ...adminCreditBody(row),
  customerName: row.customerName,
  customerEmail: row.customerEmail,
  requestedByName: row.requestedByName,
  decidedByName: row.decidedByName,
  left: row.left?.toString() ?? null,
  takenBack: row.takenBack.toString(),
  actions: [...row.actions],
});

export const creditListBody = (page: AdminCreditListPage): CreditListBody => ({
  entries: page.entries.map(creditRowBody),
  counts: { ...page.counts },
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  nextCursor: page.nextCursor,
  names: page.names,
  searchCapped: page.searchCapped,
});

export const customerWalletBody = (view: CustomerWalletSummary): CustomerWalletBody => ({
  customerAccountId: view.customerAccountId,
  customerName: view.customerName,
  customerEmail: view.customerEmail,
  currency: view.currency,
  marketStatus: view.marketStatus,
  accountStatus: view.accountStatus,
  available: view.available.toString(),
  availablePromo: view.availablePromo.toString(),
  availableRefund: view.availableRefund.toString(),
  held: view.held.toString(),
  balanceCap: view.balanceCap.toString(),
  roomUnderCap: view.roomUnderCap.toString(),
  issueCap: view.issueCap.toString(),
  dailyCap: view.dailyCap.toString(),
  usedToday: view.usedToday.toString(),
  settlementWaits: view.settlementWaits,
});

export class TakeBackCreditRequest {
  @ApiProperty({ description: 'Minor units, digits only: up to `left`.', example: '2500' })
  amount!: string;
  @ApiProperty({ description: 'ISO 4217; must be the Market currency.' }) currency!: string;
  @ApiProperty({
    enum: [...TAKE_BACK_REASONS],
    description:
      'For the admins only. For the credit of a promotion: duplicate, not-justified or misuse.',
  })
  reasonCode!: string;
  @ApiProperty({
    required: false,
    maxLength: 64,
    description: 'The support ticket, if there is one. Not a name or an email.',
  })
  ticketRef?: string;
  @ApiProperty({ description: '8 to 128 of A-Z a-z 0-9 . _ : -; one per take-back.' })
  idempotencyKey!: string;
}

export class TakeBackViewBody {
  @ApiProperty({ format: 'uuid', nullable: true, type: String, description: 'Of an admin credit.' })
  creditRequestId!: string | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The grant of credit that a promotion gave.',
  })
  grantJournalId!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Minor units that were given.' }) amount!: string;
  @ApiProperty({ description: 'Minor units taken back so far.' }) takenBack!: string;
  @ApiProperty({
    description: 'Minor units not spent, not set aside for an order and not expired.',
  })
  left!: string;
  @ApiProperty({ description: 'The most the calling admin takes back alone now, minor units.' })
  alone!: string;
  @ApiProperty({ description: "A request about this customer's credit waits: no other is taken." })
  requestWaits!: boolean;
}

export const takeBackViewBody = (view: TakeBackView): TakeBackViewBody => ({
  creditRequestId: view.creditRequestId,
  grantJournalId: view.grantJournalId,
  currency: view.currency,
  amount: view.amount.toString(),
  takenBack: view.takenBack.toString(),
  left: view.left.toString(),
  alone: view.alone.toString(),
  requestWaits: view.requestWaits,
});

export class CreditSummaryBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Minor units all customers hold, with what orders set aside.' })
  owed!: string;
  @ApiProperty({ description: 'Minor units of promotional credit that end within 30 days.' })
  expiresSoon!: string;
  @ApiProperty({ description: 'Minor units admins asked to give, waiting for a second admin.' })
  waiting!: string;
  @ApiProperty({ description: 'How many requests that is.' }) waitingCount!: number;
}

export const creditSummaryBody = (view: CreditSummaryView): CreditSummaryBody => ({
  currency: view.currency,
  owed: view.owed.toString(),
  expiresSoon: view.expiresSoon.toString(),
  waiting: view.waiting.toString(),
  waitingCount: view.waitingCount,
});
