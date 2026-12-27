import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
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
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import type { AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CancelPlanSchedule } from '../application/use-cases/cancel-plan-schedule.use-case';
import { ChangeProgramStatus } from '../application/use-cases/change-program-status.use-case';
import { CheckPlanPublish } from '../application/use-cases/check-plan-publish.use-case';
import { ComparePlanVersions } from '../application/use-cases/compare-plan-versions.use-case';
import { EstimatePlan } from '../application/use-cases/estimate-plan.use-case';
import { ListPlanVersions } from '../application/use-cases/list-plan-versions.use-case';
import { PublishPlan } from '../application/use-cases/publish-plan.use-case';
import { RestorePlanVersion } from '../application/use-cases/restore-plan-version.use-case';
import type { MembershipsFailure } from '../application/use-cases/view-program.use-case';
import { closedBody, closedQuery, refusal } from './http-answers';
import { BuilderPlanBody, builderPlanBody } from './plan-builder.dto';
import {
  CancelScheduleRequest,
  ChangeProgramStatusRequest,
  CompareVersionsBody,
  compareVersionsBody,
  EstimateBody,
  estimateBody,
  EstimatePlanRequest,
  PlanVersionsBody,
  planVersionsBody,
  ProgramStatusBody,
  programStatusBody,
  PublishCheckBody,
  publishCheckBody,
  PublishPlanBody,
  publishPlanBody,
  PublishPlanRequest,
  RestoreVersionRequest,
} from './plan-publishing.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied' };
const WRITE_FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const CODE_FORBIDDEN = {
  ...ERROR,
  description:
    'access.denied, request.csrf, or second-factor.required / second-factor.enrolment-required ' +
    '(details.actionKey memberships.plan.change)',
};
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const NOT_FOUND = { ...ERROR, description: 'memberships.not-found' };
const MANAGE =
  ' Needs the protected memberships.plan.manage; refused in an acting-as session. Audited.';
const CODE = ' Spends a fresh two-step code (memberships.plan.change).';

/**
 * Publishing plans (ADR-0063; build PR 0.4): what a publish would change, publishing now or at a set
 * time, the versions of a plan, going back to one as a draft, the estimate, and turning a program on
 * or off. Admin only.
 */
@ApiTags('memberships')
@RoutePopulation('admin')
@ReadsSession()
@Controller('memberships/admin')
export class AdminPlanPublishingController {
  readonly #logger = new Logger('AdminPlanPublishingController');

  constructor(
    private readonly check: CheckPlanPublish,
    private readonly publish: PublishPlan,
    private readonly cancel: CancelPlanSchedule,
    private readonly list: ListPlanVersions,
    private readonly compare: ComparePlanVersions,
    private readonly restore: RestorePlanVersion,
    private readonly estimate: EstimatePlan,
    private readonly changeStatus: ChangeProgramStatus,
  ) {}

