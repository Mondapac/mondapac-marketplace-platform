import { Body, Controller, Get, HttpCode, Logger, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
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
import { SaveStorefrontSearchSettings } from '../application/use-cases/save-search-settings.use-case';
import {
  ViewStorefrontSearchSettings,
  type SearchSettingsAdminView,
} from '../application/use-cases/view-search-settings.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const VIEW =
  '{ version, changedAt, document: { popular }, blockedFields, categories: [{ id, parentId, name, ' +
  'inMenu }] or null, limits }. `blockedFields` names the words that hold a blocked word (a warning).';

export class SaveSearchSettingsRequest {
  @ApiProperty({ description: 'The version the screen was loaded from; 0 before the first one.' })
  expectedVersion!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      '{ popular: [0-12] }, each `{ kind: "word", text }` (2 to 40 characters) or ' +
      '`{ kind: "category", id }`. The same word (letter case aside) or category twice is a ' +
      '`duplicate`.',
  })
  document!: Record<string, unknown>;
}

const bodyOf = (view: SearchSettingsAdminView) => ({
  ...view,
  changedAt: view.changedAt?.toString() ?? null,
});

/**
 * The site search settings (Settings › Storefront › Site search), read and changed by an admin. Thin
 * adapters: each use case does its work behind its gate. Every answer is `no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/search-settings')
export class AdminSearchSettingsController {
  readonly #logger = new Logger('AdminSearchSettingsController');

  constructor(
    private readonly view: ViewStorefrontSearchSettings,
    private readonly save: SaveStorefrontSearchSettings,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The site search settings (admin)',
    description: 'Needs storefront.search-settings.view.',
  })
  @ApiOkResponse({ description: VIEW })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    this.#log(
      'storefront.view-search-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return bodyOf(result.value);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the site search settings (admin)',
    description:
      'Needs storefront.search-settings.manage. Saves the whole document; there is no draft, buyers ' +
      'see it at once. Audited. A stale `expectedVersion` is a conflict.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ description: VIEW })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse({ ...ERROR, description: 'storefront.conflict (another admin saved first)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: SaveSearchSettingsRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['expectedVersion', 'document']);
    if (invalid !== null) throw invalid;
    const result = await this.save.execute(context, requestBody);
    this.#log(
      'storefront.save-search-settings-route',
      context,
      result.ok ? 'saved' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return bodyOf(result.value);
  }

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
