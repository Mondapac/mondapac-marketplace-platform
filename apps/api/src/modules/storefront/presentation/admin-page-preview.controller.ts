import { Body, Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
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
import { StartStorefrontPagePreview } from '../application/use-cases/start-page-preview.use-case';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };

export class PagePreviewRequest {
  @ApiProperty({
    enum: ['draft', 'published'],
    required: false,
    description: 'Which version of the page to show. Send this or versionId, not both.',
  })
  version?: string;

  @ApiProperty({
    required: false,
    description:
      'One published or earlier version of the page, by its id (not a draft or a discarded one).',
  })
  versionId?: string;
}

export class PagePreviewBody {
  @ApiProperty({
    description:
      'The buyer-site address of the preview, carrying the one-time token: open it once, in the ' +
      "editor's Preview window or a new tab. Never stored or logged.",
  })
  url!: string;

  @ApiProperty({
    description: 'When the link stops working (ISO 8601), 15 minutes after it is made.',
  })
  expiresAt!: string;

  @ApiProperty({ enum: ['draft', 'published', 'earlier'] })
  version!: string;

  @ApiProperty()
  versionNo!: number;
}

/**
 * The editor's Preview (page editor design v5 section 6, PR 1.1): an admin takes a one-time link
 * to the buyer site that shows one version of a page. A thin adapter; the answer is `no-store`
 * and the link is never logged.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/pages')
export class AdminPagePreviewController {
  readonly #logger = new Logger('AdminPagePreviewController');

  constructor(private readonly start: StartStorefrontPagePreview) {}

  @Post(':page/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'A one-time preview link of a page version (admin)',
    description:
      'Needs storefront.page.read. Valid 15 minutes, for this page, this version and this Market, ' +
      "and spent by the buyer site's first read; the admin's session and permission are checked " +
      'again then. Shows the home page, a landing page or an information page. Audited (no token).',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({
    name: 'page',
    description: 'A page id, or the key of a system page (home, about, ...).',
  })
  @ApiBody({ type: PagePreviewRequest })
  @ApiOkResponse({ type: PagePreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.preview-not-available (no such version, or a page the site draws only inside ' +
      'its own list)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'storefront.preview-unavailable (the Market lists no buyer-site origin)',
  })
  async create(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['version', 'versionId']);
    if (invalid !== null) throw invalid;
    const result = await this.start.execute(context, { page, body });
    this.#logger.log({
      msg: 'storefront.start-page-preview-route',
      outcome: result.ok ? 'started' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const value = result.value;
    return {
      url: value.url,
      expiresAt: value.expiresAt.toString(),
      version: value.version,
      versionNo: value.versionNo,
    };
  }
}
