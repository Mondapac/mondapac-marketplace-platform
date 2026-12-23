import { Body, Controller, Get, HttpCode, Logger, Post, Put, Req, Res } from '@nestjs/common';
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
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type {
  PopupSettingsFailure,
  PopupSettingsView,
} from '../application/popup-settings/popup-settings-flow';
import { SaveStorefrontPopupSettings } from '../application/use-cases/save-popup-settings.use-case';
import { TurnStorefrontPopupsOff } from '../application/use-cases/turn-popups-off.use-case';
import { TurnStorefrontPopupsOn } from '../application/use-cases/turn-popups-on.use-case';
import { ViewStorefrontPopupSettings } from '../application/use-cases/view-popup-settings.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const CONFLICT = {
  ...ERROR,
  description: 'storefront.conflict (another admin changed them first)',
};
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAVAILABLE = { ...ERROR, description: 'access.unavailable' };

export class PopupSettingsBody {
  @ApiProperty({ description: '0 before the first change; send it back as `expectedVersion`.' })
  version!: number;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) changedAt!: string | null;
  @ApiProperty({ description: 'Whether the buyer site shows popups at all.' }) enabled!: boolean;
  @ApiProperty({ description: 'Days without any popup after a buyer closes one, 0 to 30.' })
  restDays!: number;
  @ApiProperty({ description: 'Popups wait while the cart has items.' }) holdWithCart!: boolean;
}

export class TurnPopupsOnRequest {
  @ApiProperty({ description: 'The version the screen was loaded from; 0 before the first one.' })
  expectedVersion!: number;
}

export class SavePopupSettingsRequest extends TurnPopupsOnRequest {
  @ApiProperty({ minimum: 0, maximum: 30 }) restDays!: number;
  @ApiProperty() holdWithCart!: boolean;
}

const bodyOf = (view: PopupSettingsView): PopupSettingsBody => ({
  ...view,
  changedAt: view.changedAt?.toString() ?? null,
});

/**
 * The popup settings of the Market (Popups › Settings), read and changed by an admin. The switch has
 * its own two routes because each needs another key. Thin adapters: each use case does its work
 * behind its gate. Every answer is `no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/popup-settings')
export class AdminPopupSettingsController {
  readonly #logger = new Logger('AdminPopupSettingsController');

  constructor(
    private readonly view: ViewStorefrontPopupSettings,
    private readonly save: SaveStorefrontPopupSettings,
    private readonly on: TurnStorefrontPopupsOn,
    private readonly off: TurnStorefrontPopupsOff,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The popup settings (admin)',
    description: 'Needs storefront.popup.read.',
  })
  @ApiOkResponse({ type: PopupSettingsBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.#answer(
      'storefront.view-popup-settings-route',
      context,
      await this.view.execute(context, undefined),
    );
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the rest after a close and the cart rule (admin)',
    description:
      'Needs storefront.popup.approve. There is no draft: buyers get it within a minute. Audited. ' +
      'The switch is not part of it.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: PopupSettingsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: SavePopupSettingsRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'expectedVersion',
      'restDays',
      'holdWithCart',
    ]);
    if (invalid !== null) throw invalid;
    return this.#answer(
      'storefront.save-popup-settings-route',
      context,
      await this.save.execute(context, requestBody),
    );
  }

  @Post('turn-on')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Show popups on the buyer site again (admin)',
    description: 'Needs storefront.popup.approve. Takes effect within a minute. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: PopupSettingsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async turnOn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: TurnPopupsOnRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    return this.#answer(
      'storefront.turn-popups-on-route',
      context,
      await this.on.execute(context, requestBody),
    );
  }

  @Post('turn-off')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Stop every popup on the buyer site (admin)',
    description:
      'Needs storefront.popup.pause. Takes an empty object and no version: a stop is never refused ' +
      'because another admin saved. Takes effect within a minute; the popups do not change. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: PopupSettingsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async turnOff(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() requestBody: Record<string, never>,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, []);
    if (invalid !== null) throw invalid;
    return this.#answer(
      'storefront.turn-popups-off-route',
      context,
      await this.off.execute(context, undefined),
    );
  }

  #answer(
    msg: string,
    context: CallContext,
    result: Result<
      PopupSettingsView,
      PopupSettingsFailure | ({ readonly code: string } & Record<string, unknown>)
    >,
  ): PopupSettingsBody {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return bodyOf(result.value);
  }
}
