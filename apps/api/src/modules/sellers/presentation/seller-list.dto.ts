import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SELLER_STATUSES } from '../domain/seller-status';
import {
  LIST_DEFAULT_LIMIT,
  LIST_KINDS,
  LIST_MAX_LIMIT,
  LIST_TABS,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
} from '../domain/seller-list';
import { TAX_CHECK_FILTERS, TAX_CHECK_PROBLEMS } from '../domain/tax-check';
import {
  SELLER_LIST_EXPORT_COLUMNS,
  SELLER_LIST_ROW_ACTIONS,
  SELLER_LIST_SORT_KEYS,
} from '../domain/seller-super-list';

/**
 * The request of the admin seller list (sellers design 7.8; SEL-14). A POST body, so a search
 * term never sits in a URL, an access log or a referrer. Closed: any other field is
 * `validation.failed`.
 */
export class SellerListRequest {
  @ApiPropertyOptional({
    enum: LIST_TABS,
    default: 'awaiting-review',
    description:
      'The tab. awaiting-review, changes-needed, incomplete and all are read from the seller ' +
      'files. not-approved, approved and suspended page through the access state of ' +
      'identity, newest first, and need identity.seller-access.view too (else access.denied); ' +
      'they take no search, kind or outsideArea. Every rejected seller is under not-approved; ' +
      'changes-needed holds the sellers a reviewer asked for changes.',
  })
  tab?: (typeof LIST_TABS)[number];

  @ApiPropertyOptional({
    enum: LIST_KINDS,
    description: 'Awaiting review only: a new application or a change request.',
  })
  kind?: (typeof LIST_KINDS)[number];

  @ApiPropertyOptional({
    description:
      'Incomplete only: files whose saved address is outside every area that takes new sellers.',
  })
  outsideArea?: boolean;

  @ApiPropertyOptional({
    description:
      'The tabs read from the seller files only: files whose service area has this code. A code ' +
      'that names no area lists nothing. Not for the identity state tabs.',
  })
  areaCode?: string;

  @ApiPropertyOptional({
    minLength: SEARCH_MIN_LENGTH,
    maxLength: SEARCH_MAX_LENGTH,
    description:
      'A prefix of the store name, and of the shop slug when it has only slug characters. ' +
      'Never a business number. A term that names too many sellers is search.too-broad.',
  })
  search?: string;

  @ApiPropertyOptional({
    description:
      'The `next` of the previous page, for the same tab. Pass it back unchanged; it is not ' +
      'signed and carries no secret.',
  })
  after?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: LIST_MAX_LIMIT,
    default: LIST_DEFAULT_LIMIT,
    description: 'Rows per page.',
  })
  limit?: number;
}

/** The Seller Owner of a row (identity's admin read); personal data, escaped text only. */
export class SellerListOwnerView {
  @ApiProperty({ type: String, nullable: true })
  displayName!: string | null;

  @ApiProperty({ description: 'The sign-in address, as typed.' })
  email!: string;
}

export class SellerListHealthView {
  @ApiProperty({ description: 'The local date of the snapshot (YYYY-MM-DD).' })
  day!: string;

  @ApiProperty({
    enum: ['scored', 'new', 'no-data'],
    description: '`new` below the Market minimum of orders; `no-data` when no metric has data.',
  })
  kind!: 'scored' | 'new' | 'no-data';

  @ApiProperty({ type: String, enum: ['healthy', 'at-risk', 'unhealthy'], nullable: true })
  band!: 'healthy' | 'at-risk' | 'unhealthy' | null;

  @ApiProperty({ type: Number, nullable: true, description: '0 to 100; null unless `scored`.' })
  score!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The metric that set the score (show it next to the number); null unless `scored`.',
  })
  lowestMetric!: string | null;
}

/**
 * One row of the admin list: clear fields of the seller file, no business data; the owner only
 * for a caller holding identity.seller-access.view.
 */
export class SellerListRowView {
  @ApiProperty({ description: 'The seller id (UUID v7).' })
  sellerId!: string;