  /** The value of a use case, never cached; its refusal as the HTTP error. */
  private answer<T>(
    context: CallContext,
    response: Response,
    result: Result<T, MembershipsFailure | AccessDenied>,
  ): T {
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get('plans/:planId/publish-check')
  @ApiOperation({
    summary: 'What publishing the draft of a plan would change (admin)',
    description:
      'Needs memberships.plan.view. The changes from the live version, the conflicts, who is on the ' +
      'plan, and the earliest start of a change that is worse for them.',
  })
  @ApiParam({ name: 'planId' })
  @ApiOkResponse({ type: PublishCheckBody })
  @ApiBadRequestResponse({ ...INVALID, description: 'validation.failed (also: no draft)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async publishCheck(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return publishCheckBody(
      this.answer(context, response, await this.check.execute(context, { planId })),
    );
  }

  @Post('plans/:planId/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the draft of a plan, now or at a set time (admin)',
    description:
      'draftVersion is the draft.version the admin reviewed; a draft saved since is 409 ' +
      'memberships.conflict. With endsAt the version before goes back up then. A change that is worse ' +
      'for members starts the days of notice (`noticeDays` of the check) ahead at the earliest ' +
      "(startsAt: notice). Times are in the program's zone." +
      CODE +
      MANAGE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: PublishPlanRequest })
  @ApiOkResponse({ type: PublishPlanBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description:
      'memberships.conflict, memberships.schedule-open (cancel it first) or ' +
      'memberships.plan-conflicts (details.conflicts)',
  })
  async publishPlan(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, [
      'draftVersion',
      'startsAt',
      'endsAt',
      'reason',
      'applyNowToMembers',
    ]);
    if (invalid !== null) throw invalid;
    const { draftVersion, startsAt, endsAt, reason, applyNowToMembers } = body as Record<
      string,
      unknown
    >;
    return publishPlanBody(
      this.answer(
        context,
        response,
        await this.publish.execute(context, {
          planId,
          draftVersion,
          startsAt,
          endsAt,
          reason,
          applyNowToMembers,
        }),
      ),
    );
  }

  @Post('plans/:planId/schedule/cancel')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take back a schedule before its start (admin)',
    description: 'Its version is the draft again, unless the plan has a newer draft.' + MANAGE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: CancelScheduleRequest })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict (it started or closed)' })
  async cancelSchedule(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<void> {
    const invalid = closedBody(request, body, ['scheduleId']);
    if (invalid !== null) throw invalid;
    const { scheduleId } = body as Record<string, unknown>;
    this.answer(context, response, await this.cancel.execute(context, { planId, scheduleId }));
  }

  @Get('plans/:planId/versions')
  @ApiOperation({
    summary: 'The published versions of a plan, newest first (admin)',
    description: 'Needs memberships.plan.view. The newest 50, with the open schedule.',
  })
  @ApiParam({ name: 'planId' })
  @ApiOkResponse({ type: PlanVersionsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async versions(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return planVersionsBody(
      this.answer(context, response, await this.list.execute(context, { planId })),
    );
  }

  @Get('versions/compare')
  @ApiOperation({
    summary: 'What changes from one version of a plan to another (admin)',
    description: 'Needs memberships.plan.view. Two versions of one plan; either may be its draft.',
  })
  @ApiQuery({ name: 'a' })
  @ApiQuery({ name: 'b' })
  @ApiOkResponse({ type: CompareVersionsBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async compareVersions(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const invalid = closedQuery(query, ['a', 'b']);
    if (invalid !== null) throw invalid;
    const { a, b } = query;
    return compareVersionsBody(
      this.answer(context, response, await this.compare.execute(context, { a, b })),
    );
  }

  @Post('versions/:versionId/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Make a published version the draft of its plan (admin)',
    description:
      'Replaces the draft whose draft.version the admin saw (0: none). Nothing goes live before a ' +
      'publish, so no two-step code is asked. Needs the protected memberships.plan.draft; refused in ' +
      'an acting-as session. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'versionId' })
  @ApiBody({ type: RestoreVersionRequest })
  @ApiOkResponse({ type: BuilderPlanBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict' })
  async restoreVersion(
    @Call() context: CallContext,
    @Param('versionId') versionId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['draftVersion']);
    if (invalid !== null) throw invalid;
    const { draftVersion } = body as Record<string, unknown>;
    return builderPlanBody(
      this.answer(
        context,
        response,
        await this.restore.execute(context, { versionId, draftVersion }),
      ),
    );
  }

  @Post('plans/:planId/estimate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What the draft and the live version would bring in a month (admin)',
    description:
      'Needs memberships.plan.view. Worked out from the assumed numbers in the body only; nothing is ' +
      'read from orders and nothing is stored.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: EstimatePlanRequest })
  @ApiOkResponse({ type: EstimateBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  async estimatePlan(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['assumptions']);
    if (invalid !== null) throw invalid;
    const { assumptions } = body as Record<string, unknown>;
    return estimateBody(
      this.answer(context, response, await this.estimate.execute(context, { planId, assumptions })),
    );
  }

  @Post('programs/:programId/status')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn a program on or off (admin)',
    description:
      'On only when everything in the live versions works (409 memberships.plan-conflicts). Off is ' +
      'immediate; members keep what they hold to the end of its period.' +
      CODE +
      MANAGE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'programId' })
  @ApiBody({ type: ChangeProgramStatusRequest })
  @ApiOkResponse({ type: ProgramStatusBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(CODE_FORBIDDEN)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    ...ERROR,
    description: 'memberships.conflict or memberships.plan-conflicts (details.conflicts)',
  })
  async changeProgramStatus(
    @Call() context: CallContext,
    @Param('programId') programId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['status', 'version', 'reason']);
    if (invalid !== null) throw invalid;
    const { status, version, reason } = body as Record<string, unknown>;
    return programStatusBody(
      this.answer(
        context,
        response,
        await this.changeStatus.execute(context, { programId, status, version, reason }),
      ),
    );
  }
}
