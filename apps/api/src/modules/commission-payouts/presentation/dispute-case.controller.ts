import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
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
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddDisputeNote } from '../application/use-cases/add-dispute-note.use-case';
import { ListDisputeOwnerCandidates } from '../application/use-cases/list-dispute-owner-candidates.use-case';
import { OpenDisputeEvidence } from '../application/use-cases/open-dispute-evidence.use-case';
import { RecordSellerAnswer } from '../application/use-cases/record-seller-answer.use-case';
import { RemindDisputeSeller } from '../application/use-cases/remind-dispute-seller.use-case';
import { SetDisputeOwner } from '../application/use-cases/set-dispute-owner.use-case';
import { ViewDisputeCaseWork } from '../application/use-cases/view-dispute-case-work.use-case';
import { ViewDisputeTotals } from '../application/use-cases/view-dispute-totals.use-case';
import { DISPUTE_TOTAL_PERIODS } from '../domain/dispute-case-work';
import {
  disputeCaseWorkBody,
  DisputeCaseWorkBody,
  disputeEvidencePackBody,
  DisputeEvidencePackBody,
  DisputeNoteIdBody,
  DisputeOwnerCandidatesBody,
  DisputeOwnerRequest,
  DisputeOwnerVersionBody,
  DisputeReminderBody,
  DisputeTextRequest,
  disputeTotalsBody,
  DisputeTotalsBody,
} from './dispute-case.dto';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const DISPUTE = { name: 'disputeId', format: 'uuid' } as const;
const SELLER_ORDER = { name: 'sellerOrderId', format: 'uuid' } as const;
const NOT_FOUND = { ...ERROR, description: 'commission-payouts.dispute-not-found' };
const PART_NOT_FOUND = {
  ...ERROR,
  description: 'commission-payouts.dispute-not-found or commission-payouts.seller-order-not-found',
};
const FOLLOW_UP =
  'Needs commission-payouts.dispute.view and commission-payouts.dispute.follow-up; refused in a ' +
  'Login-as-Seller session. ';

