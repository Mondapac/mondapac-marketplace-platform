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
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiQuery,
  ApiServiceUnavailableResponse,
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
import { ListStorefrontSiteMenuLinkPages } from '../application/use-cases/list-site-menu-link-pages.use-case';
import { ListStorefrontSiteMenus } from '../application/use-cases/list-site-menus.use-case';
import { PublishStorefrontSiteMenu } from '../application/use-cases/publish-site-menu.use-case';
import { RestoreStorefrontSiteMenuVersion } from '../application/use-cases/restore-site-menu-version.use-case';
import { SaveStorefrontSiteMenuDraft } from '../application/use-cases/save-site-menu-draft.use-case';
import { ViewStorefrontSiteMenu } from '../application/use-cases/view-site-menu.use-case';
import { MegaMenuPagesBody } from './admin-mega-menu.controller';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const MENU = { name: 'menu', enum: ['left', 'browse'] };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = { ...ERROR, description: 'storefront.site-menu-not-found' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };
const CONFLICT =
  'storefront.conflict: another admin changed the menu first (reload); ' +
  'storefront.site-menu-not-open: the menu is still edited in the older Menus form';

const DOCUMENT_DESCRIPTION =
  'left: { items: [≤12 link], showMoreAfter: 1..items | null }. browse: { shortcuts: [≤8 link], ' +
  'categories: { automatic, items: [≤30 { id, categoryId, label ≤40 | null, shown }] } }. A link is ' +
  '{ id, label ≤40 | null, icon | null, target, shown }; a target is { kind: site-page | info-page, ' +
  'key } | { kind: landing-page | category | product, id } | { kind: path, path: "/...", newTab } | ' +
  '{ kind: external, url: "https://...", newTab }. A null label shows the live name; a custom link ' +
  '(path, external) needs one. Ids are short codes (a-z, 0-9, -), unique in the document. ≤32 KiB.';

export class SiteMenuDraftRequest {
  @ApiProperty({
    description: 'The `version` the screen was loaded from (0 before the first change).',
  })
  expectedVersion!: number;
  @ApiProperty({ type: 'object', additionalProperties: true, description: DOCUMENT_DESCRIPTION })
  document!: Record<string, unknown>;
}

export class SiteMenuPublishRequest {
  @ApiProperty({ description: 'The `version` of the draft the publisher reviewed.' })
  expectedVersion!: number;
}

export class SiteMenuRestoreRequest {
  @ApiProperty({ description: 'The `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty({ description: 'A published version from `versions`.' })
  version!: number;
}

export class SiteMenuListBody {
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'The two menus: { menu, status, version, counts: { links, categories | null }, updatedAt, ' +
      'updatedBy: { displayName } | null, open }.',
  })
  items!: Record<string, unknown>[];
}

export class SiteMenuBody {
  @ApiProperty({ enum: ['left', 'browse'] }) menu!: string;
  @ApiProperty({ description: 'False while the menu is still edited in the older Menus form.' })
  open!: boolean;
  @ApiProperty({ enum: ['default', 'draft', 'published', 'changed'] }) status!: string;
  @ApiProperty({ description: 'The newest version (0 before the first change).' }) version!: number;
  @ApiProperty() hasDraftChanges!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ document, changedAt, changedBy }: the working copy.',
  })
  draft!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ version, document, publishedAt }; null before the first publish.',
  })
  published!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'string',
      enum: ['live', 'page-not-live', 'category-hidden', 'product-not-live', 'unknown'],
    },
    description: 'Each draft entry by id: live, or hidden on the site and why.',
  })
  linkStatus!: Record<string, string>;
  @ApiProperty({
    type: [String],
    description: 'Draft text paths holding a blocked word (a warning only).',
  })
  blockedFields!: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'Published versions, newest first, at most 30: { version, publishedAt, publishedBy, ' +
      'restoredFrom, changes: { added, removed, changed, reordered, settings } }.',
  })
  versions!: Record<string, unknown>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'The document of "Reset to default".',
  })
  defaults!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ itemTypes, itemTypeOf, limits }',
  })
  choices!: Record<string, unknown>;
}

