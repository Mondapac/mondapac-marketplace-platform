import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { HttpException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS, RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { writeChunks } from '../../../platform/list-export';
import type {
  DecisionAnswer,
  QueueItem,
  QueuePage,
  SellerRequestView,
  SellerRequestsView,
} from '../application/use-cases/activity-requests-list.use-case';
import { REQUEST_EXPORT_COLUMNS } from '../application/use-cases/activity-requests-export.use-case';
import type { BulkDecideAnswer } from '../application/use-cases/activity-requests-bulk-decide.use-case';
import { ActivityRequestApprove } from '../application/use-cases/activity-request-approve.use-case';
import { ActivityRequestTurnDown } from '../application/use-cases/activity-request-turn-down.use-case';
import { ActivityRequestsBulkDecide } from '../application/use-cases/activity-requests-bulk-decide.use-case';
import { ActivityRequestsCount } from '../application/use-cases/activity-requests-count.use-case';
import { ActivityRequestsExport } from '../application/use-cases/activity-requests-export.use-case';
import { ActivityRequestsList } from '../application/use-cases/activity-requests-list.use-case';
import { OwnActivityRequestCreate } from '../application/use-cases/own-activity-request-create.use-case';
import { OwnActivityRequestWithdraw } from '../application/use-cases/own-activity-request-withdraw.use-case';
import { OwnActivityRequestsRead } from '../application/use-cases/own-activity-requests-read.use-case';
import {
  ACTIVITY_CHANGE_REQUEST_STATUSES,
  ACTIVITY_REQUEST_NOTE_MAX,
  ACTIVITY_REQUEST_VIEWS,
} from '../domain/seller-activity-change-request';
import type { StoredActivityAssignment } from '../domain/seller-business-activities';
import { fail } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';

// Seller activity change requests over HTTP (business activities v2 phase 3). Thin adapters: the
// session authenticates; the use cases' gate decides who may act. Unsafe requests also need the
// Market's Origin, `Sec-Fetch-Site: same-origin` and the CSRF header. `Cache-Control: no-store`.

const STATUS: Readonly<Record<string, number>> = {
  'validation.failed': 400,
  'file.not-found': 404,
  'activity-request.not-found': 404,
  'activity-request.not-open': 409,
  'activity-request.open-exists': 409,
  'conflict.stale': 409,
  'batch.too-large': 413,
  'activity-request.too-many': 429,
  'request.throttled': 429,
};

function errorOf(
  error: {
    readonly code: string;
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
    readonly max?: number;
    readonly total?: number;
    readonly retryAfterSeconds?: number;
    readonly details?: object;
  },
  response: Response,
): HttpException {
  if (error.code in ACCESS_DENIED_STATUS) {
    return fail(
      ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS],
      error.code,
      error.details,
    );
  }
  if (error.code === 'validation.failed')
    return fail(400, error.code, { fields: error.fields ?? [] });
  if (error.code === 'batch.too-large') {
    return fail(413, error.code, {
      max: error.max,
      ...(error.total === undefined ? {} : { total: error.total }),
    });
  }
  if (error.code === 'request.throttled' && error.retryAfterSeconds !== undefined) {
    response.setHeader('Retry-After', String(error.retryAfterSeconds));
    return fail(429, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  return fail(STATUS[error.code] ?? 503, error.code);
}

// ---- Bodies ----

export class ActivitySetBody {
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  mainActivityId!: string | null;

  @ApiProperty({ type: [String] })
  extraActivityIds!: string[];
}

export class RequestedSetBody {
  @ApiProperty({ format: 'uuid' })
  mainActivityId!: string;

  @ApiProperty({ type: [String] })
  extraActivityIds!: string[];
}

export class OwnActivityRequestBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'The version to send back to withdraw it.' })
  version!: number;

  @ApiProperty({ enum: ACTIVITY_CHANGE_REQUEST_STATUSES })
  status!: string;

  @ApiProperty({ type: ActivitySetBody, description: 'What the store carried when asking.' })
  before!: ActivitySetBody;

  @ApiProperty({ type: RequestedSetBody })
  requested!: RequestedSetBody;

  @ApiProperty()
  note!: string;

  @ApiProperty({ description: 'UTC, ISO 8601.' })
  requestedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  decidedAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The admin's reason; only on a turned-down request.",
  })
  reason!: string | null;
}

