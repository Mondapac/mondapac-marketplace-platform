import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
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
  ApiProduces,
  ApiQuery,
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
import { writeChunks } from '../../../platform/list-export';
import { ExportStorefrontShowcases } from '../application/use-cases/export-showcases.use-case';
import { ArchiveStorefrontShowcase } from '../application/use-cases/archive-showcase.use-case';
import { ChangeStorefrontShowcaseWindow } from '../application/use-cases/change-showcase-window.use-case';
import { CountStorefrontShowcases } from '../application/use-cases/count-showcases.use-case';
import { CreateStorefrontShowcase } from '../application/use-cases/create-showcase.use-case';
import { DuplicateStorefrontShowcase } from '../application/use-cases/duplicate-showcase.use-case';
import { ListStorefrontShowcases } from '../application/use-cases/list-showcases.use-case';
import { PauseStorefrontShowcase } from '../application/use-cases/pause-showcase.use-case';
import { PublishStorefrontShowcase } from '../application/use-cases/publish-showcase.use-case';
import { ResumeStorefrontShowcase } from '../application/use-cases/resume-showcase.use-case';
import { UpdateStorefrontShowcaseDraft } from '../application/use-cases/update-showcase-draft.use-case';
import { ViewStorefrontShowcase } from '../application/use-cases/view-showcase.use-case';
import { closedBody, refusal } from './http-answers';
import {
  ShowcaseCountsBody,
  ShowcaseCreateRequest,
  ShowcaseDetailBody,
  ShowcaseDraftRequest,
  ShowcaseListBody,
  ShowcasePublishRequest,
  ShowcaseWindowRequest,
  showcaseDetailBody,
  showcaseListBody,
} from './showcase.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const SHOWCASE = { name: 'showcase', description: 'A showcase id.' };
const DRAFT_FIELDS = [
  'internalName',
  'config',
  'chosen',
  'pinned',
  'excluded',
  'window',
  'updatedAt',
];
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'storefront.showcase-not-found' };
const CONFLICT = {
  ...ERROR,
  description:
    'storefront.showcase-archived, storefront.showcase-version-limit, ' +
    'storefront.showcase-no-draft, storefront.showcase-draft-changed, ' +
    'storefront.showcase-checks-failed (details.checks), storefront.showcase-ended, ' +
    'storefront.showcase-not-live, storefront.showcase-not-paused, ' +
    'storefront.showcase-window-published or storefront.showcase-in-use',
};

