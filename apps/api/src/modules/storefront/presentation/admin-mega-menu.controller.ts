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
import { ArchiveStorefrontMegaMenu } from '../application/use-cases/archive-mega-menu.use-case';
import { CreateStorefrontMegaMenu } from '../application/use-cases/create-mega-menu.use-case';
import { ListStorefrontLinkPages } from '../application/use-cases/list-link-pages.use-case';
import { ListStorefrontMegaMenus } from '../application/use-cases/list-mega-menus.use-case';
import { PublishStorefrontMegaMenu } from '../application/use-cases/publish-mega-menu.use-case';
import { RenameStorefrontMegaMenu } from '../application/use-cases/rename-mega-menu.use-case';
import { RestoreStorefrontMegaMenuVersion } from '../application/use-cases/restore-mega-menu-version.use-case';
import { SaveStorefrontMegaMenuDraft } from '../application/use-cases/save-mega-menu-draft.use-case';
import { ViewStorefrontMegaMenu } from '../application/use-cases/view-mega-menu.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const NOT_FOUND = { ...ERROR, description: 'storefront.mega-menu-not-found' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };
const CONFLICT = 'storefront.conflict: another admin changed the menu first (reload)';

const DOCUMENT_DESCRIPTION =
  '{ items: [≤10 { id, label ≤24 | null, shown, target | null, panel | null }] }. `shown` false keeps ' +
  'the item from buyers; without it the item is shown. A panel is ' +
  '{ kind: columns, columns: [≤5] } | { kind: columns-banner, columns: [≤4], banner | null } | ' +
  '{ kind: tiles, tiles: [≤12 link + image { ref, alt } | null] } | { kind: list, links: [≤10] }. ' +
  'A column is { id, kind: category, title ≤40 | null, categoryId, limit 1-10 } | ' +
  '{ id, kind: links, title ≤40, links: [≤10] }; a link is { id, label ≤40 | null, target }; a banner ' +
  'is { id, image { ref, alt ≤160 }, title ≤40, text ≤100 | null, linkLabel ≤24, target }. A target is ' +
  '{ kind: site-page | info-page, key } | { kind: landing-page | category | product, id } | ' +
  '{ kind: path, path: "/...", newTab } | { kind: external, url: "https://...", newTab }. A null ' +
  'label shows the live name of the page, category or product; a custom link (path, external) needs ' +
  'one. Ids are short codes (a-z, 0-9, -), unique in the whole document. At most 150 entries.';

export class MegaMenuCreateRequest {
  @ApiProperty({ description: 'For admins only, 1-80 characters.' }) name!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ kind: empty } | { kind: categories } | { kind: copy, menuId }',
  })
  start!: Record<string, unknown>;
}

export class MegaMenuDraftRequest {
  @ApiProperty({ description: 'The `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty({ type: 'object', additionalProperties: true, description: DOCUMENT_DESCRIPTION })
  document!: Record<string, unknown>;
}

export class MegaMenuVersionRequest {
  @ApiProperty({ description: 'The `version` the admin reviewed.' }) expectedVersion!: number;
}

export class MegaMenuRestoreRequest extends MegaMenuVersionRequest {
  @ApiProperty({ description: 'A published version from `versions`.' }) version!: number;
}

export class MegaMenuArchiveRequest extends MegaMenuVersionRequest {
  @ApiProperty({
    required: false,
    description:
      'The settings version the admin saw the pages of this menu at; needed when it has any.',
  })
  settingsVersion?: number;
}

export class MegaMenuNameRequest {
  @ApiProperty({ description: 'For admins only, 1-80 characters.' }) name!: string;
}

export class MegaMenuListBody {
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      '{ id, name, status (draft, published, changed), version, publishedVersion, itemCount, ' +
      'isDefault, pageCount, updatedAt, updatedBy: { displayName } }, by name, at most 30.',
  })
  items!: Record<string, unknown>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ enabled, version }: the switch and the version of the settings.',
  })
  settings!: Record<string, unknown>;
  @ApiProperty({ type: 'object', additionalProperties: true, description: '{ menus: 30 }' })
  limits!: Record<string, unknown>;
}

export class MegaMenuBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['draft', 'published', 'changed'] }) status!: string;
  @ApiProperty({ description: 'The newest version.' }) version!: number;
  @ApiProperty() hasDraftChanges!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ document, changedAt, changedBy: { displayName } }: the working copy.',
  })
  draft!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ version, document, publishedAt }: what buyers see; null before a publish.',
  })
  published!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'string',
      enum: ['live', 'page-not-live', 'category-hidden', 'product-not-live', 'unknown'],
    },
    description: 'Each draft entry with a target, by id, as it is now.',
  })
  linkStatus!: Record<string, string>;
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description: '{ path, code }: what the draft lacks before it can be published.',
  })
  missing!: Record<string, unknown>[];
  @ApiProperty({
    type: [String],
    description: 'Draft text paths holding a blocked word (a warning only).',
  })
  blockedFields!: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'Published versions, newest first, at most 30: { version, publishedAt, publishedBy: ' +
      '{ displayName }, restoredFrom, changes: { added, removed, changed, reordered } }.',
  })
  versions!: Record<string, unknown>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ itemTypes, itemTypeOf, panelKinds, limits }',
  })
  choices!: Record<string, unknown>;
}

export class MegaMenuPagesBody {
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description: '{ ref, kind (site-page, info-page, landing-page), key, title, path, live }',
  })
  items!: Record<string, unknown>[];
  @ApiProperty() total!: number;
  @ApiProperty() hasNext!: boolean;
}