/**
 * The left menu and the Browse menu of the buyer site, for admins (CMS › Menus, Menus upgrade PR
 * 2.1). Each has its own draft, publish and versions. Thin adapters: each use case does its work
 * behind its gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/site-menus')
export class AdminSiteMenuController {
  readonly #logger = new Logger('AdminSiteMenuController');

  constructor(
    private readonly list: ListStorefrontSiteMenus,
    private readonly view: ViewStorefrontSiteMenu,
    private readonly save: SaveStorefrontSiteMenuDraft,
    private readonly publish: PublishStorefrontSiteMenu,
    private readonly restore: RestoreStorefrontSiteMenuVersion,
    private readonly pages: ListStorefrontSiteMenuLinkPages,
  ) {}

  private answer<T>(
    msg: string,
    context: CallContext,
    response: Response,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get()
  @ApiOperation({
    summary: 'The left menu and the Browse menu: status and counts (admin)',
    description: 'Needs storefront.page.read.',
  })
  @ApiOkResponse({ type: SiteMenuListBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async all(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const result = await this.list.execute(context, undefined);
    return this.answer('storefront.list-site-menus-route', context, response, result);
  }

  // Declared before `:menu`, which would take its address.
  @Get('link-pages')
  @ApiOperation({
    summary: 'The pages an entry of these menus may link to (admin picker)',
    description:
      'Needs storefront.navigation.edit: it names unpublished landing pages. The answer and the ' +
      'keys `q`, `ids`, `page` and `pageSize` are those of storefront/admin/link-pages, without ' +
      '`use`. An unknown key is refused.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ type: MegaMenuPagesBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async pageChoices(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.pages.execute(context, { ...request.query });
    return this.answer('storefront.list-site-menu-link-pages-route', context, response, result);
  }

  @Get(':menu')
  @ApiOperation({
    summary: 'One menu: draft, published version, link status and versions (admin)',
    description:
      'Needs storefront.page.read. Until its first change here a menu is read from the older ' +
      'navigation page.',
  })
  @ApiParam(MENU)
  @ApiOkResponse({ type: SiteMenuBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async one(
    @Call() context: CallContext,
    @Param('menu') menu: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.view.execute(context, { menu });
    return this.answer('storefront.view-site-menu-route', context, response, result);
  }

  @Put(':menu/draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the draft of one menu (content editor)',
    description:
      'Needs storefront.navigation.edit. Saves the whole document; buyers see nothing until it is ' +
      'published. The same document again changes nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(MENU)
  @ApiBody({ type: SiteMenuDraftRequest })
  @ApiOkResponse({ type: SiteMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: CONFLICT })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async putDraft(
    @Call() context: CallContext,
    @Param('menu') menu: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['expectedVersion', 'document']);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, { menu, body });
    return this.answer('storefront.save-site-menu-draft-route', context, response, result);
  }

  @Post(':menu/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the draft of one menu (platform admin)',
    description:
      'Needs storefront.navigation.approve (protected). The other menu does not change. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(MENU)
  @ApiBody({ type: SiteMenuPublishRequest })
  @ApiOkResponse({ type: SiteMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: `${CONFLICT}; storefront.nothing-to-publish` })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async publishDraft(
    @Call() context: CallContext,
    @Param('menu') menu: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    const result = await this.publish.execute(context, { menu, body });
    return this.answer('storefront.publish-site-menu-route', context, response, result);
  }

  @Post(':menu/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Copy an earlier published version of one menu into its draft (content editor)',
    description: 'Needs storefront.navigation.edit. Publish it afterwards. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(MENU)
  @ApiBody({ type: SiteMenuRestoreRequest })
  @ApiOkResponse({ type: SiteMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.site-menu-not-found or storefront.version-not-found',
  })
  @ApiConflictResponse({ ...ERROR, description: CONFLICT })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async restoreVersion(
    @Call() context: CallContext,
    @Param('menu') menu: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['expectedVersion', 'version']);
    if (invalid !== null) throw invalid;
    const result = await this.restore.execute(context, { menu, body });
    return this.answer('storefront.restore-site-menu-version-route', context, response, result);
  }
}
