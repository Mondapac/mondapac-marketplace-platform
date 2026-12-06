import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddLegalSignOff } from '../application/use-cases/add-legal-sign-off.use-case';
import { ReadLegalSignOffFile } from '../application/use-cases/read-legal-sign-off-file.use-case';
import { SignNativeReview } from '../application/use-cases/sign-native-review.use-case';
import { ViewTurnOffImpact } from '../application/use-cases/view-turn-off-impact.use-case';
import { ViewLanguageGate } from '../application/use-cases/view-language-gate.use-case';
import { closedBody, refusal } from './http-answers';
import {
  AddLegalSignOffRequest,
  LanguageGateBody,
  languageGateBody,
  LegalSignOffBody,
  legalSignOffBody,
  NativeReviewSignedBody,
  TurnOffImpactBody,
} from './gate.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const LANGUAGE = { name: 'language', description: 'A code of the supported-language registry' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/** Ids and codes only. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** The sign-off upload arrives as bytes (its body parser takes the larger limit); the JSON is read here. */
function jsonOf(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The publish gate of a buyer language (ADR-0057 decision 7; language module build phase 10):
 * the six checks, the lawyer's sign-off of each legal page with its approval file, and the native
 * reviewer's sign-off. Admin only; every write is refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/languages/:language')
export class AdminLanguageGateController {
  readonly #logger = new Logger('AdminLanguageGateController');

  constructor(
    private readonly viewGate: ViewLanguageGate,
    private readonly addSignOff: AddLegalSignOff,
    private readonly readFile: ReadLegalSignOffFile,
    private readonly signNative: SignNativeReview,
    private readonly turnOffImpact: ViewTurnOffImpact,
  ) {}

  @Get('turn-off-impact')
  @ApiOperation({
    summary: 'How many buyers a Turn off of the language affects (admin)',
    description:
      'Needs the protected languages.language.manage. The number of active buyer accounts that ' +
      'keep the language on their profile and will see the default language; null when it could ' +
      'not be counted. A count only.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: TurnOffImpactBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async impact(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.turnOffImpact.execute(context, { language });
    logRoute(
      this.#logger,
      'languages.view-turn-off-impact-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { language: result.value.language, buyers: result.value.buyers };
  }

  @Get('gate')
  @ApiOperation({
    summary: 'The publish gate of one buyer language (admin)',
    description:
      'Needs languages.language.view. The six checks in order (site-text, buyer-emails, ' +
      'fixed-lists, claim-words, legal-pages, native-review) with their progress; the fixed ' +
      'lists per list (null when an owner could not be counted: the check is then not done); ' +
      "each legal page's status and newest lawyer sign-off; the native reviewer's sign-off. " +
      'Publish asks the same gate again on the server.',
  })
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: LanguageGateBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  async gate(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewGate.execute(context, { language });
    logRoute(
      this.#logger,
      'languages.view-language-gate-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return languageGateBody(result.value);
  }

  @Post('legal-sign-offs')
  @HttpCode(200)
  @ApiOperation({
    summary: "Record a lawyer's sign-off of one legal page's translation (admin)",
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session. The page ' +
      'needs English (409 languages.legal-english-missing) and every text Reviewed in the ' +
      'language (409 languages.legal-translation-incomplete). The file is a PDF of at most 5 MiB ' +
      '(415 file.unsupported-type, 413 file.too-large), scanned when a scanner is configured ' +
      '(422 file.infected, 503 file.scan-unavailable). The sign-off holds the English it was ' +
      'signed against: a later change of that English voids it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiBody({ type: AddLegalSignOffRequest })
  @ApiOkResponse({ type: LegalSignOffBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'languages.legal-english-missing or languages.legal-translation-incomplete',
  })
  async addLegalSignOff(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() raw: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const body = jsonOf(raw);
    const invalid = closedBody(request, body, ['page', 'lawyerName', 'signedOn', 'file']);
    if (invalid !== null) throw invalid;
    const { page, lawyerName, signedOn, file } = body as Record<string, unknown>;
    const result = await this.addSignOff.execute(context, {
      language,
      page,
      lawyerName,
      signedOn,
      file,
    });
    logRoute(
      this.#logger,
      'languages.add-legal-sign-off-route',
      context,
      result.ok ? 'added' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return legalSignOffBody(result.value);
  }

  @Get('legal-sign-offs/:id/file')
  @ApiOperation({
    summary: "The lawyer's approval file of one sign-off (admin)",
    description:
      'Needs languages.language.view. A PDF, always as an attachment (never shown inline).',
  })
  @ApiParam(LANGUAGE)
  @ApiParam({ name: 'id', description: 'The sign-off id' })
  @ApiOkResponse({ description: 'A PDF file, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.sign-off-not-found' })
  async file(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Param('id') id: string,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.readFile.execute(context, { language, id });
    logRoute(
      this.#logger,
      'languages.read-legal-sign-off-file-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) {
      const error = refusal(result.error, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const filename = `legal-sign-off-${result.value.language}-${result.value.page}.pdf`;
    response
      .status(200)
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
      .send(result.value.bytes);
  }

  @Post('native-review')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign a language off as its native reviewer (admin)',
    description:
      'Needs languages.translation.approve; refused in an acting-as session. Once per language, ' +
      'before its first publish (409 languages.native-review-done). The signer may not publish ' +
      'the language (409 languages.native-reviewer-cannot-publish at publish). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(LANGUAGE)
  @ApiOkResponse({ type: NativeReviewSignedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'languages.native-review-done' })
  async nativeReview(
    @Call() context: CallContext,
    @Param('language') language: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body ?? {}, []);
    if (invalid !== null) throw invalid;
    const result = await this.signNative.execute(context, { language });
    logRoute(
      this.#logger,
      'languages.sign-native-review-route',
      context,
      result.ok ? 'signed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { signedAt: result.value.signedAt.toString() };
  }
}