  @ApiProperty({ type: String, nullable: true })
  storeName!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The held shop slug, else the slug of the draft; null before one is chosen.',
  })
  slug!: string | null;

  @ApiProperty({
    type: String,
    enum: [...SELLER_STATUSES, 'hidden'],
    nullable: true,
    description:
      'The status of the seller file. `hidden` when the caller does not also hold ' +
      'identity.seller-access.view (the status shows the access state identity owns); null ' +
      'when identity does not know the seller.',
  })
  status!: string | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Whether a rejected seller may apply again; null for any other seller, and with a hidden ' +
      'status.',
  })
  mayApplyAgain!: boolean | null;

  @ApiProperty({
    type: SellerListOwnerView,
    nullable: true,
    description:
      'The Seller Owner, personal data: null when the caller does not also hold ' +
      'identity.seller-access.view, when identity does not know the seller, or before an owner ' +
      'invitation is accepted.',
  })
  owner!: SellerListOwnerView | null;

  @ApiProperty({ enum: ['self', 'invitation'] })
  origin!: 'self' | 'invitation';

  @ApiProperty({
    type: String,
    enum: LIST_KINDS,
    nullable: true,
    description: 'The kind of the pending submission; null when none is pending.',
  })
  kind!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ISO instant the pending submission was made.',
  })
  submittedAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'ISO instant by which the pending submission is answered; null when none is pending or no ' +
      'time was promised.',
  })
  reviewDueAt!: string | null;

  @ApiProperty({
    description: 'Whether that day is over in the zone of the seller, on the server clock.',
  })
  answerLate!: boolean;

  @ApiProperty({ type: String, nullable: true })
  serviceAreaCode!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'English display name of the service area; null when none is configured.',
  })
  serviceAreaName!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description: 'The main business activity of the seller (an id); null when it has none.',
  })
  mainActivityId!: string | null;

  @ApiProperty({ description: 'How many business activities the seller carries.' })
  activityCount!: number;

  @ApiProperty({ type: String, nullable: true, description: 'IANA zone id of the seller.' })
  timezone!: string | null;

  @ApiProperty({ description: 'ISO instant.' })
  createdAt!: string;

  @ApiProperty({ description: 'ISO instant of the latest change of the file.' })
  lastChangedAt!: string;

  @ApiProperty({
    type: SellerListHealthView,
    nullable: true,
    description:
      'The latest stored health of the seller; null before any night has measured it, or when ' +
      'the health store could not answer (the list still answers).',
  })
  health!: SellerListHealthView | null;
}

export class SellerListAwaitingCounts {
  @ApiProperty()
  onboarding!: number;

  @ApiProperty()
  identityChange!: number;
}

export class SellerListCounts {
  @ApiProperty({ type: SellerListAwaitingCounts })
  awaitingReview!: SellerListAwaitingCounts;

  @ApiProperty({ description: 'A reviewer asked for changes and no newer submission waits.' })
  changesNeeded!: number;

  @ApiProperty()
  incomplete!: number;

  @ApiProperty()
  all!: number;
}

export class SellerListStateCounts {
  @ApiProperty()
  notApproved!: number;

  @ApiProperty()
  approved!: number;

  @ApiProperty()
  suspended!: number;
}

export class SellerListAreaView {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}

export class SellerListBody {
  @ApiProperty({ enum: LIST_TABS })
  tab!: (typeof LIST_TABS)[number];

  @ApiProperty({ type: [SellerListRowView] })
  items!: SellerListRowView[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Send as `after` for the next page; null after the last page.',
  })
  next!: string | null;

  @ApiProperty({ type: SellerListCounts })
  counts!: SellerListCounts;

  @ApiProperty({
    type: [SellerListAreaView],
    description: 'Every service area of the Market with its English name, for the area filter.',
  })
  areas!: SellerListAreaView[];

  @ApiProperty({
    type: SellerListStateCounts,
    nullable: true,
    description:
      'The counts of the identity state tabs, with the first page of a tab; null on a later ' +
      'page of a file tab, and when the caller does not also hold identity.seller-access.view.',
  })
  stateCounts!: SellerListStateCounts | null;

  @ApiProperty({
    description:
      "True when the health of this page could not be loaded: every row's `health` is then null " +
      'because of the failure, not because the seller is unmeasured.',
  })
  healthUnavailable!: boolean;
}

