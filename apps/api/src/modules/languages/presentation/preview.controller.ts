import { Body, Controller, Get, Headers, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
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
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { EndLanguagePreview } from '../application/use-cases/end-language-preview.use-case';
import { ReadLanguagePreview } from '../application/use-cases/read-language-preview.use-case';
import { RedeemLanguagePreview } from '../application/use-cases/redeem-language-preview.use-case';
import { StartLanguagePreview } from '../application/use-cases/start-language-preview.use-case';
import { closedBody, refusal } from './http-answers';
import {
  EndedPreviewBody,
  PreviewCatalogueBody,
  previewCatalogueBody,
  RedeemedPreviewBody,
  redeemedPreviewBody,
  RedeemPreviewRequest,
  StartedPreviewBody,
  startedPreviewBody,
  StartPreviewRequest,
} from './preview.dto';

/** The header the buyer site sends the preview cookie's value in (never a query: not logged). */
export const PREVIEW_HEADER = 'x-language-preview';

const ERROR = { type: Object };
const INVALID = {
  ...ERROR,
  description:
    'languages.preview-invalid (unknown, spent, expired or ended; or the admin signed out or lost the permission)',
};

/** Codes only: never a token, a cookie or a text. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** Every preview answer: never cached, and no referrer leaves with it. */
function noStore(response: Response): void {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * "Preview on site" on Settings › Languages (ADR-0057 decision 10): an admin starts a one-hour staff
 * preview of a Draft or Published language. The answer carries the buyer-site address with the
 * one-time link token; it is `no-store`, never logged, and only its hash is kept.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/preview')
export class AdminLanguagePreviewController {
  readonly #logger = new Logger('AdminLanguagePreviewController');

  constructor(private readonly start: StartLanguagePreview) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start a staff preview of a language on the buyer site (admin)',
    description:
      'Needs languages.language.view; refused in an acting-as session. Only an added Draft or ' +
      'Published language of the Market (not the default; 404 languages.not-found). The address ' +
      'holds a one-time token, valid one hour and bound to this admin, session, Market and ' +
      'language; the site swaps it for an HttpOnly cookie. Ending this session or removing the ' +
      'permission ends the preview. Audited without the token.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: StartPreviewRequest })
  @ApiOkResponse({ type: StartedPreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.not-found' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'languages.preview-unavailable (the Market lists no buyer-site origin)',
  })
  async startPreview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    noStore(response);
    const invalid = closedBody(request, body, ['language']);
    if (invalid !== null) throw invalid;
    const { language } = body as { language?: unknown };
    const result = await this.start.execute(context, { language });
    logRoute(
      this.#logger,
      'languages.start-language-preview-route',
      context,
      result.ok ? 'started' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return startedPreviewBody(result.value);
  }
}

/**
 * The buyer site's side of a staff preview (ADR-0057 decision 10), called by the site's server only:
 * redeem the one-time link for a preview cookie, read the preview's language and saved texts with
 * the cookie (checked again against the admin's session and permission on every call), and end it.
 * No session is read; the link token and the cookie are the proofs. Every answer is `no-store` with
 * `Referrer-Policy: no-referrer`; in the `public-catalogue` rate-limit class.
 */
@ApiTags('languages')
@RoutePopulation('customer')
@RateLimit('public-catalogue')
@Controller('languages/preview')
export class PublicLanguagePreviewController {
  readonly #logger = new Logger('PublicLanguagePreviewController');

  constructor(
    private readonly redeem: RedeemLanguagePreview,
    private readonly read: ReadLanguagePreview,
    private readonly end: EndLanguagePreview,
  ) {}

  @Post('redeem')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Swap a preview link for a preview cookie (buyer site server)',
    description:
      'Single use: a second redeem, an expired, ended or unknown link is 404 languages.preview-invalid.',
  })
  @ApiBody({ type: RedeemPreviewRequest })
  @ApiOkResponse({ type: RedeemedPreviewBody })
  @ApiNotFoundResponse(INVALID)
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  async redeemPreview(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    noStore(response);
    const invalid = closedBody(request, body, ['token']);
    if (invalid !== null) throw invalid;
    const { token } = body as { token?: unknown };
    const result = await this.redeem.execute(context, { token });
    logRoute(
      this.#logger,
      'languages.redeem-language-preview-route',
      context,
      result.ok ? 'redeemed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return redeemedPreviewBody(result.value);
  }

  @Get()
  @ApiOperation({
    summary: 'The language and saved texts of a staff preview (buyer site server)',
    description:
      'Every saved text but Obsolete ones. Only while the preview is live, the admin session that ' +
      'started it is live, the admin still holds languages.language.view and the language is still ' +
      'a Draft or Published one of the Market.',
  })
  @ApiHeader({ name: PREVIEW_HEADER, required: true, description: 'The preview cookie value' })
  @ApiOkResponse({ type: PreviewCatalogueBody })
  @ApiNotFoundResponse(INVALID)
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  async readPreview(
    @Call() context: CallContext,
    @Headers(PREVIEW_HEADER) cookie: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.read.execute(context, { cookie });
    logRoute(
      this.#logger,
      'languages.read-language-preview-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return previewCatalogueBody(result.value);
  }

  @Post('end')
  @HttpCode(200)
  @ApiOperation({ summary: 'End a staff preview (Exit on the buyer site; buyer site server)' })
  @ApiHeader({ name: PREVIEW_HEADER, required: true, description: 'The preview cookie value' })
  @ApiOkResponse({ type: EndedPreviewBody })
  @ApiTooManyRequestsResponse({ ...ERROR, description: 'rate-limit.exceeded' })
  async endPreview(
    @Call() context: CallContext,
    @Headers(PREVIEW_HEADER) cookie: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    noStore(response);
    const result = await this.end.execute(context, { cookie });
    logRoute(
      this.#logger,
      'languages.end-language-preview-route',
      context,
      result.ok ? (result.value.ended ? 'ended' : 'none') : 'refused',
    );
    if (!result.ok) throw refusal({ code: 'internal' }, context, this.#logger);
    return { ended: result.value.ended };
  }
}