/**
 * The mega menus of the buyer site, for admins (CMS › Mega menus, design v4). An editor saves the
 * whole document of a menu as a draft; buyers see it only after a platform admin publishes it
 * (`storefront.mega-menu.publish`, protected). Thin adapters: each use case does its work behind
 * its gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin')
export class AdminMegaMenuController {
  readonly #logger = new Logger('AdminMegaMenuController');

  constructor(
    private readonly list: ListStorefrontMegaMenus,
    private readonly view: ViewStorefrontMegaMenu,
    private readonly create: CreateStorefrontMegaMenu,
    private readonly save: SaveStorefrontMegaMenuDraft,
    private readonly rename: RenameStorefrontMegaMenu,
    private readonly publish: PublishStorefrontMegaMenu,
    private readonly restore: RestoreStorefrontMegaMenuVersion,
    private readonly archive: ArchiveStorefrontMegaMenu,
    private readonly pages: ListStorefrontLinkPages,
  ) {}

  private answer<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('mega-menus')
  @ApiOperation({
    summary: 'The mega menus of the Market (admin)',
    description: 'Needs storefront.mega-menu.read. At most 30, so no super list.',
  })
  @ApiOkResponse({ type: MegaMenuListBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.list-mega-menus-route',
      context,
      await this.list.execute(context, undefined),
    );
  }

  @Get('link-pages')
  @ApiOperation({
    summary: 'The pages a mega menu may link to (admin picker)',
    description:
      'Needs storefront.mega-menu.edit: it names unpublished landing pages. `q` (≤120) searches ' +
      'the title and the address; `ids` (≤100, comma-separated `ref`s) answers the named pages; ' +
      '`page` and `pageSize` (≤50, default 20). `use=shown-on` answers the pages a menu may be ' +
      'given to instead. An unknown key is refused.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'use', required: false, enum: ['link', 'shown-on'] })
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
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.list-link-pages-route',
      context,
      await this.pages.execute(context, { ...request.query }),
    );
  }

  @Post('mega-menus')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Add a mega menu (content editor)',
    description:
      'Needs storefront.mega-menu.edit. Empty, from the category tree, or a copy of another ' +
      "menu's working copy. A draft until it is published. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiCreatedResponse({ type: MegaMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.mega-menu-not-found (the copied one)' })
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.mega-menus-full (30 menus) or storefront.conflict (another admin added one now)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuCreateRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name', 'start']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.create-mega-menu-route',
      context,
      await this.create.execute(context, body),
    );
  }

  @Get('mega-menus/:id')
  @ApiOperation({
    summary: 'One mega menu: draft, published version, link status and versions (admin)',
    description: 'Needs storefront.mega-menu.read.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: MegaMenuBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async one(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-mega-menu-route',
      context,
      await this.view.execute(context, { id }),
    );
  }

  @Put('mega-menus/:id/draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the draft of a mega menu (content editor)',
    description:
      'Needs storefront.mega-menu.edit. Saves the whole document; buyers see nothing until it is ' +
      'published. The same document again changes nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: MegaMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: `${CONFLICT}, or storefront.mega-menu-version-limit (500 versions; copy the menu)`,
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async putDraft(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuDraftRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'document']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.save-mega-menu-draft-route',
      context,
      await this.save.execute(context, { id, body }),
    );
  }

  @Put('mega-menus/:id/name')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Rename a mega menu (content editor)',
    description: 'Needs storefront.mega-menu.edit. Buyers never see the name. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: MegaMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async putName(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuNameRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.rename-mega-menu-route',
      context,
      await this.rename.execute(context, { id, body }),
    );
  }

  @Post('mega-menus/:id/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the draft of a mega menu (platform admin)',
    description:
      'Needs storefront.mega-menu.publish (protected). An entry whose page, category or product is ' +
      'not live does not stop it: buyers do not see that entry until it is. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: MegaMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'storefront.conflict, storefront.nothing-to-publish, or storefront.mega-menu-incomplete ' +
      '(details.fields names each place, code incomplete)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async publishDraft(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuVersionRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.publish-mega-menu-route',
      context,
      await this.publish.execute(context, { id, body }),
    );
  }

  @Post('mega-menus/:id/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Copy an earlier published version of a mega menu into its draft (platform admin)',
    description: 'Needs storefront.mega-menu.publish (protected). Publish it afterwards. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: MegaMenuBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({
    ...ERROR,
    description: 'storefront.mega-menu-not-found or storefront.version-not-found',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: `${CONFLICT}, or storefront.mega-menu-version-limit`,
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async restoreVersion(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuRestoreRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'version']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.restore-mega-menu-version-route',
      context,
      await this.restore.execute(context, { id, body }),
    );
  }

  @Post('mega-menus/:id/archive')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Archive a mega menu (platform admin)',
    description:
      'Needs storefront.mega-menu.publish (protected). It leaves the list and frees its place; ' +
      'its versions are kept. The pages it was given follow the default menu again. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'id' })
  @ApiNoContentResponse({ description: 'Archived.' })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      `${CONFLICT}, storefront.mega-menu-is-default, or storefront.mega-menu-in-use (pages were ` +
      'given this menu: confirm with settingsVersion)',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async archiveOne(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuArchiveRequest,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'settingsVersion']);
    if (invalid !== null) throw invalid;
    this.answer(
      'storefront.archive-mega-menu-route',
      context,
      await this.archive.execute(context, { id, body }),
    );
  }
}
