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
import { CreatePlan } from '../application/use-cases/create-plan.use-case';
import { CreateProgram } from '../application/use-cases/create-program.use-case';
import { ListPrograms } from '../application/use-cases/list-programs.use-case';
import { SavePlanDraft } from '../application/use-cases/save-plan-draft.use-case';
import { ViewPlanLibrary } from '../application/use-cases/view-plan-library.use-case';
import {
  ViewProgram,
  type MembershipsFailure,
} from '../application/use-cases/view-program.use-case';
import { closedBody, refusal } from './http-answers';
import {
  BuilderPlanBody,
  builderPlanBody,
  CreatePlanRequest,
  CreateProgramRequest,
  PlanLibraryBody,
  planLibraryBody,
  ProgramBody,
  programBody,
  ProgramsBody,
  programSummaryBody,
  SavePlanDraftRequest,
} from './plan-builder.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied' };
const WRITE_FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const DRAFT_NOTE =
  ' Needs the protected memberships.plan.draft; refused in an acting-as session. Audited. Nothing ' +
  'reaches a member before a publish, so no two-step code is asked.';

/**
 * The plan builder (ADR-0063; build PR 0.1): the programs and plans of the Market, the library of
 * conditions and benefits, and drafts. Admin only. Publishing and turning a program on are not here
 * yet (build PR 0.4).
 */
@ApiTags('memberships')
@RoutePopulation('admin')
@ReadsSession()
@Controller('memberships/admin')
export class AdminPlanBuilderController {
  readonly #logger = new Logger('AdminPlanBuilderController');

  constructor(
    private readonly listPrograms: ListPrograms,
    private readonly viewProgram: ViewProgram,
    private readonly viewLibrary: ViewPlanLibrary,
    private readonly addProgram: CreateProgram,
    private readonly addPlan: CreatePlan,
    private readonly saveDraft: SavePlanDraft,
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

  @Get('programs')
  @ApiOperation({
    summary: 'The membership programs of the Market with their plans (admin)',
    description: 'Needs memberships.plan.view. Oldest first; plans by rank, without content.',
  })
  @ApiOkResponse({ type: ProgramsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  async programs(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const views = this.answer(context, response, await this.listPrograms.execute(context, {}));
    return { programs: views.map(programSummaryBody) } satisfies ProgramsBody;
  }

  @Get('programs/:programId')
  @ApiOperation({
    summary: 'One program with its plans, their live versions and drafts (admin)',
    description: 'Needs memberships.plan.view.',
  })
  @ApiParam({ name: 'programId' })
  @ApiOkResponse({ type: ProgramBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found' })
  async program(
    @Call() context: CallContext,
    @Param('programId') programId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return programBody(
      this.answer(context, response, await this.viewProgram.execute(context, { programId })),
    );
  }

  @Get('library')
  @ApiOperation({
    summary: 'The conditions and benefits a plan may use (admin)',
    description:
      'Needs memberships.plan.view. The form of a plan is drawn from it. A planned piece may be put ' +
      'in a draft, never in force.',
  })
  @ApiOkResponse({ type: PlanLibraryBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(FORBIDDEN)
  async library(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    return planLibraryBody(
      this.answer(context, response, await this.viewLibrary.execute(context, {})),
    );
  }

  @Post('programs')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add a membership program, off (admin)',
    description: 'A key the Market has already is validation.failed (key: taken).' + DRAFT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: CreateProgramRequest })
  @ApiOkResponse({ type: ProgramBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  async createProgram(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['key', 'name', 'audience']);
    if (invalid !== null) throw invalid;
    const { key, name, audience } = body as Record<string, unknown>;
    return programBody(
      this.answer(
        context,
        response,
        await this.addProgram.execute(context, { key, name, audience }),
      ),
    );
  }

  @Post('programs/:programId/plans')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add a plan with its first draft, empty or a copy (admin)',
    description:
      'The plan gets the highest rank of the program; the first plan of a program is its default. ' +
      'A key of the program is validation.failed (key: taken).' +
      DRAFT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'programId' })
  @ApiBody({ type: CreatePlanRequest })
  @ApiOkResponse({ type: BuilderPlanBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found (no such program)' })
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict (also a retired program)' })
  async createPlan(
    @Call() context: CallContext,
    @Param('programId') programId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['key', 'name', 'copyOf']);
    if (invalid !== null) throw invalid;
    const { key, name, copyOf } = body as Record<string, unknown>;
    return builderPlanBody(
      this.answer(
        context,
        response,
        await this.addPlan.execute(context, { programId, key, name, copyOf }),
      ),
    );
  }

  @Put('plans/:planId/draft')
  @ApiOperation({
    summary: "Save a plan's draft (admin)",
    description:
      'The whole content; version is the draft.version the admin saw, 0 when the plan has no draft. ' +
      'A stale version is 409 memberships.conflict and writes nothing.' +
      DRAFT_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'planId' })
  @ApiBody({ type: SavePlanDraftRequest })
  @ApiOkResponse({ type: BuilderPlanBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(WRITE_FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found (no such plan)' })
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict (also a retired plan)' })
  async saveDraftOf(
    @Call() context: CallContext,
    @Param('planId') planId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const invalid = closedBody(request, body, ['version', 'content']);
    if (invalid !== null) throw invalid;
    const { version, content } = body as Record<string, unknown>;
    return builderPlanBody(
      this.answer(
        context,
        response,
        await this.saveDraft.execute(context, { planId, version, content }),
      ),
    );
  }
}