/**
 * The showcase library, for admins (design v5): list, create, change the one draft, duplicate;
 * publish the reviewed draft, pause, resume, change a published window and archive. Thin adapters:
 * each use case does its work behind its gate. Unsafe requests carry a session cookie, so the
 * Origin and Sec-Fetch-Site checks and the CSRF token apply as on every admin route. Every answer
 * is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/showcases')
export class AdminShowcaseController {
  readonly #logger = new Logger('AdminShowcaseController');

  constructor(
    private readonly list: ListStorefrontShowcases,
    private readonly count: CountStorefrontShowcases,
    private readonly exportList: ExportStorefrontShowcases,
    private readonly create: CreateStorefrontShowcase,
    private readonly view: ViewStorefrontShowcase,
    private readonly update: UpdateStorefrontShowcaseDraft,
    private readonly duplicate: DuplicateStorefrontShowcase,
    private readonly publish: PublishStorefrontShowcase,
    private readonly pause: PauseStorefrontShowcase,
    private readonly resume: ResumeStorefrontShowcase,
    private readonly window: ChangeStorefrontShowcaseWindow,
    private readonly archive: ArchiveStorefrontShowcase,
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

  @Get()
  @ApiOperation({
    summary: 'The showcases of the Market, as a list (admin)',
    description:
      'Needs storefront.showcase.read. The list query contract: `view` (all, one status, or ' +
      'needs-attention: hidden or on its fallback at the last health check, or ending within 3 ' +
      'days), `q` ' +
      '(part of the name), `content` (product, brand or category), `layout`, `used` (used or unused: ' +
      'on a page or not), `sort` (updated, name, status, starts, ends), `direction`, `page`, ' +
      '`pageSize` and `paging` (pages or prev-next). An unknown key is refused.',
  })
  @ApiQuery({ name: 'view', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'content', required: false })
  @ApiQuery({ name: 'layout', required: false })
  @ApiQuery({ name: 'used', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ type: ShowcaseListBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async index(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, { query: request.query });
    return this.answer('storefront.list-showcases-route', context, result, showcaseListBody);
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many showcases each view holds (admin)',
    description:
      'Needs storefront.showcase.read. Under the same `q`, `content`, `layout` and `used` as the ' +
      'list; the views are the tabs of the list.',
  })
  @ApiOkResponse({ type: ShowcaseCountsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.count.execute(context, { query: request.query });
    return this.answer('storefront.count-showcases-route', context, result, (counts) => ({
      counts,
    }));
  }

  @Get('export')
  @ApiOperation({
    summary: 'The showcase list as a CSV or XLSX file (admin)',
    description:
      'Needs storefront.showcase.read. `format` csv (default) or xlsx; `columns` adds layout, ' +
      'pages, updated, draft (comma-separated); showcase id, name, content, status, starts and ends ' +
      'are always there. The showcases are `ids` (comma-separated, at most 200; an id that is not a ' +
      'showcase of the Market refuses the whole file as not found) or the view, filters and sort of ' +
      'the list, at most 10,000. Names are text (a CSV cell that starts like a formula is guarded).',
  })
  @ApiQuery({ name: 'format', required: false })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'showcases-<date>.csv or showcases-<date>.xlsx, as an attachment' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportList.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'storefront.export-showcases-route',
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
        msg: 'storefront.export-showcases-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post()
  @ApiOperation({
    summary: 'Create a showcase, as a draft (admin)',
    description:
      'Needs storefront.showcase.edit. Its content type (product, brand or category) never ' +
      'changes; it starts with the default settings and buyers see nothing until a platform ' +
      'admin publishes it and a published page holds it. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ShowcaseCreateRequest })
  @ApiCreatedResponse({ type: ShowcaseDetailBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['internalName', 'content']);
    if (invalid !== null) throw invalid;
    const result = await this.create.execute(context, body);
    return this.answer('storefront.create-showcase-route', context, result, showcaseDetailBody);
  }

  @Get(':showcase')
  @ApiOperation({
    summary: 'A showcase: draft, live version, checks, pages and versions (admin)',
    description: 'Needs storefront.showcase.read.',
  })
  @ApiParam(SHOWCASE)
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse(NOT_FOUND)
  async one(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, { showcase });
    return this.answer('storefront.view-showcase-route', context, result, showcaseDetailBody);
  }

  @Put(':showcase')
  @HttpCode(200)
  @ApiOperation({
    summary: "Replace a showcase's draft (admin)",
    description:
      'Needs storefront.showcase.edit. The whole settings again. The one draft changes in place; ' +
      'after a publish a new draft starts and buyers keep the live version. `updatedAt` (the ' +
      '`updatedAt` of the version the editor loaded) makes a save refused with 409 ' +
      'storefront.showcase-draft-changed when someone saved since. The window comes ' +
      'with the draft only before the first publish. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiBody({ type: ShowcaseDraftRequest })
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async put(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, DRAFT_FIELDS);
    if (invalid !== null) throw invalid;
    const result = await this.update.execute(context, { showcase, body });
    return this.answer(
      'storefront.update-showcase-draft-route',
      context,
      result,
      showcaseDetailBody,
    );
  }

  @Post(':showcase/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the reviewed draft of a showcase (admin)',
    description:
      'Needs storefront.showcase.publish (protected). The body names the draft version the admin ' +
      'reviewed and its updatedAt (a draft saved since is refused); a draft with a blocking check (a title claim, unreadable colours, too few items) ' +
      'is refused. The version is then final. A paused showcase stays paused. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiBody({ type: ShowcasePublishRequest })
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async publishShowcase(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['versionId', 'updatedAt']);
    if (invalid !== null) throw invalid;
    const result = await this.publish.execute(context, { showcase, body });
    return this.answer('storefront.publish-showcase-route', context, result, showcaseDetailBody);
  }

  @Post(':showcase/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause a published showcase (admin)',
    description:
      'Needs storefront.showcase.pause. Buyers stop seeing it at once (their reads may be cached ' +
      'for up to 60 seconds); its pages show nothing in its place. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async pauseShowcase(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.pause.execute(context, { showcase });
    return this.answer('storefront.pause-showcase-route', context, result, showcaseDetailBody);
  }

  @Post(':showcase/resume')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resume a paused showcase (admin)',
    description:
      'Needs storefront.showcase.publish (protected). Refused once its window has ended. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async resumeShowcase(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.resume.execute(context, { showcase });
    return this.answer('storefront.resume-showcase-route', context, result, showcaseDetailBody);
  }

  @Put(':showcase/window')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change the window of a showcase (admin)',
    description:
      'Needs storefront.showcase.publish (protected). `startsAt` and `endsAt` are ISO instants or ' +
      'null (no limit); a published showcase changes its window only here. `recurrence` (absent: ' +
      "unchanged, null: removed) shows it only in weekly slots in the Market's time zone and " +
      'needs an end date. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiBody({ type: ShowcaseWindowRequest })
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async changeShowcaseWindow(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['startsAt', 'endsAt', 'recurrence']);
    if (invalid !== null) throw invalid;
    const result = await this.window.execute(context, { showcase, body });
    return this.answer(
      'storefront.change-showcase-window-route',
      context,
      result,
      showcaseDetailBody,
    );
  }

  @Post(':showcase/archive')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Archive a showcase (admin)',
    description:
      'Needs storefront.showcase.publish (protected). Refused while a published page shows it; ' +
      'it is never served again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiOkResponse({ type: ShowcaseDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async archiveShowcase(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.archive.execute(context, { showcase });
    return this.answer('storefront.archive-showcase-route', context, result, showcaseDetailBody);
  }

  @Post(':showcase/duplicate')
  @ApiOperation({
    summary: 'Duplicate a showcase as a new draft (admin)',
    description:
      'Needs storefront.showcase.edit. A new showcase named "Copy of …" with the settings of the ' +
      'draft (or the live version), no window and on no page. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(SHOWCASE)
  @ApiCreatedResponse({ type: ShowcaseDetailBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CONFLICT)
  async duplicateShowcase(
    @Call() context: CallContext,
    @Param('showcase') showcase: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.duplicate.execute(context, { showcase });
    return this.answer('storefront.duplicate-showcase-route', context, result, showcaseDetailBody);
  }
}
