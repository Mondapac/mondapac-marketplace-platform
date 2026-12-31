import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { EXPORT_FORMATS, writeChunks } from '../../../platform/list-export';
import { ExportStripeEvents } from '../application/use-cases/export-stripe-events.use-case';
import { ListStripeEvents } from '../application/use-cases/list-stripe-events.use-case';
import { RerunStripeEvent } from '../application/use-cases/rerun-stripe-event.use-case';
import { ReviewStripeEvent } from '../application/use-cases/review-stripe-event.use-case';
import { ViewStripeEvent } from '../application/use-cases/view-stripe-event.use-case';
import {
  STRIPE_EVENT_EXPORT_COLUMNS,
  STRIPE_EVENT_KINDS,
  STRIPE_EVENT_SORT_KEYS,
  STRIPE_EVENT_VIEWS,
} from '../domain/stripe-event-list';
import {
  ReviewStripeEventBody,
  StripeEventDetailBody,
  stripeEventDetailBody,
  StripeEventListBody,
  stripeEventListBody,
  StripeEventQueuedBody,
  stripeEventQueuedBody,
  StripeEventReviewedBody,
  stripeEventReviewedBody,
} from './stripe-event.dto';

const ERROR = { type: Object };
const ISO = 'An ISO instant (UTC or with an offset).';

/** The HTTP status of each refusal of the Stripe event routes. */
export const STRIPE_EVENT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'payments.stripe-event.not-found': 404,
  'payments.stripe-event.not-failed': 409,
  'payments.stripe-event.not-ours': 409,
  'payments.stripe-event.not-reviewable': 409,
  'payments.stripe-event.already-reviewed': 409,
  'payments.stripe-unavailable': 503,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'batch.too-large': 413,
  ...ACCESS_DENIED_STATUS,
});

/** The paging numbers of a list query as numbers (the query string carries text). */
function numbersOf(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize', 'limit']) {
    const value = out[key];
    if (typeof value === 'string' && /^[0-9]{1,6}$/.test(value)) out[key] = Number(value);
  }
  return out;
}

/** The selector keys of the list, shared by the list and the export (OpenAPI only). */
const SelectorQueries = () =>
  applyDecorators(
    ApiQuery({ name: 'view', required: false, enum: STRIPE_EVENT_VIEWS }),
    ApiQuery({ name: 'kind', required: false, enum: STRIPE_EVENT_KINDS }),
    ApiQuery({
      name: 'q',
      required: false,
      description: 'An event id, or the Stripe id of what it is about; exact.',
    }),
    ApiQuery({ name: 'from', required: false, description: `Received at or after. ${ISO}` }),
    ApiQuery({ name: 'to', required: false, description: `Received before. ${ISO}` }),
    ApiQuery({ name: 'sort', required: false, enum: STRIPE_EVENT_SORT_KEYS }),
    ApiQuery({ name: 'direction', required: false, enum: ['asc', 'desc'] }),
  );

const Refusals = () =>
  applyDecorators(
    ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' }),
    ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' }),
    ApiForbiddenResponse({ ...ERROR, description: 'access.denied' }),
  );

interface Refusal {
  readonly code: string;
  readonly fields?: readonly unknown[];
  readonly max?: number;
  readonly total?: number;
  readonly actionKey?: string;
  readonly subject?: string;
}

/**
 * The admin page Stripe events (accounting 1.5; docs/design/domain/payments.md 4.14): the stored
 * events that were not applied, running a failed one again, and marking a refused card payment as
 * reviewed. Every answer is
 * `Cache-Control: no-store`.
 */
@ApiTags('payments')
@RoutePopulation('admin')
@ReadsSession()
@Controller('payments/admin/stripe-events')
export class AdminStripeEventsController {
  readonly #logger = new Logger('AdminStripeEventsController');

