import { ServiceAreaArchiveCheck } from '../application/use-cases/service-area-archive-check.use-case';
import type { SellerMoveSummary } from '../application/use-cases/service-area-archive-check.use-case';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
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
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequiresStepUp, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ServiceAreaArchiveUseCase } from '../application/use-cases/service-area-archive.use-case';
import { ServiceAreaCheck } from '../application/use-cases/service-area-check.use-case';
import { ServiceAreaCreateUseCase } from '../application/use-cases/service-area-create.use-case';
import {
  ServiceAreaEditUseCase,
  type ServiceAreaEditFailure,
} from '../application/use-cases/service-area-edit.use-case';
import { ServiceAreaRead } from '../application/use-cases/service-area-read.use-case';
import { errorOf, fail } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';
import {
  ServiceAreaArchiveRequest,
  ServiceAreaArchiveCheckBody,
  ServiceAreaCheckBody,
  ServiceAreaCheckRequest,
  ServiceAreaCreateRequest,
  ServiceAreaEditRequest,
  ServiceAreaFormBody,
  ServiceAreaSavedBody,
} from './service-area-editor.dto';

const STEP_UP_FORBIDDEN =
  'request.csrf, access.denied (also an acting-as session), second-factor.required or ' +
  'second-factor.enrolment-required (details.actionKey)';
const SAVE_CONFLICT =
  'service-area.code-taken, conflict.stale, service-area.postcodes-refused (details.problems), ' +
  'service-area.reason-required (details.moveCount: the save moves sellers and has no note) or ' +
  'service-area.outline-too-large (details.points, details.postalAreas)';

/** The moves of a check, copied into plain arrays for the response. */
function movesView(sellers: SellerMoveSummary): ServiceAreaArchiveCheckBody['sellers'] {
  return {
    moveCount: sellers.moveCount,
    moves: sellers.moves.map((move) => ({ ...move })),
    unplacedCount: sellers.unplacedCount,
    unplaced: sellers.unplaced.map((seller) => ({ ...seller })),
  };
}

/** The HTTP answer of a refused check or save: codes, entries and counts, never a name. */
function failureOf(
  error: AccessDenied | ServiceAreaEditFailure,
  response: Response,
): HttpException {
  switch (error.code) {
    case 'second-factor.required':
    case 'second-factor.enrolment-required':
      return fail(403, error.code, { actionKey: error.actionKey });
    case 'service-area.code-taken':
      return fail(409, error.code);
    case 'service-area.postcodes-refused':
      return fail(409, error.code, { problems: error.problems });
    case 'service-area.reason-required':
      return fail(409, error.code, { moveCount: error.moveCount });
    case 'service-area.outline-too-large':
      return fail(409, error.code, { points: error.points, postalAreas: error.postalAreas });
    default:
      return errorOf(error, response);
  }
}

function requireJson(request: Request): void {
  if (request.is('application/json') !== 'application/json') {
    throw fail(415, 'request.body-unsupported');
  }
}

