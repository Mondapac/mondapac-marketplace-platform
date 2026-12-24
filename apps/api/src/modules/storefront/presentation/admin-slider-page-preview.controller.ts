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
import { ListStorefrontSliderPages } from '../application/use-cases/list-slider-pages.use-case';
import { StartStorefrontSliderPagePreview } from '../application/use-cases/start-slider-page-preview.use-case';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };

export class SliderPageBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['system', 'dynamic'] }) kind!: string;
  @ApiProperty({ type: String, nullable: true, description: "A system page's key (home, ...)." })
  key!: string | null;
  @ApiProperty() title!: string;
  @ApiProperty({
    enum: ['published', 'draft'],
    description: 'The page version a preview draws: published when that one shows the slider.',
  })
  version!: string;
  @ApiProperty({
    enum: ['module-off', 'page-kind'],
    nullable: true,
    description:
      'Why there is no preview: the slider is switched off on the page, or the site draws the ' +
      'page only inside its own list. Null: it can be previewed.',
  })
  blocked!: string | null;
}

export class SliderPagesBody {
  @ApiProperty({ type: [SliderPageBody], description: 'The best page to preview first.' })
  pages!: SliderPageBody[];
}

export class SliderPagePreviewRequest {
  @ApiProperty({ description: 'One of the pages that hold the slider.' }) pageId!: string;
}

export class SliderPagePreviewBody {
  @ApiProperty({
    description:
      'The buyer-site address of the preview, carrying the one-time token: open it once. Never ' +
      'stored or logged.',
  })
  url!: string;
  @ApiProperty({
    description: 'When the link stops working (ISO 8601), 15 minutes after it is made.',
  })
  expiresAt!: string;
  @ApiProperty({ enum: ['published', 'draft'] }) pageVersion!: string;
  @ApiProperty({ description: 'The slider version the page is drawn with.' }) version!: number;
}

/**
 * Preview page of the slider editor (slider design v5, section 6): the pages that hold a slider
 * and a one-time link to one of them with the slider's saved draft. A thin adapter; both answers
 * are `no-store` and the link is never logged.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/sliders')
export class AdminSliderPagePreviewController {
  readonly #logger = new Logger('AdminSliderPagePreviewController');

  constructor(
    private readonly pages: ListStorefrontSliderPages,
    private readonly start: StartStorefrontSliderPagePreview,
  ) {}

  @Get(':id/pages')
  @ApiOperation({
    summary: 'The pages that hold a slider (admin)',
    description: 'Needs storefront.slide.read and storefront.page.read. At most 200.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderPagesBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.slider-not-found' })
  async list(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pages.execute(context, { id });
    this.log('storefront.list-slider-pages-route', context, result.ok ? 'ok' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { pages: result.value };
  }

  @Post(':id/page-preview')
  @HttpCode(200)
  @ApiOperation({
    summary: "A one-time preview link of a page with the slider's saved draft (admin)",
    description:
      'Needs storefront.slide.read and storefront.page.read. Valid 15 minutes, for this page, ' +
      "this slider version and this Market, and spent by the buyer site's first read; the " +
      "admin's session and both permissions are checked again then. Audited (no token).",
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'id' })
  @ApiBody({ type: SliderPagePreviewRequest })
  @ApiOkResponse({ type: SliderPagePreviewBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.slider-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.preview-not-available (the page does not show the slider, or the site draws it ' +
      'only inside its own list)',
  })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'storefront.preview-unavailable (the Market lists no buyer-site origin)',
  })
  async create(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['pageId']);
    if (invalid !== null) throw invalid;
    const result = await this.start.execute(context, { id, body });
    this.log(
      'storefront.start-slider-page-preview-route',
      context,
      result.ok ? 'started' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const { url, expiresAt, pageVersion, version } = result.value;
    return { url, expiresAt: expiresAt.toString(), pageVersion, version };
  }

  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