  constructor(
    private readonly list: ListStripeEvents,
    private readonly exporter: ExportStripeEvents,
    private readonly view: ViewStripeEvent,
    private readonly rerun: RerunStripeEvent,
    private readonly reviewer: ReviewStripeEvent,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The Stripe events that need a person (admin)',
    description:
      'Needs payments.stripe-event.view. A super list: a view (attention by default: failed in ' +
      'the last seven days, waiting for over an hour, or a refused card payment that no admin ' +
      'has reviewed), filters and sort, with the count of ' +
      'every view whatever the filter. Page numbers (`page`, `pageSize`, 25 by default) answer ' +
      'the total; `cursor` or `limit` asks for Previous/Next, newest received first only.',
  })
  @SelectorQueries()
  @ApiQuery({ name: 'page', required: false, description: 'From 1.' })
  @ApiQuery({ name: 'pageSize', required: false, description: '1 to 100; default 25.' })
  @ApiQuery({ name: 'cursor', required: false, description: 'The `nextCursor` of the last page.' })
  @ApiQuery({ name: 'limit', required: false, description: '1 to 100; default 25.' })
  @ApiOkResponse({ type: StripeEventListBody })
  @Refusals()
  async events(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, numbersOf(query));
    this.log('payments.list-stripe-events-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw this.refusal(result.error, context);
    return stripeEventListBody(result.value);
  }

  // Before `:eventId`, so `export` is never read as an id.
  @Get('export')
  @ApiOperation({
    summary: 'Export the Stripe events of the list as a file (admin)',
    description:
      'Needs payments.stripe-event.view. `format` is csv (default) or xlsx. `columns` is the ' +
      `comma-separated optional columns (${STRIPE_EVENT_EXPORT_COLUMNS.join(', ')}). The events ` +
      'are `ids` (comma-separated, at most 200) or the selector keys of the list, at most 10,000 ' +
      '(more: batch.too-large with the total).',
  })
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @SelectorQueries()
  @ApiOkResponse({ description: 'stripe-events-<date>.csv or .xlsx, as an attachment' })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.stripe-event.not-found' })
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'batch.too-large (details.max, total)' })
  async export(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const msg = 'payments.export-stripe-events-route';
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.exporter.execute(context, { ...query });
    this.log(msg, context, result.ok ? 'export' : result.error.code);
    if (!result.ok) {
      const error = this.refusal(result.error, context);
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is sent: a file that fails half way ends the connection.
      this.log(msg, context, 'stream-failed');
      response.destroy();
    }
  }

  @Get(':eventId')
  @ApiOperation({
    summary: 'One Stripe event (admin)',
    description:
      'Needs payments.stripe-event.view. An event of the Market in any state, with who ran it ' +
      'again and when, and who reviewed it with their note.',
  })
  @ApiParam({ name: 'eventId', description: 'evt_...' })
  @ApiOkResponse({ type: StripeEventDetailBody })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.stripe-event.not-found' })
  async one(
    @Call() context: CallContext,
    @Param('eventId') eventId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { eventId });
    this.log('payments.view-stripe-event-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw this.refusal(result.error, context);
    return stripeEventDetailBody(result.value);
  }

  @Post(':eventId/rerun')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run a failed Stripe event again (admin)',
    description:
      'Needs payments.stripe-event.rerun (protected) and a fresh two-step proof given for this ' +
      'event and its last failure (403 second-factor.required without one, details.subject names ' +
      'it). The event goes back in the queue; the worker reads Stripe again and does only what is ' +
      'still to be done. For a card payment Stripe is asked before that too. No body. Audited.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'eventId', description: 'evt_...' })
  @ApiOkResponse({ type: StripeEventQueuedBody })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.stripe-event.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'payments.stripe-event.not-failed (it waits, or was settled) or .not-ours (Stripe says it ' +
      'is not a payment of this Market)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'payments.stripe-unavailable: Stripe cannot be asked now, nothing was changed',
  })
  async runAgain(
    @Call() context: CallContext,
    @Param('eventId') eventId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = badBody(request, body, []);
    if (invalid !== null) throw invalid;
    const result = await this.rerun.execute(context, { eventId });
    this.log(
      'payments.rerun-stripe-event-route',
      context,
      result.ok ? 'queued' : result.error.code,
    );
    if (!result.ok) throw this.refusal(result.error, context);
    return stripeEventQueuedBody(result.value);
  }

  @Post(':eventId/review')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a refused card payment event as reviewed (admin)',
    description:
      'Needs payments.stripe-event.review. Stores who looked at it, when, and their note, once; ' +
      'the event leaves Needs attention. No money moves and no order changes. Audited.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'eventId', description: 'evt_...' })
  @ApiBody({ type: ReviewStripeEventBody })
  @ApiOkResponse({ type: StripeEventReviewedBody })
  @Refusals()
  @ApiNotFoundResponse({ ...ERROR, description: 'payments.stripe-event.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'payments.stripe-event.not-reviewable (it is not a refused card payment) or ' +
      '.already-reviewed (another admin was first)',
  })
  async review(
    @Call() context: CallContext,
    @Param('eventId') eventId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = badBody(request, body, ['note']);
    if (invalid !== null) throw invalid;
    const { note } = body as { note?: unknown };
    const result = await this.reviewer.execute(context, { eventId, note });
    this.log(
      'payments.review-stripe-event-route',
      context,
      result.ok ? 'reviewed' : result.error.code,
    );
    if (!result.ok) throw this.refusal(result.error, context);
    return stripeEventReviewedBody(result.value);
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  private refusal(error: Refusal, context: CallContext): HttpException {
    const statusCode = STRIPE_EVENT_STATUS[error.code];
    if (statusCode === undefined) {
      this.#logger.error({
        msg: 'payments.unmapped-refusal',
        code: error.code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return new HttpException({ statusCode: 500, code: 'internal' }, 500);
    }
    const { code, fields, max, total, actionKey, subject } = error;
    const details =
      fields !== undefined
        ? { fields }
        : max !== undefined
          ? { max, ...(total === undefined ? {} : { total }) }
          : actionKey !== undefined
            ? { actionKey, subject }
            : null;
    return new HttpException(
      { statusCode, code, ...(details === null ? {} : { details }) },
      statusCode,
    );
  }
}

/** JSON only, and an object with no other field than `known`. */
function badBody(request: Request, body: unknown, known: readonly string[]): HttpException | null {
  if (request.is('application/json') !== 'application/json') {
    return new HttpException({ statusCode: 415, code: 'request.body-unsupported' }, 415);
  }
  const isKnown =
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).every((key) => known.includes(key));
  if (isKnown) return null;
  const details = { fields: [{ path: '', code: 'unknown-field' }] };
  return new HttpException({ statusCode: 400, code: 'validation.failed', details }, 400);
}