/**
 * Add, edit and archive a service area over HTTP (ADR-0060 phase 3), beside the switches. A thin
 * adapter: the `CallContext` comes from `@Call()` and the admin session cookie of the request's
 * Market; the use cases check `sellers.seller.view` (the form read) and the protected
 * `sellers.service-area.manage` (check and saves); a save also needs a fresh two-step proof
 * (`sellers.service-area.save`). Every response is `no-store`.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/service-areas')
export class ServiceAreaEditorController {
  constructor(
    private readonly read: ServiceAreaRead,
    private readonly check: ServiceAreaCheck,
    private readonly create: ServiceAreaCreateUseCase,
    private readonly edit: ServiceAreaEditUseCase,
    private readonly archive: ServiceAreaArchiveUseCase,
    private readonly archiveCheck: ServiceAreaArchiveCheck,
  ) {}

  @Get(':code/form')
  @ApiOperation({
    summary: 'One service area as the edit form loads it (admin)',
    description:
      'An area that is not archived: English name, region, postcode entries, version, seller ' +
      "count, the Market's regions, the fleets that serve it and the city fleets it may list. " +
      'Needs sellers.seller.view.',
  })
  @ApiParam({ name: 'code', description: 'The area code.' })
  @ApiOkResponse({ type: ServiceAreaFormBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async getForm(
    @Call() context: CallContext,
    @Param('code') code: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ServiceAreaFormBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, { code });
    if (!result.ok) throw failureOf(result.error, response);
    return {
      ...result.value,
      postcodes: [...result.value.postcodes],
      regions: [...result.value.regions],
      fleets: [...result.value.fleets],
      fleetOptions: result.value.fleetOptions.map((fleet) => ({ ...fleet })),
    };
  }

  @Post('check')
  @HttpCode(200)
  @ApiOperation({
    summary: "Check an area form's postcodes and preview its outline (admin)",
    description:
      "Writes nothing. Checks each entry against the Market's postcode pattern, the region's " +
      'ranges and every other area; lists the sellers the save would move in or out (their ' +
      'stored area follows their postcode, ADR-0060 decision 7; the save then needs a note); ' +
      'builds the outline from the bundled postal-area file. Needs the protected ' +
      'sellers.service-area.manage; refused in an acting-as session.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ServiceAreaCheckRequest })
  @ApiOkResponse({ type: ServiceAreaCheckBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'request.csrf or access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  async postCheck(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ServiceAreaCheckBody> {
    response.setHeader('Cache-Control', 'no-store');
    requireJson(request);
    const result = await this.check.execute(context, { body });
    if (!result.ok) throw failureOf(result.error, response);
    const { outline } = result.value;
    return {
      ...result.value,
      entries: [...result.value.entries],
      problems: result.value.problems.map((problem) => ({ ...problem })),
      sellers: movesView(result.value.sellers),
      outline:
        outline === null
          ? null
          : {
              ...outline,
              boundary: outline.boundary as unknown as Record<string, unknown>,
              source: { ...outline.source },
            },
    };
  }

  @Post()
  @HttpCode(201)
  @RequiresStepUp('sellers.service-area.save')
  @ApiOperation({
    summary: 'Add a service area (admin)',
    description:
      'Needs the protected sellers.service-area.manage and a fresh two-step proof of this admin ' +
      '(sellers.service-area.save); refused in an acting-as session. The area starts with seller ' +
      'sign-up and delivery off; its outline is built from the bundled postal-area file. The code ' +
      'is fixed for ever and never reused, even after an archive.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ServiceAreaCreateRequest })
  @ApiCreatedResponse({ type: ServiceAreaSavedBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: STEP_UP_FORBIDDEN })
  @ApiConflictResponse({ type: SellersErrorBody, description: SAVE_CONFLICT })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  async postArea(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ServiceAreaSavedBody> {
    response.setHeader('Cache-Control', 'no-store');
    requireJson(request);
    const result = await this.create.execute(context, { body });
    if (!result.ok) throw failureOf(result.error, response);
    return { ...result.value };
  }

  @Put(':code')
  @HttpCode(200)
  @RequiresStepUp('sellers.service-area.save')
  @ApiOperation({
    summary: "Edit a service area's name, region and postcodes (admin)",
    description:
      'Same rule and two-step proof as adding. A stale expectedVersion is 409 conflict.stale; ' +
      'nothing different changes nothing. Dropping a postcode of an area that holds sellers is ' +
      'refused until sellers follow their postcode (ADR-0060 phase 4). The outline is rebuilt ' +
      'when the postcodes change.',
  })
  @ApiParam({ name: 'code', description: 'The area code.' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ServiceAreaEditRequest })
  @ApiOkResponse({ type: ServiceAreaSavedBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: STEP_UP_FORBIDDEN })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiConflictResponse({ type: SellersErrorBody, description: SAVE_CONFLICT })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  async putArea(
    @Call() context: CallContext,
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ServiceAreaSavedBody> {
    response.setHeader('Cache-Control', 'no-store');
    requireJson(request);
    const result = await this.edit.execute(context, { code, body });
    if (!result.ok) throw failureOf(result.error, response);
    return { ...result.value };
  }

  @Get(':code/archive-check')
  @ApiOperation({
    summary: 'The sellers archiving a service area would move (admin)',
    description:
      'Writes nothing. The sellers of the area move to no area when it is archived; those whose ' +
      'postcode is not known yet keep it (listed apart). Needs the protected ' +
      'sellers.service-area.manage; refused in an acting-as session.',
  })
  @ApiParam({ name: 'code', description: 'The area code.' })
  @ApiOkResponse({ type: ServiceAreaArchiveCheckBody })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async getArchiveCheck(
    @Call() context: CallContext,
    @Param('code') code: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ServiceAreaArchiveCheckBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.archiveCheck.execute(context, { code });
    if (!result.ok) throw failureOf(result.error, response);
    return { ...result.value, sellers: movesView(result.value.sellers) };
  }

  @Post(':code/archive')
  @HttpCode(200)
  @RequiresStepUp('sellers.service-area.save')
  @ApiOperation({
    summary: 'Archive a service area (admin)',
    description:
      'Same rule and two-step proof as adding. Both switches go off, the postcodes are freed, the ' +
      "code stays reserved. The area's sellers move to no area (ADR-0060 decision 7); when it " +
      'moves sellers the body needs a note (the reason).',
  })
  @ApiParam({ name: 'code', description: 'The area code.' })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ServiceAreaArchiveRequest })
  @ApiOkResponse({ type: ServiceAreaSavedBody })
  @ApiBadRequestResponse({ type: SellersErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: SellersErrorBody, description: 'session.invalid' })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: STEP_UP_FORBIDDEN })
  @ApiNotFoundResponse({ type: SellersErrorBody, description: 'service-area.not-found' })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'conflict.stale or service-area.reason-required (details.moveCount)',
  })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  @ApiUnsupportedMediaTypeResponse({ type: SellersErrorBody, description: 'Not application/json' })
  async postArchive(
    @Call() context: CallContext,
    @Param('code') code: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<ServiceAreaSavedBody> {
    response.setHeader('Cache-Control', 'no-store');
    requireJson(request);
    const result = await this.archive.execute(context, { code, body });
    if (!result.ok) throw failureOf(result.error, response);
    return { ...result.value };
  }
}