export class OwnActivityRequestsBody {
  @ApiProperty({ type: ActivitySetBody, description: 'What the store carries now.' })
  assigned!: ActivitySetBody;

  @ApiProperty({ type: OwnActivityRequestBody, nullable: true })
  open!: OwnActivityRequestBody | null;

  @ApiProperty({ type: [OwnActivityRequestBody], description: 'Newest first, at most five.' })
  latest!: OwnActivityRequestBody[];
}

export class CreateActivityRequestRequest {
  @ApiProperty({ format: 'uuid', description: 'The wanted main activity. Active, in the Market.' })
  mainActivityId!: string;

  @ApiProperty({ type: [String], maxItems: 9, description: 'Up to nine more, distinct, active.' })
  extraActivityIds!: string[];

  @ApiPropertyOptional({ maxLength: ACTIVITY_REQUEST_NOTE_MAX, description: 'Why, for the admin.' })
  note?: string;
}

export class VersionRequest {
  @ApiProperty({ description: 'The version the page read.' })
  version!: number;
}

export class DecideRequest {
  @ApiProperty({ description: 'The version the page read.' })
  version!: number;

  @ApiPropertyOptional({
    minLength: 1,
    maxLength: 300,
    description:
      'Required to turn down (the seller reads it), optional to approve (kept in the change log). ' +
      'Must not contain personal data.',
  })
  reason?: string;
}

export class BulkDecideItemRequest {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;
}

export class BulkDecideRequest {
  @ApiProperty({ enum: ['approve', 'turn-down'] })
  action!: string;

  @ApiProperty({ type: [BulkDecideItemRequest], maxItems: 50 })
  items!: BulkDecideItemRequest[];

  @ApiPropertyOptional({ maxLength: 300 })
  reason?: string;
}

export class DecisionBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['approved', 'turned-down'] })
  status!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ description: 'False when nothing the seller carries changed.' })
  changed!: boolean;
}

export class BulkDecideRowBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['done', 'skipped', 'failed'] })
  outcome!: string;

  @ApiPropertyOptional({ description: 'Why it was not decided: a stable code.' })
  reason?: string;
}

export class BulkDecideCountsBody {
  @ApiProperty()
  done!: number;

  @ApiProperty({ description: 'Decided or changed meanwhile; never forced.' })
  skipped!: number;

  @ApiProperty()
  failed!: number;
}

export class BulkDecideBody {
  @ApiProperty({ enum: ['approve', 'turn-down'] })
  action!: string;

  @ApiProperty({ type: [BulkDecideRowBody] })
  results!: BulkDecideRowBody[];

  @ApiProperty({ type: BulkDecideCountsBody })
  counts!: BulkDecideCountsBody;
}

export class DeciderBody {
  @ApiProperty({ enum: ['staff', 'seller', 'person'] })
  kind!: string;

  @ApiProperty({ nullable: true, type: String })
  name!: string | null;
}

export class QueueItemBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: ACTIVITY_CHANGE_REQUEST_STATUSES })
  status!: string;

  @ApiProperty({ format: 'uuid' })
  sellerId!: string;

  @ApiProperty({ nullable: true, type: String })
  storeName!: string | null;

  @ApiProperty({ type: ActivitySetBody })
  before!: ActivitySetBody;

  @ApiProperty({ type: RequestedSetBody })
  requested!: RequestedSetBody;

  @ApiProperty({ type: ActivitySetBody, description: 'What the store carries now.' })
  current!: ActivitySetBody;

  @ApiProperty({ type: [String] })
  added!: string[];

  @ApiProperty({ type: [String] })
  removed!: string[];

  @ApiProperty()
  mainChanged!: boolean;

  @ApiProperty({ description: "The seller's note." })
  note!: string;

  @ApiProperty()
  requestedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  decidedAt!: string | null;

  @ApiProperty({ type: DeciderBody, nullable: true })
  decidedBy!: DeciderBody | null;

  @ApiProperty({ nullable: true, type: String })
  reason!: string | null;

  @ApiProperty({ type: [String], description: 'approve and turn-down on an open request.' })
  actions!: string[];
}