/**
 * The request of the Sellers super list (list 15): a POST body, so a search term never sits in a
 * URL. Closed: any other field is `validation.failed`.
 */
export class SellerSuperListRequest {
  @ApiPropertyOptional({
    enum: LIST_TABS,
    default: 'all',
    description:
      'The tab. awaiting-review, changes-needed, incomplete and all are read from the seller ' +
      'files (page numbers to row 1,000,000). not-approved, approved and suspended page through the ' +
      'access state of identity, newest first, to row 2,000, and need ' +
      'identity.seller-access.view too (else access.denied); they take no q, kind, outsideArea, ' +
      'areaCode or name sort.',
  })
  view?: (typeof LIST_TABS)[number];

  @ApiPropertyOptional({ enum: LIST_KINDS, description: 'Awaiting review only.' })
  kind?: (typeof LIST_KINDS)[number];

  @ApiPropertyOptional({
    oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['true', 'false'] }],
    description:
      'Incomplete only: files whose saved address is outside every area that takes new sellers.',
  })
  outsideArea?: boolean | 'true' | 'false';

  @ApiPropertyOptional({
    description: 'The tabs read from the seller files only: one service area.',
  })
  areaCode?: string;

  @ApiPropertyOptional({
    description:
      'The tabs read from the seller files only: sellers carrying this business activity (an id), ' +
      'or `none` for sellers with no activity.',
  })
  activityId?: string;

  @ApiPropertyOptional({
    oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['true', 'false'] }],
    description:
      'The tabs read from the seller files only: sellers with a commission rate of their own in force ' +
      'now. Needs commission-payouts.settlement.view too (else access.denied).',
  })
  ownRate?: boolean | 'true' | 'false';

  @ApiPropertyOptional({
    enum: TAX_CHECK_FILTERS,
    description:
      'The tab all only, and only with sellers.tax-registration.view (else access.denied): ' +
      'approved sellers the business register contradicts. differs: the other answer about the tax ' +
      'registration; not-active: the business number is unknown or cancelled; open: both.',
  })
  taxCheck?: (typeof TAX_CHECK_FILTERS)[number];

  @ApiPropertyOptional({
    minLength: SEARCH_MIN_LENGTH,
    maxLength: SEARCH_MAX_LENGTH,
    description:
      'A prefix of the store name, and of the shop slug when it has only slug characters; the ' +
      'tabs read from the seller files only. A term naming too many sellers is search.too-broad.',
  })
  q?: string;

  @ApiPropertyOptional({
    description:
      'Seller ids with commas between them, at most 100: these sellers and no others, for a ' +
      'screen that shows its picks by name. Only with the tab all and no other filter; an id ' +
      'with no file in the Market is left out.',
  })
  ids?: string;

  @ApiPropertyOptional({
    enum: SELLER_LIST_SORT_KEYS,
    default: 'queue',
    description:
      "queue is the tab's own order (awaiting review: oldest submission first; incomplete: " +
      'latest change first; changes needed, all and the state tabs: newest seller first); name is the store ' +
      'name, A to Z, a seller with no name last; tax-due, only with taxCheck: numbers that are not ' +
      'active, then the soonest day to settle by. The seller id breaks a tie. A state tab takes ' +
      'queue, desc only.',
  })
  sort?: (typeof SELLER_LIST_SORT_KEYS)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  direction?: 'asc' | 'desc';

  @ApiPropertyOptional({
    enum: ['pages', 'prev-next'],
    default: 'pages',
    description: "The Market's List paging setting: page numbers with a total, or Previous/Next.",
  })
  paging?: 'pages' | 'prev-next';

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  pageSize?: number;
}

