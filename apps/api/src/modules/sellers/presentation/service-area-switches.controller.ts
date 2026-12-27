import { Body, Controller, Get, HttpCode, Param, Put, Query, Req, Res } from '@nestjs/common';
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
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ServiceAreaHistory } from '../application/use-cases/service-area-history.use-case';
import { ServiceAreaSwitchUseCase } from '../application/use-cases/service-area-switch.use-case';
import { ServiceAreaSwitchesView } from '../application/use-cases/service-area-switches-view.use-case';
import { errorOf, fail } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';
import {
  ServiceAreaHistoryBody,
  ServiceAreaSwitchedBody,
  ServiceAreaSwitchesBody,
  ServiceAreaSwitchRequest,
} from './service-area-switches.dto';

const STEP_UP_FORBIDDEN =
  'request.csrf, access.denied (also an acting-as session), second-factor.required or ' +
  'second-factor.enrolment-required (details.actionKey)';

/**
 * The switches and the History of the admin Service areas page over HTTP (ADR-0060 phase 2). A
 * thin adapter: the `CallContext` comes from `@Call()` and the admin session cookie of the
 * request's Market; the use cases check `sellers.seller.view` (reads) and the protected
 * `sellers.service-area.manage` (the switch). Every response is `no-store`.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/service-areas')
export class ServiceAreaSwitchesController {
  constructor(
    private readonly view: ServiceAreaSwitchesView,
    private readonly switchArea: ServiceAreaSwitchUseCase,
    private readonly history: ServiceAreaHistory,
  ) {}

  @Get('switches')
  @ApiOperation({
    summary: 'The service areas with their switches and counts (admin)',
    description:
      'Every area of the Market that is not archived, as the store holds it now: both switches, ' +
      'its version, postcode entries, how many postcodes and sellers it holds, how many people are ' +
      'on the waiting list of closed areas (numbers only), and whether the caller holds ' +
      'sellers.service-area.manage. Needs sellers.seller.view.',
  })
  @ApiOkResponse({ type: ServiceAreaSwitchesBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async getSwitches(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ServiceAreaSwitchesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, undefined);
    if (!result.ok) throw errorOf(result.error, response);
    return {
      canManage: result.value.canManage,
      regions: [...result.value.regions],
      fleets: result.value.fleets.map((fleet) => ({ ...fleet })),
      areas: result.value.areas.map((area) => ({ ...area, postcodes: [...area.postcodes] })),
      waitingOutside: {
        count: result.value.waitingOutside.count,
        postcodes: result.value.waitingOutside.postcodes.map((row) => ({ ...row })),
      },
    };
  }

  @Get('history')
  @ApiOperation({
    summary: 'The newest changes of the service areas (admin)',
    description:
      'Newest first, at most 50, of every area or of the one `area` names: what changed, before ' +
      'and after, when and by whom. Needs sellers.seller.view.',
  })
  @ApiQuery({ name: 'area', required: false, description: 'An area code.' })
  @ApiOkResponse({ type: ServiceAreaHistoryBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async getHistory(
    @Call() context: CallContext,
    @Query('area') area: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ServiceAreaHistoryBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.history.execute(context, area === undefined ? {} : { area });
    if (!result.ok) throw errorOf(result.error, response);
    return {
      entries: result.value.map((entry) => ({
        ...entry,
        before: entry.before === null ? null : { ...entry.before },
        after: { ...entry.after },
        changedAt: entry.changedAt.toString(),
      })),
    };
  }

  @Put(':code/switch')
  @HttpCode(200)
  @RequiresStepUp('sellers.service-area.switch')
  @ApiOperation({
    summary: "Switch an area's seller sign-up or delivery (admin)",
    description:
      'Needs the protected sellers.service-area.manage and a fresh two-step proof of this admin ' +
      '(`POST identity/admin/step-up/verify` for sellers.service-area.switch; without it 403 ' +
      'second-factor.required with details.actionKey); refused in an acting-as session. Every ' +
      'process sees the change at its next question; placed orders keep their area. A stale ' +
      'expectedVersion is 409 conflict.stale; a value already held changes nothing.',
  })
  @ApiParam({ name: 'code', description: 'The area code.' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ServiceAreaSwitchRequest })
  @ApiOkResponse({ type: ServiceAreaSwitchedBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: STEP_UP_FORBIDDEN })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiConflictResponse({ type: SellersErrorBody, description: 'conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  async putSwitch(
    @Call() context: CallContext,
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ServiceAreaSwitchedBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    const result = await this.switchArea.execute(context, { code, body });
    if (!result.ok) {
      const error = result.error;
      if (
        error.code === 'second-factor.required' ||
        error.code === 'second-factor.enrolment-required'
      ) {
        throw fail(403, error.code, { actionKey: error.actionKey });
      }
      throw errorOf(error as Exclude<typeof error, { readonly actionKey: string }>, response);
    }
    return { ...result.value };
  }
}
