import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelProgramChange } from '../application/use-cases/cancel-program-change.use-case';
import { ListProgramVersions } from '../application/use-cases/list-program-versions.use-case';
import { PreviewProgram } from '../application/use-cases/preview-program.use-case';
import { PublishProgram } from '../application/use-cases/publish-program.use-case';
import { RenameProgram } from '../application/use-cases/rename-program.use-case';
import { SwitchRedemption } from '../application/use-cases/switch-redemption.use-case';
import { ViewProgram } from '../application/use-cases/view-program.use-case';
import {
  CancelProgramChangeRequest,
  ProgramBody,
  ProgramDraftRequest,
  ProgramHistoryBody,
  ProgramNameBody,
  ProgramPreviewBody,
  ProgramVersionBody,
  PublishProgramRequest,
  RedemptionSwitchBody,
  RenameProgramRequest,
  SwitchRedemptionRequest,
  programBody,
  programHistoryBody,
  programNameBody,
  programPreviewBody,
  programVersionBody,
  redemptionSwitchBody,
} from './admin-program.dto';
import { closed, closedBody, settle } from './http-answers';

const ERROR = { type: Object };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const DENIED = { ...ERROR, description: 'access.denied' };
const WRITE_DENIED = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_DENIED = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
    'second-factor.enrolment-required',
};
const UNAVAILABLE = {
  ...ERROR,
  description: 'loyalty.unavailable: no points program in the Market, or plans cannot be read',
};
const CSRF = { name: CSRF_HEADER, required: true, description: 'Required on every unsafe route.' };
const NO_STORE = ['Cache-Control', 'no-store'] as const;
const DRAFT = ['rates', 'rewards', 'expiryMonths', 'activities'];

/**
 * The points program for admins (marketing plan PR 6.2): rates, rewards and the life of points as
 * published versions, the change that waits to start, and the name of the points.
 */
@ApiTags('loyalty')
@RoutePopulation('admin')
@ReadsSession()
@Controller('loyalty/admin/program')
export class AdminProgramController {
  readonly #logger = new Logger('AdminProgramController');

  constructor(
    private readonly view: ViewProgram,
    private readonly versions: ListProgramVersions,
    private readonly preview: PreviewProgram,
    private readonly publish: PublishProgram,
    private readonly cancel: CancelProgramChange,
    private readonly rename: RenameProgram,
    private readonly redemption: SwitchRedemption,
  ) {}

  @Get()
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The points program in force and the change that waits (admin)',
    description: 'Needs loyalty.program.view.',
  })
  @ApiOkResponse({ type: ProgramBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async current(@Call() context: CallContext) {
    const result = await this.view.execute(context, undefined);
    return programBody(settle(this.#logger, 'loyalty.program-route', context, result));
  }

  @Get('versions')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The published versions of the points program, the newest first (admin)',
    description: 'Needs loyalty.program.view. 20 at a time; `before` is the `next` of a page.',
  })
  @ApiQuery({ name: 'before', required: false })
  @ApiOkResponse({ type: ProgramHistoryBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(DENIED)
  async history(@Call() context: CallContext, @Query() query: Record<string, unknown>) {
    const result = await this.versions.execute(context, closed(query, ['before']));
    return programHistoryBody(
      settle(this.#logger, 'loyalty.program-versions-route', context, result),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'The cost of a draft and what it takes away from buyers (admin)',
    description:
      'Needs loyalty.program.publish. Saves nothing. Answers what stops the draft (`fields`) ' +
      'instead of refusing it.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: ProgramDraftRequest })
  @ApiOkResponse({ type: ProgramPreviewBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async check(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const result = await this.preview.execute(context, closedBody(request, body, DRAFT));
    return programPreviewBody(
      settle(this.#logger, 'loyalty.program-preview-route', context, result),
    );
  }

  @Post('publish')
  @HttpCode(200)
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Publish the points program as its next version (admin)',
    description:
      'Needs loyalty.program.publish and a fresh two-step code; refused in an acting-as session. ' +
      'A change that takes something away from buyers starts `noticeDays` later or more; one that takes ' +
      'missions away starts with a month. The same program again changes nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PublishProgramRequest })
  @ApiOkResponse({ type: ProgramVersionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'loyalty.program-changed (read it again), loyalty.change-scheduled (cancel it first) or ' +
      'loyalty.name-missing',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async publishNext(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, [...DRAFT, 'startsOn', 'expectedVersion']);
    const result = await this.publish.execute(context, input);
    return programVersionBody(
      settle(this.#logger, 'loyalty.program-publish-route', context, result),
    );
  }

  @Post('cancel')
  @HttpCode(200)
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Take back the change that waits to start (admin)',
    description:
      'Needs loyalty.program.publish and a fresh two-step code; refused in an acting-as session. ' +
      'Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CancelProgramChangeRequest })
  @ApiOkResponse({ type: ProgramVersionBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'loyalty.not-scheduled' })
  async cancelChange(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const result = await this.cancel.execute(context, closedBody(request, body, ['version']));
    return programVersionBody(
      settle(this.#logger, 'loyalty.program-cancel-route', context, result),
    );
  }

  @Put('name')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Name the points (admin)',
    description:
      'Needs loyalty.program.publish; refused in an acting-as session. Buyers see it at once. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: RenameProgramRequest })
  @ApiOkResponse({ type: ProgramNameBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'loyalty.program-changed: read it again' })
  async setName(@Call() context: CallContext, @Req() request: Request, @Body() body: unknown) {
    const input = closedBody(request, body, ['name', 'expectedVersion']);
    const result = await this.rename.execute(context, input);
    return programNameBody(settle(this.#logger, 'loyalty.program-name-route', context, result));
  }

  @Put('redemption')
  @Header(...NO_STORE)
  @ApiOperation({
    summary: 'Stop buyers from turning points into rewards, or let them again (admin)',
    description:
      'Needs loyalty.program.publish; refused in an acting-as session. A stop holds at once and ' +
      'asks for no code; starting again needs a fresh two-step code. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: SwitchRedemptionRequest })
  @ApiOkResponse({ type: RedemptionSwitchBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_DENIED)
  @ApiConflictResponse({ ...ERROR, description: 'loyalty.program-changed: read it again' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async switchRedemption(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ) {
    const input = closedBody(request, body, ['on', 'expectedVersion']);
    const result = await this.redemption.execute(context, input);
    return redemptionSwitchBody(
      settle(this.#logger, 'loyalty.redemption-switch-route', context, result),
    );
  }
}