/** The export of the Sellers super list: the list's selector, or the chosen ids. */
export class SellerSuperListExportRequest {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'csv' })
  format?: 'csv' | 'xlsx';

  @ApiPropertyOptional({
    description: `Comma-separated optional columns (${SELLER_LIST_EXPORT_COLUMNS.join(', ')}).`,
  })
  columns?: string;

  @ApiPropertyOptional({
    description:
      'Comma-separated seller ids, at most 200, no repeat; no selector or sort beside them. An ' +
      'id with no seller file in the Market refuses the whole file (file.not-found).',
  })
  ids?: string;

  @ApiPropertyOptional({ enum: LIST_TABS, default: 'all' }) view?: string;
  @ApiPropertyOptional({ enum: LIST_KINDS }) kind?: string;
  @ApiPropertyOptional({
    oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['true', 'false'] }],
  })
  outsideArea?: boolean | 'true' | 'false';
  @ApiPropertyOptional() areaCode?: string;
  @ApiPropertyOptional() activityId?: string;
  @ApiPropertyOptional({
    oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['true', 'false'] }],
  })
  ownRate?: boolean | 'true' | 'false';
  @ApiPropertyOptional({ enum: TAX_CHECK_FILTERS }) taxCheck?: string;
  @ApiPropertyOptional({ minLength: SEARCH_MIN_LENGTH, maxLength: SEARCH_MAX_LENGTH }) q?: string;
  @ApiPropertyOptional({ enum: SELLER_LIST_SORT_KEYS }) sort?: string;
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) direction?: string;
}

export class SellerListTaxCheckView {
  @ApiProperty({ enum: TAX_CHECK_PROBLEMS })
  problem!: (typeof TAX_CHECK_PROBLEMS)[number];

  @ApiProperty({ type: Boolean, nullable: true, description: "The seller's answer in force." })
  registered!: boolean | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: "The register's answer; null for a number that is not active.",
  })
  registerSays!: boolean | null;

  @ApiProperty({ description: 'ISO instant the check was opened.' })
  since!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'ISO instant a difference is to be settled by.',
  })
  settleBy!: string | null;

  @ApiProperty({ description: 'Whether that instant has passed, on the server clock.' })
  overdue!: boolean;
}

export class SellerSuperListRowView extends SellerListRowView {
  @ApiProperty({
    type: SellerListTaxCheckView,
    nullable: true,
    description:
      'Both answers about the tax registration, when the business register contradicts the seller; ' +
      'null without an open check and without sellers.tax-registration.view.',
  })
  taxCheck!: SellerListTaxCheckView | null;

  @ApiProperty({
    enum: SELLER_LIST_ROW_ACTIONS,
    isArray: true,
    description: 'The row actions the caller may run (Open, the seller file).',
  })
  actions!: string[];

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'The commission rate of its own in force now, in basis points; null on the general rate, and ' +
      'unless `ownRates` is shown.',
  })
  ownRateBps!: number | null;
}

export class SellerSuperListBody {
  @ApiProperty({ enum: LIST_TABS })
  tab!: (typeof LIST_TABS)[number];

  @ApiProperty({ type: [SellerSuperListRowView] })
  items!: SellerSuperListRowView[];

  @ApiProperty({ nullable: true, type: Number, description: 'Null with `paging=prev-next`.' })
  total!: number | null;

  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;

  @ApiProperty({ type: SellerListCounts })
  counts!: SellerListCounts;

  @ApiProperty({
    type: SellerListStateCounts,
    nullable: true,
    description:
      'The counts of the identity state tabs; null when the caller does not also hold ' +
      'identity.seller-access.view.',
  })
  stateCounts!: SellerListStateCounts | null;

  @ApiProperty({ type: [SellerListAreaView] })
  areas!: SellerListAreaView[];

  @ApiProperty({
    description:
      "True when the health of this page could not be loaded (every row's `health` is then null).",
  })
  healthUnavailable!: boolean;

  @ApiProperty({
    enum: ['shown', 'hidden', 'unavailable'],
    description:
      'Whether the rows carry the own commission rates: hidden without ' +
      'commission-payouts.settlement.view, unavailable when they could not be read.',
  })
  ownRates!: 'shown' | 'hidden' | 'unavailable';
}