export class QueueCountsBody {
  @ApiProperty() open!: number;
  @ApiProperty() approved!: number;
  @ApiProperty({ name: 'turned-down' }) 'turned-down'!: number;
  @ApiProperty() withdrawn!: number;
  @ApiProperty() all!: number;
}

export class QueuePageBody {
  @ApiProperty({ type: [QueueItemBody] })
  items!: QueueItemBody[];

  @ApiProperty({ nullable: true, type: Number })
  total!: number | null;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;

  @ApiProperty({ enum: ['pages', 'prev-next'] })
  paging!: string;

  @ApiProperty()
  hasNext!: boolean;

  @ApiProperty({ type: QueueCountsBody })
  counts!: QueueCountsBody;
}

export class QueueCountBody {
  @ApiProperty({ description: 'Open requests of the Market.' })
  open!: number;
}

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();
const setOf = (set: StoredActivityAssignment): ActivitySetBody => ({
  mainActivityId: set.mainActivityId,
  extraActivityIds: [...set.extraActivityIds],
});

const ownBodyOf = (view: SellerRequestView): OwnActivityRequestBody => ({
  id: view.id,
  version: view.version,
  status: view.status,
  before: setOf(view.before),
  requested: {
    mainActivityId: view.requested.mainActivityId,
    extraActivityIds: [...view.requested.extraActivityIds],
  },
  note: view.note,
  requestedAt: view.requestedAt.toString(),
  decidedAt: iso(view.decidedAt),
  reason: view.reason,
});

const ownListBodyOf = (view: SellerRequestsView): OwnActivityRequestsBody => ({
  assigned: setOf(view.assigned),
  open: view.open === null ? null : ownBodyOf(view.open),
  latest: view.latest.map(ownBodyOf),
});

const itemBodyOf = (item: QueueItem): QueueItemBody => ({
  id: item.id,
  version: item.version,
  status: item.status,
  sellerId: item.sellerId,
  storeName: item.storeName,
  before: setOf(item.before),
  requested: {
    mainActivityId: item.requested.mainActivityId,
    extraActivityIds: [...item.requested.extraActivityIds],
  },
  current: setOf(item.current),
  added: [...item.added],
  removed: [...item.removed],
  mainChanged: item.mainChanged,
  note: item.note,
  requestedAt: item.requestedAt.toString(),
  decidedAt: iso(item.decidedAt),
  decidedBy: item.decidedBy === null ? null : { ...item.decidedBy },
  reason: item.reason,
  actions: [...item.actions],
});

const pageBodyOf = (page: QueuePage): QueuePageBody => ({
  items: page.items.map(itemBodyOf),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
  counts: { ...page.counts },
});

const decisionBodyOf = (answer: DecisionAnswer): DecisionBody => ({ ...answer });
const bulkBodyOf = (answer: BulkDecideAnswer): BulkDecideBody => ({
  action: answer.action,
  results: answer.results.map((row) => ({ ...row })),
  counts: { ...answer.counts },
});

/** `page` and `pageSize` become numbers (or -1, which the use case refuses). */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (value !== undefined) {
      out[key] = typeof value === 'string' && /^[0-9]{1,6}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}

function jsonOnly(request: Request): void {
  if (request.is('application/json') !== 'application/json') {
    throw fail(415, 'request.body-unsupported');
  }
}

function logOf(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

const COMMON_ERRORS = [
  ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  }),
  ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'sellers.unavailable' }),
];

function common(): MethodDecorator {
  return (target, key, descriptor) => {
    for (const decorator of COMMON_ERRORS) decorator(target, key, descriptor);
  };
}

/**
 * The store's own change requests of its business activities: read, ask, withdraw. Approved
 * sellers only (the gate answers `access.seller-not-approved` otherwise).
 */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/own-activity-requests')
export class OwnActivityRequestsController {
  readonly #logger = new Logger('OwnActivityRequestsController');

