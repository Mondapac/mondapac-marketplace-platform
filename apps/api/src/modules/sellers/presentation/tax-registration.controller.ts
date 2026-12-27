import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  type HttpException,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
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
import { TaxEvidenceDownload } from '../application/use-cases/tax-evidence-download.use-case';
import { TaxEvidenceRemove } from '../application/use-cases/tax-evidence-remove.use-case';
import { TaxEvidenceUpload } from '../application/use-cases/tax-evidence-upload.use-case';
import { TaxRegistrationApply } from '../application/use-cases/tax-registration-apply.use-case';
import { TaxRegistrationCheck } from '../application/use-cases/tax-registration-check.use-case';
import { TaxRegistrationDraftPrepare } from '../application/use-cases/tax-registration-draft.use-case';
import { TaxReadinessRead } from '../application/use-cases/tax-readiness.use-case';
import { TaxRegistrationRead } from '../application/use-cases/tax-registration-read.use-case';
import { TaxReportTurnDown } from '../application/use-cases/tax-report-turn-down.use-case';
import { errorOf, fail, type MyFileError } from './my-file.answer';
import { parseEmptyBody } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';
import { RegisterRelookupBody } from './review-register-check.dto';
import { jsonOf } from './store-profile.body';
import {
  TaxEvidenceBody,
  TaxEvidenceUploadRequest,
  TaxRegistrationAppliedBody,
  TaxRegistrationApplyRequest,
  TaxReadinessBody,
  TaxRegistrationBody,
  taxRegistrationBody,
  TaxRegistrationDraftBody,
  TaxRegistrationDraftRequest,
  TaxReportTurnDownRequest,
} from './tax-registration.dto';

const ERROR = { type: SellersErrorBody } as const;
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const SELLER = { name: 'sellerId', description: 'The seller id (UUID).' };
const EVIDENCE = { name: 'evidenceId', description: 'The evidence file id (UUID).' };
const UNAUTHENTICATED = {
  ...ERROR,
  description: 'session.invalid or access.unauthenticated',
} as const;
const DENIED = {
  ...ERROR,
  description: 'access.denied (also an acting-as session) or request.csrf',
} as const;
const UNAVAILABLE = { ...ERROR, description: 'sellers.unavailable or access.unavailable' } as const;

const FILE_STATUS: Readonly<Record<string, number>> = {
  'file.unsupported-type': 415,
  'file.too-large': 413,
  'file.too-many-pixels': 422,
  'file.unreadable': 422,
  'file.password-protected': 422,
  'file.infected': 422,
  'file.busy': 503,
  'file.scan-unavailable': 503,
};
const TAX_STATUS: Readonly<Record<string, number>> = {
  'tax.evidence-not-found': 404,
  'tax.draft-not-found': 404,
  'tax.period-not-found': 409,
  'tax.period-order': 409,
  'tax.period-exists': 409,
  'tax.registration-unchanged': 409,
  'tax.effective-from-range': 409,
  'tax.second-admin-no-step': 409,
  'tax-report.not-open': 409,
};

type Failure = { readonly code: string };

/** The tax codes and file codes of this page; every other one is the module's own answer. */
function refusal(error: Failure, response: Response): HttpException {
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return fail(403, error.code, {
      actionKey: (error as Failure & { actionKey: string }).actionKey,
    });
  }
  if (error.code === 'file.busy') response.setHeader('Retry-After', '5');
  const status = FILE_STATUS[error.code] ?? TAX_STATUS[error.code];
  if (status !== undefined) return fail(status, error.code);
  return errorOf(error as MyFileError, response);
}

/** Base64 text to bytes; null when it is not exactly that. */
function bytesOf(file: unknown): Buffer | null {
  // No pattern over the whole text: a match over megabytes can run out of the engine's stack.
  if (typeof file !== 'string' || file.length === 0) return null;
  const bytes = Buffer.from(file, 'base64');
  return bytes.toString('base64') === file ? bytes : null;
}