/**
 * The work on a dispute case (accounting PR 3.1), for admins: the totals above the list, the owner,
 * the notes, what sellers answered, the reminders and the evidence pack. Nothing here is sent to the
 * bank: the evidence is submitted in the Stripe Dashboard. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('commission-payouts')
@RoutePopulation('admin')
@ReadsSession()
@Controller('commission-payouts/admin')
export class AdminDisputeCasesController {
  readonly #logger = new Logger('AdminDisputeCasesController');

  constructor(
    private readonly totals: ViewDisputeTotals,
    private readonly candidates: ListDisputeOwnerCandidates,
    private readonly work: ViewDisputeCaseWork,
    private readonly setOwner: SetDisputeOwner,
    private readonly addNote: AddDisputeNote,
    private readonly recordAnswer: RecordSellerAnswer,
    private readonly remind: RemindDisputeSeller,
    private readonly openEvidence: OpenDisputeEvidence,
  ) {}

  /** The answer of a use case, logged with its outcome; a refusal becomes the HTTP error. */
  #answer<T>(
    name: string,
    context: CallContext,
    response: Response,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg: `commission-payouts.${name}-route`,
      outcome: result.ok ? 'done' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (result.ok) return result.value;
    if (typeof result.error.retryAfterSeconds === 'number') {
      response.setHeader('Retry-After', String(result.error.retryAfterSeconds));
    }
    throw refusal(result.error, context, this.#logger);
  }

  @Get('dispute-totals')
  @ApiOperation({
    summary: 'Won, lost and the money lost of the disputes closed in a period (admin)',
    description:
      'Needs commission-payouts.dispute.view. The cases that closed in the period, counted in days ' +
      "of the Market's zone (today included). Inquiries are neither won nor lost. amountLost: the " +
      'lost cases whose money the bank did not return, before any recovery from sellers.',
  })
  @ApiQuery({ name: 'period', required: false, enum: DISPUTE_TOTAL_PERIODS, description: '90d.' })
  @ApiOkResponse({ type: DisputeTotalsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async disputeTotals(
    @Call() context: CallContext,
    @Query('period') period: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DisputeTotalsBody> {
    const result = await this.totals.execute(context, period === undefined ? {} : { period });
    return disputeTotalsBody(this.#answer('view-dispute-totals', context, response, result));
  }

  @Get('dispute-owners')
  @ApiOperation({
    summary: 'The admins who may look after a dispute (admin)',
    description:
      FOLLOW_UP +
      'Active admins of the Market with a second factor who hold commission-payouts.dispute.view: ' +
      'id and display name, never an address.',
  })
  @ApiOkResponse({ type: DisputeOwnerCandidatesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'commission-payouts.unavailable' })
  async owners(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DisputeOwnerCandidatesBody> {
    const result = await this.candidates.execute(context, {});
    const admins = this.#answer('list-dispute-owner-candidates', context, response, result);
    return {
      admins: admins.map(({ accountId, name, isYou }) => ({ accountId, name, isYou })),
    };
  }

  @Get('disputes/:disputeId/work')
  @ApiOperation({
    summary: 'The owner, notes and evidence checklist of a dispute (admin)',
    description:
      'Needs commission-payouts.dispute.view. The notes, the delivery and the emails also need ' +
      'ordering.order.view: without it, or when a source fails, a part is not-loaded (never ' +
      'missing). no-record: no email is recorded, which does not prove that none was sent.',
  })
  @ApiParam(DISPUTE)
  @ApiOkResponse({ type: DisputeCaseWorkBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async one(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DisputeCaseWorkBody> {
    const result = await this.work.execute(context, { disputeId });
    return disputeCaseWorkBody(this.#answer('view-dispute-case-work', context, response, result));
  }

  @Put('disputes/:disputeId/owner')
  @ApiOperation({
    summary: 'Put an admin in charge of a dispute, or nobody (admin)',
    description:
      FOLLOW_UP +
      'owner: an id of dispute-owners, `me` or null. version: the one that was shown (else ' +
      'commission-payouts.version-conflict). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DISPUTE)
  @ApiBody({ type: DisputeOwnerRequest })
  @ApiOkResponse({ type: DisputeOwnerVersionBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'commission-payouts.version-conflict or commission-payouts.dispute.owner-not-allowed',
  })
  async owner(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<DisputeOwnerVersionBody> {
    const invalid = closedBody(request, requestBody, ['owner', 'version']);
    if (invalid !== null) throw invalid;
    const { owner, version } = requestBody as Record<string, unknown>;
    const result = await this.setOwner.execute(context, { disputeId, owner, version });
    return { version: this.#answer('set-dispute-owner', context, response, result).version };
  }

  @Post('disputes/:disputeId/notes')
  @ApiOperation({
    summary: 'Add an internal note to a dispute (admin)',
    description:
      FOLLOW_UP +
      'Also needs ordering.order.view. 1 to 2000 characters of plain text. A note is never changed ' +
      'or removed, never shown to a seller or buyer and never part of the evidence pack. Audited ' +
      'without its text.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DISPUTE)
  @ApiBody({ type: DisputeTextRequest })
  @ApiCreatedResponse({ type: DisputeNoteIdBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'commission-payouts.customer-erased' })
  async note(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<DisputeNoteIdBody> {
    const invalid = closedBody(request, requestBody, ['body']);
    if (invalid !== null) throw invalid;
    const { body } = requestBody as Record<string, unknown>;
    const result = await this.addNote.execute(context, { disputeId, body });
    return { noteId: this.#answer('add-dispute-note', context, response, result).noteId };
  }

  @Post('disputes/:disputeId/seller-orders/:sellerOrderId/answer')
  @ApiOperation({
    summary: "Record a seller's answer to a dispute (admin)",
    description:
      FOLLOW_UP +
      'Also needs ordering.order.view. What the seller said, 1 to 2000 characters, for the evidence ' +
      'pack. It is never changed or removed: a later answer takes its place in the pack. Only while ' +
      'the case is open. Audited without its text.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DISPUTE)
  @ApiParam(SELLER_ORDER)
  @ApiBody({ type: DisputeTextRequest })
  @ApiCreatedResponse({ type: DisputeNoteIdBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(PART_NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'commission-payouts.dispute.closed or commission-payouts.customer-erased',
  })
  async answer(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<DisputeNoteIdBody> {
    const invalid = closedBody(request, requestBody, ['body']);
    if (invalid !== null) throw invalid;
    const { body } = requestBody as Record<string, unknown>;
    const result = await this.recordAnswer.execute(context, { disputeId, sellerOrderId, body });
    return { noteId: this.#answer('record-seller-answer', context, response, result).noteId };
  }

  @Post('disputes/:disputeId/seller-orders/:sellerOrderId/reminder')
  @ApiOperation({
    summary: 'Remind a seller to help with a dispute (admin)',
    description:
      FOLLOW_UP +
      'One more notice in the seller panel, no email: the order reference only. Only while the bank ' +
      'waits for evidence and the seller has not answered, once in 24 hours per seller order. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DISPUTE)
  @ApiParam(SELLER_ORDER)
  @ApiCreatedResponse({ type: DisputeReminderBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(PART_NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'commission-payouts.dispute.reminder-not-needed or commission-payouts.dispute.reminded-recently',
  })
  async reminder(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Param('sellerOrderId') sellerOrderId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<DisputeReminderBody> {
    const invalid = closedBody(request, requestBody);
    if (invalid !== null) throw invalid;
    const result = await this.remind.execute(context, { disputeId, sellerOrderId });
    const { remindedAt } = this.#answer('remind-dispute-seller', context, response, result);
    return { remindedAt: remindedAt.toString() };
  }

  // A POST: opening the pack is counted and audited, so nothing may open it by looking ahead.
  @Post('disputes/:disputeId/evidence-pack')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Open the evidence pack of a dispute (admin)',
    description:
      'Needs commission-payouts.dispute.view, commission-payouts.dispute.evidence (protected) and ' +
      'ordering.order.view; refused in a Login-as-Seller session. PERSONAL DATA: the name, email and ' +
      "delivery address of the disputed order's buyer, only with identity.customer-account.view " +
      '(else buyer is null). That order only: its receipt, deliveries, emails and what its sellers ' +
      "answered. Counts as a reveal of personal data (the Market's hourly limit per admin; " +
      'request.throttled with Retry-After) and is audited before it is answered. Nothing is sent to ' +
      'the bank.',
  })
  @ApiHeader(CSRF)
  @ApiParam(DISPUTE)
  @ApiOkResponse({ type: DisputeEvidencePackBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'request.throttled (Retry-After)' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'commission-payouts.unavailable or access.unavailable',
  })
  async evidence(
    @Call() context: CallContext,
    @Param('disputeId') disputeId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ): Promise<DisputeEvidencePackBody> {
    const invalid = closedBody(request, requestBody);
    if (invalid !== null) throw invalid;
    const result = await this.openEvidence.execute(context, { disputeId });
    return disputeEvidencePackBody(
      this.#answer('open-dispute-evidence', context, response, result),
    );
  }
}