  constructor(
    private readonly read: OwnActivityRequestsRead,
    private readonly create: OwnActivityRequestCreate,
    private readonly withdraw: OwnActivityRequestWithdraw,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The store's business activities and its change requests",
    description:
      'Ids only: what the store carries, the open request (null when none) and the latest five. ' +
      'Needs sellers.business-identity.edit; approved sellers only.',
  })
  @ApiOkResponse({ type: OwnActivityRequestsBody })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'access.denied or access.seller-not-approved',
  })
  @common()
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnActivityRequestsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    logOf(
      this.#logger,
      'sellers.own-activity-requests-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return ownListBodyOf(result.value);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Ask for another set of business activities',
    description:
      'The whole wanted set (one main activity, up to nine extras, all active) and an optional ' +
      'note of up to 500 characters. One open request at a time (activity-request.open-exists); ' +
      'at most 10 a day (activity-request.too-many); a set equal to what the store carries is ' +
      'validation.failed with code unchanged. Nothing changes until an admin approves.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: CreateActivityRequestRequest })
  @ApiCreatedResponse({ type: OwnActivityRequestBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({
    type: SellersErrorBody,
    description: 'request.csrf, access.denied or access.seller-not-approved',
  })
  @ApiConflictResponse({ type: SellersErrorBody, description: 'activity-request.open-exists' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: SellersErrorBody,
    description: 'request.throttled or activity-request.too-many',
  })
  @common()
  async ask(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OwnActivityRequestBody> {
    response.setHeader('Cache-Control', 'no-store');
    jsonOnly(request);
    const result = await this.create.execute(context, { body });
    logOf(
      this.#logger,
      'sellers.own-activity-request-create-route',
      context,
      result.ok ? 'created' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return ownBodyOf(result.value);
  }

  @Post(':requestId/withdraw')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Withdraw the open change request',
    description: 'At the version the page read (conflict.stale otherwise).',
  })
  @ApiParam({ name: 'requestId', description: 'The request id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: VersionRequest })
  @ApiOkResponse({ type: OwnActivityRequestBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'activity-request.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'activity-request.not-open or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ type: SellersErrorBody, description: 'request.throttled' })
  @common()
  async takeBack(
    @Call() context: CallContext,
    @Param('requestId') requestId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OwnActivityRequestBody> {
    response.setHeader('Cache-Control', 'no-store');
    jsonOnly(request);
    const result = await this.withdraw.execute(context, { requestId, body });
    logOf(
      this.#logger,
      'sellers.own-activity-request-withdraw-route',
      context,
      result.ok ? 'withdrawn' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return ownBodyOf(result.value);
  }
}

/**
 * The admin Requests queue of business activity changes: list, count, file, approve, turn down,
 * bulk. Reads need sellers.business-activity.view; decisions need sellers.business-activity.manage
 * (protected), and approving asks for a fresh two-step code.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/activity-requests')
export class ActivityRequestsAdminController {
  readonly #logger = new Logger('ActivityRequestsAdminController');

  constructor(
    private readonly listQueue: ActivityRequestsList,
    private readonly countQueue: ActivityRequestsCount,
    private readonly download: ActivityRequestsExport,
    private readonly approveOne: ActivityRequestApprove,
    private readonly turnDownOne: ActivityRequestTurnDown,
    private readonly bulk: ActivityRequestsBulkDecide,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The Requests queue of business activity changes',
    description:
      `Views ${ACTIVITY_REQUEST_VIEWS.join(', ')} (default open) with counts; \`q\` a store-name ` +
      'prefix; `activityId` (requested or before); `sellerId`; `from`/`to` on the request time; ' +
      'sort requested or decided with direction (the open view oldest first); page numbers with ' +
      'a total (`paging=pages`) or Previous/Next (`paging=prev-next`). Needs ' +
      'sellers.business-activity.view.',
  })
  @ApiOkResponse({ type: QueuePageBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @common()
  async queue(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<QueuePageBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listQueue.execute(context, numbersOf(query));
    logOf(
      this.#logger,
      'sellers.activity-requests-route',
      context,
      result.ok ? 'listed' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return pageBodyOf(result.value);
  }

  @Get('count')
  @ApiOperation({
    summary: 'How many change requests wait',
    description: 'For the Requests (n) button and the Needs action card.',
  })
  @ApiOkResponse({ type: QueueCountBody })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @common()
  async count(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<QueueCountBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.countQueue.execute(context, {});
    logOf(
      this.#logger,
      'sellers.activity-requests-count-route',
      context,
      result.ok ? 'counted' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return { open: result.value.open };
  }

  @Get('export')
  @ApiOperation({
    summary: 'The Requests queue as a CSV or XLSX file',
    description:
      'Needs sellers.business-activity.view. `format` csv (default) or xlsx. `columns`: ' +
      `${REQUEST_EXPORT_COLUMNS.join(', ')}. The rows are \`ids\` (at most 200) or the list's ` +
      'selector keys (at most 10,000; batch.too-large). Activity names in the default language. ' +
      'Audited as sellers.activity-change-requests.exported.',
  })
  @ApiOkResponse({ description: 'The file.' })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'activity-request.not-found' })
  @ApiPayloadTooLargeResponse({ type: SellersErrorBody, description: 'batch.too-large' })
  @common()
  async file(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.download.execute(context, query);
    logOf(
      this.#logger,
      'sellers.activity-requests-export-route',
      context,
      result.ok ? 'export' : result.error.code,
    );
    if (!result.ok) {
      const error = errorOf(result.error, response);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      logOf(this.#logger, 'sellers.activity-requests-export-route', context, 'stream-failed');
      response.destroy();
    }
  }

  @Post('bulk')
  @HttpCode(200)
  @RequiresStepUp('sellers.business-activity.change')
  @ApiOperation({
    summary: 'Approve or turn down up to 50 change requests',
    description:
      '`{ action: approve | turn-down, items: [{ id, version }], reason? }`. Each request is ' +
      'decided on its own; one failing does not stop the others. A turn-down needs the reason. ' +
      'Needs sellers.business-activity.manage (protected) and a fresh two-step code.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: BulkDecideRequest })
  @ApiOkResponse({ type: BulkDecideBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiPayloadTooLargeResponse({ type: SellersErrorBody, description: 'batch.too-large' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @common()
  async decideMany(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<BulkDecideBody> {
    response.setHeader('Cache-Control', 'no-store');
    jsonOnly(request);
    const result = await this.bulk.execute(context, { body });
    logOf(
      this.#logger,
      'sellers.activity-requests-bulk-route',
      context,
      result.ok ? 'decided' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return bulkBodyOf(result.value);
  }

  @Post(':requestId/approve')
  @HttpCode(200)
  @RequiresStepUp('sellers.business-activity.change')
  @ApiOperation({
    summary: 'Approve a change request',
    description:
      '`{ version, reason? }`. The store then carries the requested set (a change-log row with ' +
      'the reason, or "Approved the seller request"). Every requested activity must still be ' +
      'active (validation.failed, not-active). Needs sellers.business-activity.manage ' +
      '(protected) and a fresh two-step code.',
  })
  @ApiParam({ name: 'requestId', description: 'The request id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: DecideRequest })
  @ApiOkResponse({ type: DecisionBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'activity-request.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'activity-request.not-open or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @common()
  async approve(
    @Call() context: CallContext,
    @Param('requestId') requestId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DecisionBody> {
    response.setHeader('Cache-Control', 'no-store');
    jsonOnly(request);
    const result = await this.approveOne.execute(context, { requestId, body });
    logOf(
      this.#logger,
      'sellers.activity-request-approve-route',
      context,
      result.ok ? 'approved' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return decisionBodyOf(result.value);
  }

  @Post(':requestId/turn-down')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn a change request down',
    description:
      '`{ version, reason }`: a reason of 1 to 300 characters, which the seller reads. Needs ' +
      'sellers.business-activity.manage (protected).',
  })
  @ApiParam({ name: 'requestId', description: 'The request id (UUID).' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: DecideRequest })
  @ApiOkResponse({ type: DecisionBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'activity-request.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'activity-request.not-open or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  @common()
  async turnDown(
    @Call() context: CallContext,
    @Param('requestId') requestId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<DecisionBody> {
    response.setHeader('Cache-Control', 'no-store');
    jsonOnly(request);
    const result = await this.turnDownOne.execute(context, { requestId, body });
    logOf(
      this.#logger,
      'sellers.activity-request-turn-down-route',
      context,
      result.ok ? 'turned-down' : result.error.code,
    );
    if (!result.ok) throw errorOf(result.error, response);
    return decisionBodyOf(result.value);
  }
}