/**
 * The GST card of the admin seller page (tax section PR 0.5; ADR-0073 decisions 2.6, 2.7, 3.1, 3.3
 * and 10). A thin adapter on the admin session: the gate of each use case decides, and a seller of
 * another Market is `file.not-found`, byte-identical to an unknown id. A change is a stored draft,
 * then a two-step code for that draft (`POST identity/admin/step-up/verify` with the draft's
 * `subject`), then the change. Every answer is `no-store`.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/:sellerId/tax-registration')
export class SellerTaxRegistrationController {
  readonly #logger = new Logger('SellerTaxRegistrationController');

  constructor(
    private readonly read: TaxRegistrationRead,
    private readonly check: TaxRegistrationCheck,
    private readonly upload: TaxEvidenceUpload,
    private readonly remove: TaxEvidenceRemove,
    private readonly download: TaxEvidenceDownload,
    private readonly draft: TaxRegistrationDraftPrepare,
    private readonly apply: TaxRegistrationApply,
    private readonly turnDown: TaxReportTurnDown,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Read a seller's tax registration (admin)",
    description:
      'The periods with the corrected ones, where the answer stands against the official register, ' +
      "the register's last answers, and what admins changed with the reason and the files. Never " +
      'the business number. Needs the protected sellers.tax-registration.view.',
  })
  @ApiParam(SELLER)
  @ApiOkResponse({ type: TaxRegistrationBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async view(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TaxRegistrationBody> {
    const view = await this.#answer('read', context, response, () =>
      this.read.execute(context, { sellerId }),
    );
    return taxRegistrationBody(view);
  }

  @Post('check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask the register again for an approved seller (admin)',
    description:
      'Asks the official register for the number the seller has now and keeps what it says about ' +
      'the tax registration: a match settles the answer, the first difference stores a deadline. ' +
      "At most 30 a day per admin, inside the Market's daily budget. Audited. The body is empty. " +
      'Needs the protected sellers.tax-registration.manage.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiOkResponse({ type: RegisterRelookupBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (a body with fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'review.no-register-lookup, file.incomplete (no number), seller-access.wrong-state (not ' +
      'approved), file.decision-in-progress, conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'lookup.limit or request.throttled' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async askAgain(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<RegisterRelookupBody> {
    json(request);
    const shape = parseEmptyBody(body);
    if (Array.isArray(shape)) throw fail(400, 'validation.failed', { fields: shape });
    return this.#answer('check', context, response, () =>
      this.check.execute(context, { sellerId }),
    );
  }

  @Post('evidence')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Upload an evidence file for a tax registration change (admin)',
    description:
      'A PDF or a picture of at most 5 MiB, in base64. Judged by its content, scanned for malware ' +
      '(without a clean answer it is refused) and stored encrypted; a picture is written anew as ' +
      'JPEG. A file no change uses is removed after a day. Audited. Needs the protected ' +
      'sellers.tax-registration.manage.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: TaxEvidenceUploadRequest })
  @ApiOkResponse({ type: TaxEvidenceBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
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
    description: 'file.scan-unavailable, file.busy (Retry-After), sellers.unavailable',
  })
  async addEvidence(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() raw: unknown,
  ): Promise<TaxEvidenceBody> {
    json(request);
    const { file } = closed(jsonOf(raw), ['file']);
    const bytes = bytesOf(file);
    if (bytes === null) {
      const code = file === undefined ? 'required' : 'format';
      throw fail(400, 'validation.failed', { fields: [{ path: 'file', code }] });
    }
    return this.#answer('evidence-upload', context, response, () =>
      this.upload.execute(context, { sellerId, bytes }),
    );
  }

  @Delete('evidence/:evidenceId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove an evidence file that no change uses (admin)',
    description:
      "Only this admin's own upload, and only before a change used it. Audited. Needs the " +
      'protected sellers.tax-registration.manage.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiParam(EVIDENCE)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found or tax.evidence-not-found' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async removeEvidence(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Param('evidenceId') evidenceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.#answer('evidence-remove', context, response, () =>
      this.remove.execute(context, { sellerId, evidenceId }),
    );
  }

  @Get('evidence/:evidenceId')
  @ApiOperation({
    summary: 'Download an evidence file (admin)',
    description:
      'Always an attachment, never shown inline. Every download is audited first. Needs the ' +
      'protected sellers.tax-registration.view.',
  })
  @ApiParam(SELLER)
  @ApiParam(EVIDENCE)
  @ApiOkResponse({ description: 'A PDF or JPEG file, as an attachment' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'file.not-found or tax.evidence-not-found (also past its retention period)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async evidence(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Param('evidenceId') evidenceId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.#answer('evidence-download', context, response, () =>
      this.download.execute(context, { sellerId, evidenceId }),
    );
    const extension = file.mediaType === 'application/pdf' ? 'pdf' : 'jpg';
    response
      .status(200)
      .setHeader('Content-Type', file.mediaType)
      .setHeader(
        'Content-Disposition',
        `attachment; filename="evidence-${evidenceId}.${extension}"`,
      )
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
      .send(file.bytes);
  }

  @Post('drafts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Prepare a change of a tax registration (admin)',
    description:
      'Checks the values, counts the paid orders of the changed time and stores them for 30 ' +
      'minutes; nothing about the seller changes. The answer names the subject the two-step code ' +
      'must be given for. Needs the protected sellers.tax-registration.manage.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: TaxRegistrationDraftRequest })
  @ApiOkResponse({ type: TaxRegistrationDraftBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found or tax.evidence-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'seller-access.wrong-state, tax.registration-unchanged, tax.period-exists, ' +
      'tax.period-not-found, tax.period-order, tax.effective-from-future, ' +
      'tax.effective-from-range, tax.second-admin-no-step, conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async prepare(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TaxRegistrationDraftBody> {
    json(request);
    const prepared = await this.#answer('draft', context, response, () =>
      this.draft.execute(context, { sellerId, body }),
    );
    return { ...prepared, expiresAt: prepared.expiresAt.toString() };
  }

  @Post('changes')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Apply a prepared change of a tax registration (admin)',
    description:
      'Needs the protected sellers.tax-registration.manage and a fresh two-step code given for ' +
      "this draft (action sellers.tax-registration.change, the draft's subject; without it 403 " +
      'second-factor.required). The old period stays, marked as replaced; placed orders do not ' +
      'change. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: TaxRegistrationApplyRequest })
  @ApiOkResponse({ type: TaxRegistrationAppliedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'request.csrf, access.denied (also an acting-as session), second-factor.required or ' +
      'second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found or tax.draft-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'conflict.stale, or as for the draft' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async applyDraft(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TaxRegistrationAppliedBody> {
    json(request);
    const { draftId } = closed(body, ['draftId']);
    return this.#answer('apply', context, response, () =>
      this.apply.execute(context, { sellerId, draftId }),
    );
  }

  @Post('report/turn-down')
  @HttpCode(204)
  @ApiOperation({
    summary: "Turn down a seller's own report (admin)",
    description:
      'Ends the open report with a reason from a closed list, which the seller reads in its panel. ' +
      'The registration does not change, so no two-step code. To accept a report, record its ' +
      'answer with evidence. Audited. Needs the protected sellers.tax-registration.manage.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SELLER)
  @ApiBody({ type: TaxReportTurnDownRequest })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'tax-report.not-open or conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async turnDownReport(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    json(request);
    await this.#answer('report-turn-down', context, response, () =>
      this.turnDown.execute(context, { sellerId, body }),
    );
  }

  async #answer<T>(
    route: string,
    context: CallContext,
    response: Response,
    run: () => Promise<Result<T, Failure>>,
  ): Promise<T> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await run();
    this.#logger.log({
      msg: `sellers.tax-registration-${route}-route`,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, response);
    return result.value;
  }
}

/**
 * The sellers of the readiness list on the Tax settings page (tax section PR 1.1): counts only. Two
 * segments under `sellers/admin`, so it never meets the route of one seller.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/tax')
export class SellerTaxReadinessController {
  constructor(private readonly read: TaxReadinessRead) {}

  @Get('readiness')
  @ApiOperation({
    summary: 'Count the approved sellers without a settled tax answer (admin)',
    description:
      'Counts only: never a seller, a number or an answer. Needs the protected ' +
      'sellers.tax-registration.view.',
  })
  @ApiOkResponse({ type: TaxReadinessBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async counts(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TaxReadinessBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    if (!result.ok) throw refusal(result.error, response);
    return result.value;
  }
}

function json(request: Request): void {
  if (request.is('application/json') !== 'application/json') {
    throw fail(415, 'request.body-unsupported');
  }
}

/** An object with none but the named fields. */
function closed(body: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'type' }] });
  }
  const unknown = Object.keys(body).filter((key) => !keys.includes(key));
  if (unknown.length > 0) {
    throw fail(400, 'validation.failed', {
      fields: unknown.map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' })),
    });
  }
  return body as Readonly<Record<string, unknown>>;
}
