import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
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
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CreateAdviserAnswer } from '../application/use-cases/create-adviser-answer.use-case';
import { DiscardAdviserAnswer } from '../application/use-cases/discard-adviser-answer.use-case';
import { DownloadAdviserLetter } from '../application/use-cases/download-adviser-letter.use-case';
import { ListAdviserAnswers } from '../application/use-cases/list-adviser-answers.use-case';
import { RecordAdviserAnswer } from '../application/use-cases/record-adviser-answer.use-case';
import { UploadAdviserLetter } from '../application/use-cases/upload-adviser-letter.use-case';
import { WithdrawAdviserAnswer } from '../application/use-cases/withdraw-adviser-answer.use-case';
import {
  AdviserAnswerChangedBody,
  AdviserAnswerDiscardRequest,
  AdviserAnswerDraftRequest,
  AdviserAnswerRecordRequest,
  AdviserAnswersBody,
  adviserAnswersBody,
  AdviserAnswerWithdrawRequest,
  AdviserLetterBody,
  AdviserLetterRequest,
} from './adviser-answers.dto';
import { bytesOf, closedBody, fail, jsonOf, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ANSWER = { name: 'answerId', format: 'uuid' };
const LETTER = { name: 'letterId', format: 'uuid' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE = {
  ...ERROR,
  description: 'access.denied, request.csrf or second-factor.required (details.actionKey)',
};
const NOT_FOUND = { ...ERROR, description: 'tax.adviser-answer-not-found' };
const STATE = { ...ERROR, description: 'conflict.stale or tax.adviser-answer-state' };
const UNAVAILABLE = { ...ERROR, description: 'tax.unavailable or access.unavailable' };
const DRAFT_FIELDS = [
  'topic',
  'verdict',
  'answer',
  'adviserName',
  'adviserNumber',
  'answeredOn',
  'letterId',
];

/**
 * The tax adviser's answers, for admins (ADR-0073 decision 4): one per topic, with its letter. A
 * confirmed answer opens its topic; every topic starts closed. Recording and withdrawing take a reason
 * and a two-step code given for the answer's `subject`. Thin adapters: each use case does its work
 * behind its gate.
 */
@ApiTags('tax')
@RoutePopulation('admin')
@ReadsSession()
@Controller('tax/admin')
export class AdminAdviserAnswersController {
  readonly #logger = new Logger('AdminAdviserAnswersController');

  constructor(
    private readonly list: ListAdviserAnswers,
    private readonly create: CreateAdviserAnswer,
    private readonly discard: DiscardAdviserAnswer,
    private readonly record: RecordAdviserAnswer,
    private readonly withdraw: WithdrawAdviserAnswer,
    private readonly upload: UploadAdviserLetter,
    private readonly download: DownloadAdviserLetter,
  ) {}

  @Get('adviser-answers')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The tax adviser's answers (admin)",
    description: 'Needs tax.adviser-answer.view (protected). Every topic with its answers.',
  })
  @ApiOkResponse({ type: AdviserAnswersBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext): Promise<AdviserAnswersBody> {
    return adviserAnswersBody(
      await this.#answer('list-adviser-answers', context, null, () =>
        this.list.execute(context, {}),
      ),
    );
  }

  @Post('adviser-answers')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Prepare an answer of the tax adviser (admin)',
    description:
      'Needs tax.adviser-answer.manage (protected). At most one prepared answer per topic; it opens ' +
      'nothing until it is recorded. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AdviserAnswerDraftRequest })
  @ApiCreatedResponse({ type: AdviserAnswerChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'tax.adviser-letter-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'tax.adviser-answer-prepared or conflict.stale' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  prepare(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<AdviserAnswerChangedBody> {
    return this.#answer(
      'create-adviser-answer',
      context,
      closedBody(request, body, DRAFT_FIELDS),
      () => this.create.execute(context, { body }),
    );
  }

  @Post('adviser-answers/:answerId/discard')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Discard a prepared answer (admin)',
    description: 'Needs tax.adviser-answer.manage (protected). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ANSWER)
  @ApiBody({ type: AdviserAnswerDiscardRequest })
  @ApiOkResponse({ type: AdviserAnswerChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(STATE)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('answerId') answerId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<AdviserAnswerChangedBody> {
    return this.#answer(
      'discard-adviser-answer',
      context,
      closedBody(request, body, ['version']),
      () => this.discard.execute(context, { answerId, version: body.version }),
    );
  }

  @Post('adviser-answers/:answerId/record')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Record a prepared answer (admin)',
    description:
      'Needs tax.adviser-answer.manage (protected), a reason and a fresh two-step code given for the ' +
      "answer's `subject` (action tax.adviser-answer.record). A confirmed answer opens the topic for " +
      'what is new from now on; it replaces the one before. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ANSWER)
  @ApiBody({ type: AdviserAnswerRecordRequest })
  @ApiOkResponse({ type: AdviserAnswerChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'tax.adviser-answer-not-found or tax.adviser-letter-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'conflict.stale (the answer or the one it replaces changed), tax.adviser-answer-state, ' +
      'tax.second-admin-required or tax.second-admin-waiting',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('answerId') answerId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<AdviserAnswerChangedBody> {
    return this.#answer(
      'record-adviser-answer',
      context,
      closedBody(request, body, ['version', 'reason', 'replacesId']),
      () =>
        this.record.execute(context, {
          answerId,
          version: body.version,
          reason: body.reason,
          replacesId: body.replacesId,
        }),
    );
  }

  @Post('adviser-answers/:answerId/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Withdraw a recorded answer (admin)',
    description:
      'Needs tax.adviser-answer.manage (protected), a reason and a fresh two-step code given for the ' +
      "answer's `subject` (action tax.adviser-answer.withdraw). The topic closes for what is new; " +
      'placed orders keep what they were given. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ANSWER)
  @ApiBody({ type: AdviserAnswerWithdrawRequest })
  @ApiOkResponse({ type: AdviserAnswerChangedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(CODE)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(STATE)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  revoke(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('answerId') answerId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<AdviserAnswerChangedBody> {
    return this.#answer(
      'withdraw-adviser-answer',
      context,
      closedBody(request, body, ['version', 'reason']),
      () =>
        this.withdraw.execute(context, { answerId, version: body.version, reason: body.reason }),
    );
  }

  @Post('adviser-letters')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Upload a letter of the tax adviser (admin)',
    description:
      'Needs tax.adviser-answer.manage (protected). A PDF or a picture of at most 5 MiB, in base64. ' +
      'Judged by its content, scanned for malware (without a clean answer it is refused) and stored ' +
      'encrypted; a picture is written anew as JPEG. A letter no answer uses is removed after a day. ' +
      'Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AdviserLetterRequest })
  @ApiOkResponse({ type: AdviserLetterBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiPayloadTooLargeResponse({ ...ERROR, description: 'file.too-large' })
  @ApiUnsupportedMediaTypeResponse({
    ...ERROR,
    description: 'file.unsupported-type, or not application/json',
  })
  @ApiUnprocessableEntityResponse({
    ...ERROR,
    description: 'file.infected, file.unreadable, file.password-protected or file.too-many-pixels',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'file.scan-unavailable, file.busy or tax.unavailable',
  })
  addLetter(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() raw: unknown,
  ): Promise<AdviserLetterBody> {
    const body = jsonOf(raw);
    const closed = closedBody(request, body, ['file']);
    const bytes = closed === null ? bytesOf((body as Record<string, unknown>).file) : null;
    const refused =
      closed ??
      (bytes === null
        ? fail(400, 'validation.failed', { fields: [{ path: 'file', code: 'format' }] })
        : null);
    return this.#answer('upload-adviser-letter', context, refused, () =>
      this.upload.execute(context, { bytes }),
    );
  }

  @Get('adviser-letters/:letterId')
  @ApiOperation({
    summary: 'Download a letter of the tax adviser (admin)',
    description:
      'Needs tax.adviser-answer.view (protected). Always an attachment, never shown inline. Every ' +
      'download is audited first.',
  })
  @ApiParam(LETTER)
  @ApiOkResponse({ description: 'A PDF or JPEG file, as an attachment' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'tax.adviser-letter-not-found (also past its retention period)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async letter(
    @Call() context: CallContext,
    @Param('letterId') letterId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.#answer('download-adviser-letter', context, null, () =>
      this.download.execute(context, { letterId }),
    );
    const extension = file.mediaType === 'application/pdf' ? 'pdf' : 'jpg';
    response
      .status(200)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('Content-Type', file.mediaType)
      .setHeader(
        'Content-Disposition',
        `attachment; filename="adviser-letter-${letterId.toLowerCase()}.${extension}"`,
      )
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
      .send(file.bytes);
  }

  /** Runs the use case unless the body was refused, logs the outcome by code and maps a refusal. */
  async #answer<T>(
    route: string,
    context: CallContext,
    refused: HttpException | null,
    run: () => Promise<Result<T, { readonly code: string }>>,
  ): Promise<T> {
    if (refused !== null) throw refused;
    const result = await run();
    this.#logger.log({
      msg: `tax.${route}-route`,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
