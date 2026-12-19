import { Body, Controller, Get, HttpCode, Logger, Put, Query, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import {
  changeHistoryBody,
  changeHistoryInputOf,
  lastChangedBody,
} from '../../../platform/audit/change-trail';
import { ChangeHistoryDto } from '../../../platform/audit/change-trail.dto';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SetSellerAssistantSettings } from '../application/use-cases/set-seller-assistant-settings.use-case';
import { ViewSellerAssistantSettingsHistory } from '../application/use-cases/view-seller-assistant-settings-history.use-case';
import { ViewSellerAssistantSettings } from '../application/use-cases/view-seller-assistant-settings.use-case';
import { SELLER_SETTING_FIELDS } from '../domain/seller-assistant-settings';
import { closedBody, closedObject, refusal } from './http-answers';
import {
  SellerAssistantSettingsBody,
  SetSellerAssistantSettingsRequest,
} from './seller-assistant.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };

/**
 * The Market's seller assistant settings (the "Seller assistant" card under Settings › AI; seller
 * assistant design section 13). Who may use it and how much is the memberships module's
 * `assistant.seller` entitlement (Membership plans page), not these settings. Thin adapters; every
 * answer is `Cache-Control: no-store`.
 */
@ApiTags('assistant')
@RoutePopulation('admin')
@ReadsSession()
@Controller('assistant/admin/seller-settings')
export class AdminSellerAssistantSettingsController {
  readonly #logger = new Logger('AdminSellerAssistantSettingsController');

  constructor(
    private readonly view: ViewSellerAssistantSettings,
    private readonly set: SetSellerAssistantSettings,
    private readonly history: ViewSellerAssistantSettingsHistory,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The seller assistant settings (admin)',
    description:
      'Needs assistant.settings.view. Version 0 is the built-in defaults (assistant off). ' +
      'lastChanged says who changed them last and when (null while the defaults are in force).',
  })
  @ApiOkResponse({ type: SellerAssistantSettingsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.log(
      'assistant.view-seller-assistant-settings-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value, lastChanged: lastChangedBody(result.value.lastChanged) };
  }

  @Get('history')
  @ApiOperation({
    summary: 'The changes of the seller assistant settings (admin)',
    description:
      'Needs assistant.settings.view. Newest first: when, who (a display name) and the names of ' +
      'the fields that changed with their values before and after (changes). Paged with after and limit (1 to 50, default ' +
      '20).',
  })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: ChangeHistoryDto })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async changes(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.history.execute(context, changeHistoryInputOf(query));
    this.log(
      'assistant.view-seller-assistant-settings-history-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return changeHistoryBody(result.value);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Replace the seller assistant settings (admin)',
    description:
      'Needs assistant.settings.manage (protected). Every field is required. expectedVersion is ' +
      'the version the screen read; another current version answers assistant.conflict. The same ' +
      'settings again change nothing. Every change is a new version in an insert-only history and ' +
      'an audit row. Switching the assistant off needs reason (1 to 500 characters, kept on the ' +
      'version) and, when nothing else changes, no two-step code; every other change needs a ' +
      'fresh two-step proof of this admin (`POST identity/admin/step-up/verify` for ' +
      'assistant.seller-settings.change; without it 403 second-factor.required with ' +
      'details.actionKey).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SetSellerAssistantSettingsRequest })
  @ApiOkResponse({ type: SellerAssistantSettingsBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({
    ...ERROR,
    description:
      'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
      'second-factor.enrolment-required',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'assistant.conflict (another admin saved first; details.lastChanged)',
  })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['expectedVersion', 'settings', 'reason']);
    if (invalid !== null) throw invalid;
    const { settings, expectedVersion, reason } = requestBody as {
      settings?: unknown;
      expectedVersion?: unknown;
      reason?: unknown;
    };
    const invalidSettings = closedObject(settings, SELLER_SETTING_FIELDS, 'settings');
    if (invalidSettings !== null) throw invalidSettings;
    const result = await this.set.execute(context, { settings, expectedVersion, reason });
    this.log(
      'assistant.set-seller-assistant-settings-route',
      context,
      result.ok ? 'set' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { ...result.value, lastChanged: lastChangedBody(result.value.lastChanged) };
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
