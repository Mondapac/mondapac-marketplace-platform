import { Body, Controller, Header, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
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
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { RedeemStorefrontPopupPreview } from '../application/use-cases/redeem-popup-preview.use-case';
import { StartStorefrontPopupFormPreview } from '../application/use-cases/start-popup-form-preview.use-case';
import { StartStorefrontPopupVersionPreview } from '../application/use-cases/start-popup-version-preview.use-case';
import { closedBody, fail, refusal } from './http-answers';
import { PopupRequest, PublishedPopupBody } from './popup.dto';

const ERROR = { type: Object };
const OFFERS = ['none', 'live', 'hidden', 'missing', 'unavailable'];

export class PopupPreviewRequest {
  @ApiProperty({
    type: PopupRequest,
    required: false,
    description: 'The form as it stands, as in a create. Send this or popupId with versionId.',
  })
  draft?: PopupRequest;
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'With draft: the saved popup the form is of, for its translations.',
  })
  popupId?: string;
  @ApiProperty({ required: false, format: 'uuid', description: 'A saved version of the popup.' })
  versionId?: string;
  @ApiProperty({
    type: Object,
    required: false,
    description:
      'The buyer page behind the popup: { kind: home | category | product, id? }; home when ' +
      'absent, any category or product without an id.',
  })
  page?: object;
  @ApiProperty({
    required: false,
    description: 'The Published language to show it in, e.g. fa; the default one when absent.',
  })
  language?: string;
}

export class PopupPreviewBody {
  @ApiProperty({
    description:
      'The buyer-site address of the preview, carrying the one-time token: open it once, in the ' +
      "editor's Preview window or a new tab. Never stored or logged.",
  })
  url!: string;
  @ApiProperty({
    description: 'When the link stops working (ISO 8601), 10 minutes after it is made.',
  })
  expiresAt!: string;
  @ApiProperty({
    enum: OFFERS,
    description:
      'The offer the popup names, as buyers have it now. hidden: it is not live, so buyers do ' +
      'not see the popup; unavailable: it could not be read.',
  })
  offer!: string;
  @ApiProperty({
    type: [String],
    description: 'The Published languages but the default one, that a preview may be asked in.',
  })
  languages!: string[];
  @ApiProperty({
    enum: ['all', 'some', 'none'],
    nullable: true,
    description:
      'How much of the popup has a Reviewed translation in the language asked for; the rest shows ' +
      'in English. null: the default language, or one that is not Published (the preview is English).',
  })
  translation!: string | null;
}

export class PopupPreviewReadBody {
  @ApiProperty({ type: PublishedPopupBody }) popup!: PublishedPopupBody;
  @ApiProperty({ enum: OFFERS }) offer!: string;
}

/**
 * The popup editor's Preview (popup upgrade design v3 section 5.3, PR 2.3): an admin takes a
 * one-time link to the buyer site that shows one popup, saved or not. A thin adapter over two use
 * cases, because the two sources need different permissions; the answer is `no-store` and the link
 * is never logged.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/popups')
export class AdminPopupPreviewController {
  readonly #logger = new Logger('AdminPopupPreviewController');

  constructor(
    private readonly version: StartStorefrontPopupVersionPreview,
    private readonly form: StartStorefrontPopupFormPreview,
  ) {}

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'A one-time preview link of a popup (admin)',
    description:
      'With popupId and versionId, a saved version: needs storefront.popup.read. With draft, the ' +
      'form as it stands, checked as a save and never saved as a version: needs ' +
      "storefront.popup.edit. Valid 10 minutes and spent by the buyer site's first read; the " +
      "admin's session and permission are checked again then. Audited (no text, no token).",
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: PopupPreviewRequest })
  @ApiOkResponse({ type: PopupPreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.popup-not-found' })
  @ApiConflictResponse({ ...ERROR, description: 'storefront.preview-not-available' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'storefront.preview-unavailable (the Market lists no buyer-site origin)',
  })
  async create(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: PopupPreviewRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    // One source: the unsaved form, or a saved version.
    const fromForm = typeof body === 'object' && body !== null && 'draft' in body;
    const invalid = closedBody(
      request,
      body,
      fromForm
        ? ['draft', 'popupId', 'page', 'language']
        : ['popupId', 'versionId', 'page', 'language'],
    );
    if (invalid !== null) throw invalid;
    const result = fromForm
      ? await this.form.execute(context, body)
      : await this.version.execute(context, body);
    this.#logger.log({
      msg: 'storefront.start-popup-preview-route',
      source: fromForm ? 'form' : 'version',
      outcome: result.ok ? 'started' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const { url, expiresAt, offer, languages, translation } = result.value;
    return {
      url,
      expiresAt: expiresAt.toString(),
      offer,
      languages: [...languages],
      translation,
    };
  }
}

/**
 * The buyer site's read of a popup preview: the site's preview route sends the one-time token the
 * admin's Preview window opened it with, and shows what this answers. No session (the Market's
 * anonymous actor): the token is the only credential and is spent by this read. The token is in the
 * body, never in a URL the API logs; `no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('customer')
@Controller('storefront')
export class PublicPopupPreviewController {
  readonly #logger = new Logger('PublicPopupPreviewController');

  constructor(private readonly redeem: RedeemStorefrontPopupPreview) {}

  @Post('popup-preview')
  // Anonymous and it writes (the token is spent): the per-client limit of the page preview's read.
  @RateLimit('public-showcases')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Spend a popup preview link and read its popup (buyer site server)',
    description:
      'Body: `{ token, language?, popupId? }`, the one-time token of an admin popup preview and what ' +
      'its link carries. Answers the popup in the ' +
      'public shape, whatever its window, targeting and state, and how its offer stands. A ' +
      'malformed, unknown, spent or expired token, or one whose admin no longer holds the session ' +
      'and the permission, is 404 storefront.preview-invalid, all alike.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        token: { type: 'string' },
        language: { type: 'string' },
        popupId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiOkResponse({ type: PopupPreviewReadBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.preview-invalid' })
  async read(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const invalid = closedBody(request, body, ['token', 'language', 'popupId']);
    // The keys of a refused body are not repeated: a token sent under a wrong name stays out.
    if (invalid !== null) {
      throw invalid.getStatus() === 415
        ? invalid
        : fail(400, 'validation.failed', { fields: [{ path: '', code: 'body' }] });
    }
    const result = await this.redeem.execute(context, body as Record<string, unknown>);
    this.#logger.log({
      msg: 'storefront.popup-preview-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { popup: { ...result.value.popup }, offer: result.value.offer };
  }
}
