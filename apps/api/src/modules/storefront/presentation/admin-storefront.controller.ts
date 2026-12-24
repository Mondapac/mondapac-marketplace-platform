import {
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { writeChunks } from '../../../platform/list-export';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AddStorefrontModule } from '../application/use-cases/add-module.use-case';
import { ArchiveStorefrontPage } from '../application/use-cases/archive-page.use-case';
import { DeleteStorefrontPage } from '../application/use-cases/delete-page.use-case';
import { CreateStorefrontPage } from '../application/use-cases/create-page.use-case';
import { CountStorefrontPageRows } from '../application/use-cases/count-page-rows.use-case';
import { ExportStorefrontPageRows } from '../application/use-cases/export-page-rows.use-case';
import { ListStorefrontPageRows } from '../application/use-cases/list-page-rows.use-case';
import { ListStorefrontPlanPrograms } from '../application/use-cases/list-plan-programs.use-case';
import { ListStorefrontPages } from '../application/use-cases/list-pages.use-case';
import { PublishStorefrontPage } from '../application/use-cases/publish-page.use-case';
import { PublishStorefrontPageWithShowcases } from '../application/use-cases/publish-page-with-showcases.use-case';
import { ScheduleStorefrontPage } from '../application/use-cases/schedule-page.use-case';
import { ScheduleStorefrontPageWithShowcases } from '../application/use-cases/schedule-page-with-showcases.use-case';
import { CancelStorefrontPageSchedule } from '../application/use-cases/cancel-page-schedule.use-case';
import { RemoveStorefrontModule } from '../application/use-cases/remove-module.use-case';
import { ReorderStorefrontModules } from '../application/use-cases/reorder-modules.use-case';
import { SetStorefrontPageLayout } from '../application/use-cases/set-page-layout.use-case';
import { NameStorefrontPageVersion } from '../application/use-cases/name-page-version.use-case';
import { DiscardStorefrontPageDraft } from '../application/use-cases/discard-page-draft.use-case';
import { RestoreStorefrontPageVersion } from '../application/use-cases/restore-page-version.use-case';
import { UpdateStorefrontModule } from '../application/use-cases/update-module.use-case';
import { UpdateStorefrontPageSettings } from '../application/use-cases/update-page-settings.use-case';
import { ViewStorefrontCatalogue } from '../application/use-cases/view-catalogue.use-case';
import { ViewStorefrontPage } from '../application/use-cases/view-page.use-case';
import { closedBody, refusal } from './http-answers';
import {
  AddModuleRequest,
  ArchiveRequest,
  PublishNowRequest,
  PublishWithShowcasesRequest,
  ScheduleRequest,
  ScheduleWithShowcasesRequest,
  CatalogueBody,
  PlanProgramsBody,
  planProgramsBody,
  NewPageRequest,
  PageDetailBody,
  PageCountsBody,
  PageListBody,
  LayoutRequest,
  PageRowsBody,
  ReorderRequest,
  RestoreRequest,
  NameVersionRequest,
  DiscardDraftRequest,
  UpdateModuleRequest,
  catalogueBody,
  detailBody,
  pageRowsBody,
  summaryBody,
} from './storefront.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const PAGE = {
  name: 'page',
  description: 'A page id, or the key of a system page (home, offers, cart, ...).',
};
const PAGE_FIELDS = [
  'templateKey',
  'startFrom',
  'title',
  'slug',
  'seo',
  'linked',
  'startsAt',
  'endsAt',
];
const SETTINGS_FIELDS = ['title', 'slug', 'seo', 'linked', 'startsAt', 'endsAt'];
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = {
  ...ERROR,
  description:
    'storefront.page-not-found, storefront.slot-not-found or storefront.placement-not-found',
};
const CONFLICT = {
  ...ERROR,
  description: 'storefront.page-locked, storefront.page-archived or storefront.slot-full',
};

