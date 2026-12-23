import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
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
import type { PageLayoutView } from '../application/use-cases/list-page-layouts.use-case';
import { DeleteStorefrontPageLayout } from '../application/use-cases/delete-page-layout.use-case';
import { ListStorefrontPageLayouts } from '../application/use-cases/list-page-layouts.use-case';
import { SaveStorefrontPageLayout } from '../application/use-cases/save-page-layout.use-case';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

export class SavedPageLayoutBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'The template the layout was made for.' }) templateKey!: string;
  @ApiProperty() moduleCount!: number;
  @ApiProperty() sectionCount!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class SavedPageLayoutsBody {
  @ApiProperty({ type: [SavedPageLayoutBody] }) layouts!: SavedPageLayoutBody[];
}

export class SaveAsLayoutRequest {
  @ApiProperty({ description: 'At most 80 characters.' }) name!: string;
}

const layoutBody = (view: PageLayoutView): SavedPageLayoutBody => ({
  id: view.id,
  name: view.name,
  templateKey: view.templateKey,
  moduleCount: view.moduleCount,
  sectionCount: view.sectionCount,
  createdAt: view.createdAt.toString(),
});

/**
 * Saved page layouts (page editor PR 3.1): list them for "New page", save a landing page's
 * structure as one, delete one. Thin adapters; every answer is `no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin')
export class AdminPageLayoutController {
  readonly #logger = new Logger('AdminPageLayoutController');

  constructor(
    private readonly list: ListStorefrontPageLayouts,
    private readonly save: SaveStorefrontPageLayout,
    private readonly remove: DeleteStorefrontPageLayout,
  ) {}

  private answer<T, U>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
    body: (value: T) => U,
  ): U {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return body(result.value);
  }

  @Get('page-layouts')
  @ApiOperation({
    summary: 'The saved page layouts, newest first (admin)',
    description: 'Needs storefront.page.read.',
  })
  @ApiOkResponse({ type: SavedPageLayoutsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {});
    return this.answer('storefront.list-page-layouts-route', context, result, (layouts) => ({
      layouts: layouts.map(layoutBody),
    }));
  }

  @Post('pages/:page/save-as-layout')
  @ApiOperation({
    summary: "Save a landing page's structure as a layout (admin)",
    description:
      'Needs storefront.page-layout.manage and storefront.page.read. Keeps the template, modules ' +
      "and sections of the page's newest content (draft, else published); never its address, SEO, " +
      'link or live window. At most 50 per Market. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'page', description: 'The id of a landing page (not a system page).' })
  @ApiBody({ type: SaveAsLayoutRequest })
  @ApiCreatedResponse({ type: SavedPageLayoutBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.page-layouts-full or storefront.nothing-to-publish (no content)',
  })
  async post(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name']);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, { page, body });
    return this.answer('storefront.save-page-layout-route', context, result, layoutBody);
  }

  @Delete('page-layouts/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a saved page layout (admin)',
    description:
      'Needs storefront.page-layout.manage. Pages already made from it keep their own copy. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-layout-not-found' })
  async delete(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.remove.execute(context, { id });
    this.answer('storefront.delete-page-layout-route', context, result, () => undefined);
  }
}
