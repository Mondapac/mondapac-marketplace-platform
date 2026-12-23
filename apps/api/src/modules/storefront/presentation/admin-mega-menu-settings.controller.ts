import { Body, Controller, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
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
import { ListStorefrontMegaMenuPages } from '../application/use-cases/list-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuPages } from '../application/use-cases/save-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuSettings } from '../application/use-cases/save-mega-menu-settings.use-case';
import { ViewStorefrontMegaMenuSettings } from '../application/use-cases/view-mega-menu-settings.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };
const CONFLICT = 'storefront.conflict: another admin changed the settings or a page first (reload)';

export class MegaMenuSettingsRequest {
  @ApiProperty({ description: 'The `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty() enabled!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A published menu; null only while the switch is off.',
  })
  defaultMenuId!: string | null;
}

export class MegaMenuPagesRequest {
  @ApiProperty({ description: 'The settings `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      '1-100 of { target, choice }, each target once. `target` is site-page:<key>, ' +
      'info-page:<key>, landing-page:<id>, category:<id>, seller:<id>, brand:<id> or group:<key>. ' +
      '`choice` is null (the default menu) or { menuId (a published menu, or null: no mega menu), ' +
      'includeSubcategories?, includeProducts? } (the last two for a category only).',
  })
  changes!: Record<string, unknown>[];
}

export class MegaMenuSettingsBody {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ id, name }',
  })
  defaultMenu!: Record<string, unknown> | null;
  @ApiProperty({ description: 'Moves with every change here and of a page.' }) version!: number;
  @ApiProperty({ type: String, nullable: true }) updatedAt!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ displayName }',
  })
  updatedBy!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description: 'The published menus, by name: { id, name, pageCount }.',
  })
  menus!: Record<string, unknown>[];
  @ApiProperty() noMenuPageCount!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ groups: [{ ref, title }], limits: { perMenu, changes } }',
  })
  choices!: Record<string, unknown>;
}

export class MegaMenuAssignedPagesBody {
  @ApiProperty({ description: 'The settings version.' }) version!: number;
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      '{ target, kind, menuId | null, includeSubcategories, includeProducts, status (live, ' +
      'not-live, missing, unknown), title | null, path | null }. A named target that is absent ' +
      'follows the default menu.',
  })
  items!: Record<string, unknown>[];
}

/**
 * Which mega menu the pages of the buyer site show, for admins (design v4, sections 8 and 9): the
 * switch, the default menu and the menu of a page. Every change acts at once and needs
 * `storefront.mega-menu.publish` (protected). Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/mega-menu-settings')
export class AdminMegaMenuSettingsController {
  readonly #logger = new Logger('AdminMegaMenuSettingsController');

  constructor(
    private readonly view: ViewStorefrontMegaMenuSettings,
    private readonly save: SaveStorefrontMegaMenuSettings,
    private readonly pages: ListStorefrontMegaMenuPages,
    private readonly savePages: SaveStorefrontMegaMenuPages,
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

  @Get()
  @ApiOperation({
    summary: 'The mega menu switch, default menu and published menus (admin)',
    description: 'Needs storefront.mega-menu.read.',
  })
  @ApiOkResponse({ type: MegaMenuSettingsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-mega-menu-settings-route',
      context,
      await this.view.execute(context, undefined),
    );
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch the mega menu on or off and choose the default menu (platform admin)',
    description:
      'Needs storefront.mega-menu.publish (protected). Switching on needs a published default ' +
      'menu (validation.failed on defaultMenuId: required, not-found, not-published). Switching ' +
      "off keeps every menu and every page's choice. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: MegaMenuSettingsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: CONFLICT })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuSettingsRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'enabled', 'defaultMenuId']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.save-mega-menu-settings-route',
      context,
      await this.save.execute(context, body),
    );
  }

  @Get('pages')
  @ApiOperation({
    summary: 'The pages a mega menu is given, or the choice of named pages (admin)',
    description:
      'Needs storefront.mega-menu.read. Exactly one of `menuId` (a menu, or `none`: the pages ' +
      'with no mega menu) and `targets` (≤100 refs, comma-separated).',
  })
  @ApiQuery({ name: 'menuId', required: false })
  @ApiQuery({ name: 'targets', required: false })
  @ApiOkResponse({ type: MegaMenuAssignedPagesBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(DENIED)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.mega-menu-not-found' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async listPages(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.list-mega-menu-pages-route',
      context,
      await this.pages.execute(context, { ...request.query }),
    );
  }

  @Put('pages')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Give pages a mega menu, none, or the default again (platform admin)',
    description:
      'Needs storefront.mega-menu.publish (protected). All changes or none; it acts at once. A ' +
      'page has one choice, so giving it to a menu takes it from another. Audited per page.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: MegaMenuAssignedPagesBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({
    ...ERROR,
    description: `${CONFLICT}, or storefront.mega-menu-pages-full (50 for a menu)`,
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async putPages(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: MegaMenuPagesRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'changes']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.save-mega-menu-pages-route',
      context,
      await this.savePages.execute(context, body),
    );
  }
}