/**
 * The storefront pages, for admins (content-management analysis 2 to 7): the page list, a page's
 * settings, its draft (modules added, changed, switched on or off, removed and reordered inside
 * its template's slots), restoring a version, publishing and archiving. Thin adapters: each use
 * case does its work behind its gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin')
export class AdminStorefrontController {
  readonly #logger = new Logger('AdminStorefrontController');

  constructor(
    private readonly catalogue: ViewStorefrontCatalogue,
    private readonly list: ListStorefrontPages,
    private readonly programs: ListStorefrontPlanPrograms,
    private readonly listRows: ListStorefrontPageRows,
    private readonly countRows: CountStorefrontPageRows,
    private readonly exportRows: ExportStorefrontPageRows,
    private readonly view: ViewStorefrontPage,
    private readonly create: CreateStorefrontPage,
    private readonly settings: UpdateStorefrontPageSettings,
    private readonly add: AddStorefrontModule,
    private readonly update: UpdateStorefrontModule,
    private readonly remove: RemoveStorefrontModule,
    private readonly reorder: ReorderStorefrontModules,
    private readonly layout: SetStorefrontPageLayout,
    private readonly restore: RestoreStorefrontPageVersion,
    private readonly nameVersion: NameStorefrontPageVersion,
    private readonly discard: DiscardStorefrontPageDraft,
    private readonly publish: PublishStorefrontPage,
    private readonly publishWithShowcases: PublishStorefrontPageWithShowcases,
    private readonly schedule: ScheduleStorefrontPage,
    private readonly scheduleWithShowcases: ScheduleStorefrontPageWithShowcases,
    private readonly cancelPageSchedule: CancelStorefrontPageSchedule,
    private readonly archive: ArchiveStorefrontPage,
    private readonly deletion: DeleteStorefrontPage,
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

  @Get('catalogue')
  @ApiOperation({
    summary: 'The page templates, their slots and the module catalogue (admin)',
    description: 'Needs storefront.page.read. Code only: templates and modules are not editable.',
  })
  @ApiOkResponse({ type: CatalogueBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async templates(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.catalogue.execute(context, {});
    return this.answer('storefront.view-catalogue-route', context, result, catalogueBody);
  }

  @Get('plan-programs')
  @ApiOperation({
    summary: 'The programs and plans a page may show (admin)',
    description:
      'Needs storefront.page.read. For the settings of the plan modules: programs that are not ' +
      'retired, with their plans and the benefits a comparison can show. Names only, no prices. ' +
      '`programs` is null when the plans cannot be read now.',
  })
  @ApiOkResponse({ type: PlanProgramsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async planPrograms(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.programs.execute(context, {});
    return this.answer('storefront.list-plan-programs-route', context, result, planProgramsBody);
  }

  @Get('pages')
  @ApiOperation({
    summary: 'Every storefront page of the Market (admin)',
    description:
      'Needs storefront.page.read. Every system page (changed or not), then the dynamic pages.',
  })
  @ApiOkResponse({ type: PageListBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {});
    return this.answer('storefront.list-pages-route', context, result, (pages) => ({
      pages: pages.map(summaryBody),
    }));
  }

  @Get('pages/list')
  @ApiOperation({
    summary: 'The pages of the Market, as a super list (admin)',
    description:
      'Needs storefront.page.read. The list query contract: `view` (all, or one status), `q` ' +
      '(part of the title or address), `kind` (system or dynamic), `template`, `draft` (yes or ' +
      'no), `updatedFrom` and `updatedTo` (ISO instants), `sort` (updated, title, status, ' +
      'published, template, path), `direction`, `page`, `pageSize` and `paging` (pages or ' +
      'prev-next). An unknown key is refused. The navigation is never a row.',
  })
  @ApiQuery({ name: 'view', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'kind', required: false })
  @ApiQuery({ name: 'template', required: false })
  @ApiQuery({ name: 'draft', required: false })
  @ApiQuery({ name: 'updatedFrom', required: false })
  @ApiQuery({ name: 'updatedTo', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ type: PageRowsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async rows(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listRows.execute(context, { query: request.query });
    return this.answer('storefront.list-page-rows-route', context, result, pageRowsBody);
  }

  @Get('pages/counts')
  @ApiOperation({
    summary: 'How many pages each view holds (admin)',
    description:
      'Needs storefront.page.read. Under the same `q`, `kind`, `template`, `draft`, ' +
      '`updatedFrom` and `updatedTo` as the list; the views are the tabs of the list.',
  })
  @ApiOkResponse({ type: PageCountsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.countRows.execute(context, { query: request.query });
    return this.answer('storefront.count-page-rows-route', context, result, (counts) => ({
      counts,
    }));
  }

  @Get('pages/export')
  @ApiOperation({
    summary: 'The pages list as a CSV or XLSX file (admin)',
    description:
      'Needs storefront.page.read. `format` csv (default) or xlsx; `columns` adds template, ' +
      'updated, published, draft (comma-separated); page, title, address, type and status are ' +
      'always there. The pages are `ids` (comma-separated page ids or system page keys, at most ' +
      '200; one that is not a page of the list refuses the whole file as not found) or the view, ' +
      'filters and sort of the list, at most 10,000. Titles are text (a CSV cell that starts ' +
      'like a formula is guarded).',
  })
  @ApiQuery({ name: 'format', required: false })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'pages-<date>.csv or pages-<date>.xlsx, as an attachment' })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportRows.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'storefront.export-page-rows-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const error = refusal(result.error, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      // The status line is gone: end the connection, so the client sees a failed download.
      this.#logger.warn({
        msg: 'storefront.export-page-rows-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post('pages')
  @ApiOperation({
    summary: 'Create a landing page from a template (admin)',
    description:
      "Needs storefront.page.create. The draft starts with the template's default modules; buyers " +
      'see nothing until it is published. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: NewPageRequest })
  @ApiCreatedResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'storefront.slug-taken' })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, PAGE_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.create.execute(context, body);
    return this.answer('storefront.create-page-route', context, result, detailBody);
  }

  @Get('pages/:page')
  @ApiOperation({
    summary: 'A storefront page: settings, slots, draft, published version, versions (admin)',
    description: 'Needs storefront.page.read.',
  })
  @ApiParam(PAGE)
  @ApiOkResponse({ type: PageDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  async one(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { page });
    return this.answer('storefront.view-page-route', context, result, detailBody);
  }

  @Put('pages/:page')
  @HttpCode(200)
  @ApiOperation({
    summary: "Change a page's settings (admin)",
    description:
      'Needs storefront.page.edit. A landing page: title, slug (an old slug keeps sending buyers ' +
      'on), SEO, linked entity, live window, all replaced. A system page: title and SEO only. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.slug-taken, storefront.page-locked or storefront.page-archived',
  })
  async put(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, SETTINGS_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.settings.execute(context, { page, body });
    return this.answer('storefront.update-page-settings-route', context, result, detailBody);
  }

  @Post('pages/:page/slots/:slot/modules')
  @ApiOperation({
    summary: "Add a module to a slot of a page's draft (admin)",
    description:
      'Needs storefront.page.edit. Only a module the slot allows, within its maximum. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiParam({ name: 'slot' })
  @ApiBody({ type: AddModuleRequest })
  @ApiCreatedResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async addModule(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('slot') slot: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'module',
      'config',
      'position',
      'enabled',
      'target',
      'layoutRevision',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.add.execute(context, { page, slot, body: body as AddModuleRequest });
    return this.answer('storefront.add-module-route', context, result, detailBody);
  }

  @Put('pages/:page/slots/:slot/modules/:placementId')
  @HttpCode(200)
  @ApiOperation({
    summary: "Change a module of a page's draft, or switch it on or off (admin)",
    description:
      'Needs storefront.page.edit. `config` replaces the settings; `enabled` switches it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiParam({ name: 'slot' })
  @ApiParam({ name: 'placementId' })
  @ApiBody({ type: UpdateModuleRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async updateModule(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('slot') slot: string,
    @Param('placementId') placementId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['config', 'enabled', 'revision']);
    if (invalid !== null) throw invalid;
    const result = await this.update.execute(context, {
      page,
      slot,
      placementId,
      body: body as UpdateModuleRequest,
    });
    return this.answer('storefront.update-module-route', context, result, detailBody);
  }

  @Delete('pages/:page/slots/:slot/modules/:placementId')
  @HttpCode(200)
  @ApiOperation({
    summary: "Remove a module from a page's draft (admin)",
    description:
      'Needs storefront.page.edit. `layoutRevision` (query, optional): stale answers 409. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiParam({ name: 'slot' })
  @ApiParam({ name: 'placementId' })
  @ApiQuery({ name: 'layoutRevision', required: false, type: Number })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async removeModule(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('slot') slot: string,
    @Param('placementId') placementId: string,
    @Query('layoutRevision') layoutRevision: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.remove.execute(context, {
      page,
      slot,
      placementId,
      ...(layoutRevision === undefined ? {} : { layoutRevision }),
    });
    return this.answer('storefront.remove-module-route', context, result, detailBody);
  }

  @Put('pages/:page/slots/:slot/order')
  @HttpCode(200)
  @ApiOperation({
    summary: "Reorder the modules of a slot of a page's draft (admin)",
    description:
      'Needs storefront.page.edit. `placementIds` names every module of the slot once. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiParam({ name: 'slot' })
  @ApiBody({ type: ReorderRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async order(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('slot') slot: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['placementIds', 'layoutRevision']);
    if (invalid !== null) throw invalid;
    const { placementIds, layoutRevision } = body as {
      placementIds?: unknown;
      layoutRevision?: unknown;
    };
    const result = await this.reorder.execute(context, {
      page,
      slot,
      placementIds,
      layoutRevision,
    });
    return this.answer('storefront.reorder-modules-route', context, result, detailBody);
  }

  @Put('pages/:page/draft/layout')
  @HttpCode(200)
  @ApiOperation({
    summary: "Store the sections and columns of a page's draft (admin)",
    description:
      'Needs storefront.page.edit. One command for every move of a module and every section change: ' +
      "`layout` names every placement of the draft once; `layoutRevision` must be the draft's " +
      '(stale: 409 storefront.layout-changed). The first stored layout is audited as a conversion. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: LayoutRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async setLayout(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['layoutRevision', 'layout']);
    if (invalid !== null) throw invalid;
    const result = await this.layout.execute(context, { page, body });
    return this.answer('storefront.set-page-layout-route', context, result, detailBody);
  }

  @Post('pages/:page/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: "Copy an earlier version into a page's draft (admin)",
    description: 'Needs storefront.page.edit. Buyers see it only after it is published. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: RestoreRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.page-not-found or storefront.version-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.page-locked, storefront.page-archived or storefront.layout-changed (the draft changed after layoutRevision)',
  })
  async restoreVersion(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionId', 'layoutRevision', 'scope']);
    if (invalid !== null) throw invalid;
    const { versionId, layoutRevision, scope } = body as {
      versionId?: unknown;
      layoutRevision?: unknown;
      scope?: unknown;
    };
    const result = await this.restore.execute(context, {
      page,
      versionId,
      layoutRevision,
      scope,
    });
    return this.answer('storefront.restore-page-version-route', context, result, detailBody);
  }

  @Put('pages/:page/versions/:versionId/name')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Name a version of a page, or clear its name (admin)',
    description: 'Needs storefront.page.edit. At most 80 characters. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: NameVersionRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.page-not-found or storefront.version-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.page-locked or storefront.page-archived',
  })
  async setVersionName(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('versionId') versionId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name']);
    if (invalid !== null) throw invalid;
    const { name } = body as { name?: unknown };
    const result = await this.nameVersion.execute(context, { page, versionId, name });
    return this.answer('storefront.name-page-version-route', context, result, detailBody);
  }

  @Post('pages/:page/discard-draft')
  @HttpCode(200)
  @ApiOperation({
    summary: "Drop a page draft's changes: it goes back to the published version (admin)",
    description:
      "Needs storefront.page.edit. The modules, layout and pending settings return to the published version's. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: DiscardDraftRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.nothing-to-discard (no draft, or no published version to go back to), storefront.layout-changed, storefront.page-locked or storefront.page-archived',
  })
  async discardDraft(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['layoutRevision']);
    if (invalid !== null) throw invalid;
    const { layoutRevision } = body as { layoutRevision?: unknown };
    const result = await this.discard.execute(context, { page, layoutRevision });
    return this.answer('storefront.discard-page-draft-route', context, result, detailBody);
  }

  @Post('pages/:page/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: "Publish a page's draft (platform admin)",
    description:
      'Needs storefront.page.publish (protected). Every slot must hold its minimum of switched-on ' +
      'modules. The version buyers saw is kept. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: PublishNowRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields: too-few-modules, ...)',
  })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.nothing-to-publish, storefront.draft-changed, storefront.slug-taken, ' +
      'storefront.page-locked, storefront.page-archived, storefront.page-own-draft (a legal ' +
      'page is published by an admin who did not change its draft) or storefront.page-scheduled ' +
      '(a schedule waits: send schedule keep or cancel)',
  })
  async publishDraft(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionNo', 'updatedAt', 'schedule']);
    if (invalid !== null) throw invalid;
    const result = await this.publish.execute(context, { page, body });
    return this.answer('storefront.publish-page-route', context, result, detailBody);
  }

  @Post('pages/:page/publish-with-showcases')
  @HttpCode(200)
  @ApiOperation({
    summary: "Publish a page's draft together with its ticked draft showcases (platform admin)",
    description:
      'Needs storefront.page.publish and storefront.showcase.publish (both protected). The page and ' +
      'every listed showcase go live in one unit: each showcase must be one the page draft shows, ' +
      'and one refused showcase rolls back everything (409 storefront.page-showcase-refused, ' +
      'details.showcase names it). Without the showcase key, publish the page alone on ' +
      '`pages/:page/publish`. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: PublishWithShowcasesRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description: 'validation.failed (details.fields: too-few-modules, showcases, ...)',
  })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'The page publish refusals (storefront.nothing-to-publish, storefront.draft-changed, ...) or ' +
      'storefront.page-showcase-refused (details.showcase: id, name, code, checks)',
  })
  async publishDraftWithShowcases(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionNo', 'updatedAt', 'schedule', 'showcases']);
    if (invalid !== null) throw invalid;
    const result = await this.publishWithShowcases.execute(context, { page, body });
    return this.answer('storefront.publish-page-with-showcases-route', context, result, detailBody);
  }

  @Post('pages/:page/schedule')
  @HttpCode(200)
  @ApiOperation({
    summary: "Schedule a page's draft, with an optional automatic return (platform admin)",
    description:
      'Needs storefront.page.publish (protected). The draft reviewed is frozen now and checked as a ' +
      "publish checks it; the worker publishes it at publishAt (Market's time zone) and, at " +
      'revertAt, puts the version live before back up as a new version unless someone published ' +
      'in between. One schedule per page; never a legal page or the navigation. With ticked draft ' +
      'showcases use `pages/:page/schedule-with-showcases`. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: ScheduleRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({
    ...ERROR,
    description:
      'validation.failed (details.fields: publishAt/revertAt format, not-a-local-time, too-soon, ' +
      'too-far, before-publish, nothing-to-return-to; the publish checks)',
  })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.nothing-to-publish, storefront.draft-changed, storefront.page-already-scheduled, ' +
      'storefront.page-legal-not-scheduled, storefront.page-locked or storefront.page-archived',
  })
  async scheduleDraft(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionNo', 'updatedAt', 'publishAt', 'revertAt']);
    if (invalid !== null) throw invalid;
    const result = await this.schedule.execute(context, { page, body });
    return this.answer('storefront.schedule-page-route', context, result, detailBody);
  }

  @Post('pages/:page/schedule-with-showcases')
  @HttpCode(200)
  @ApiOperation({
    summary: "Schedule a page's draft together with its ticked draft showcases (platform admin)",
    description:
      'Needs storefront.page.publish and storefront.showcase.publish (both protected). Like ' +
      '`pages/:page/schedule`; at its time the page and every listed showcase are published in one ' +
      'unit, and a showcase whose draft changed meanwhile stops the whole publish (the admins are ' +
      'told). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: ScheduleWithShowcasesRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'The schedule refusals, or storefront.page-showcase-refused (details.showcase: id, name, code)',
  })
  async scheduleDraftWithShowcases(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'versionNo',
      'updatedAt',
      'publishAt',
      'revertAt',
      'showcases',
    ]);
    if (invalid !== null) throw invalid;
    const result = await this.scheduleWithShowcases.execute(context, { page, body });
    return this.answer(
      'storefront.schedule-page-with-showcases-route',
      context,
      result,
      detailBody,
    );
  }

  @Delete('pages/:page/schedules/:schedule')
  @HttpCode(200)
  @ApiOperation({
    summary: "Cancel a page's schedule, or its automatic return (platform admin)",
    description:
      'Needs storefront.page.publish (protected). A waiting schedule never publishes; a published ' +
      'one keeps its version up and makes no return. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiParam({ name: 'schedule', description: 'The schedule id (detail.schedule.id).' })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.page-not-found or storefront.schedule-not-found (none active)',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.page-locked or storefront.page-archived',
  })
  async cancelSchedule(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Param('schedule') schedule: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.cancelPageSchedule.execute(context, { page, schedule });
    return this.answer('storefront.cancel-page-schedule-route', context, result, detailBody);
  }

  @Post('pages/:page/archive')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Archive a landing page (platform admin)',
    description:
      'Needs storefront.page.archive (protected). Buyers no longer see it; its URL sends them to ' +
      '`redirectTo`, or is gone. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiBody({ type: ArchiveRequest })
  @ApiOkResponse({ type: PageDetailBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.page-locked or storefront.page-archived',
  })
  async archivePage(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['redirectTo']);
    if (invalid !== null) throw invalid;
    const result = await this.archive.execute(context, { page, body });
    return this.answer('storefront.archive-page-route', context, result, detailBody);
  }

  @Delete('pages/:page')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a landing page that was never published (platform admin)',
    description:
      'Needs storefront.page.archive (protected). The page and its draft are gone for good and its ' +
      'address is free again. A page that was published once is archived instead. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(PAGE)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.page-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.page-locked (a system page), storefront.page-published (archive it instead) or ' +
      'storefront.page-scheduled (cancel its schedule first)',
  })
  async deletePage(
    @Call() context: CallContext,
    @Param('page') page: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.deletion.execute(context, { page });
    this.answer('storefront.delete-page-route', context, result, () => undefined);
  }
}
