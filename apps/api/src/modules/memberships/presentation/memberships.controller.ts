import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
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
import { ChangePlanEntitlement } from '../application/use-cases/change-plan-entitlement.use-case';
import { ChangeSellerPlan } from '../application/use-cases/change-seller-plan.use-case';
import { EndOverride } from '../application/use-cases/end-override.use-case';
import { GrantOverride } from '../application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from '../application/use-cases/list-open-overrides.use-case';
import { ViewPlans } from '../application/use-cases/view-plans.use-case';
import { ViewSellerMembership } from '../application/use-cases/view-seller-membership.use-case';
import { MEMBERSHIPS_CHANGE_STEP_UP } from '../contracts/step-up';
import { closedBody, refusal } from './http-answers';
import {
  AssistantSellerValueBody,
  ChangePlanEntitlementRequest,
  ChangeSellerPlanRequest,
  EndOverrideRequest,
  GrantOverrideRequest,
  OverrideChangeBody,
  overrideBody,
  OverridesBody,
  PhotoStudioValueBody,
  PlanEntitlementBody,
  planEntitlementBody,
  PlansBody,
  plansBody,
  SellerMembershipBody,
  sellerMembershipBody,
} from './memberships.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const STEP_UP_FORBIDDEN = {
  ...ERROR,
  description:
    'access.denied, request.csrf, second-factor.required (details.actionKey) or ' +
    'second-factor.enrolment-required',
};
const STEP_UP_NOTE =
  ' Needs the protected memberships.plan.manage and a fresh two-step proof of this admin ' +
  '(`POST identity/admin/step-up/verify` for memberships.plan.change; without it 403 ' +
  'second-factor.required with details.actionKey); refused in an acting-as session. Audited.';

/** Ids and codes only. */
function logRoute(logger: Logger, msg: string, context: CallContext, outcome: string): void {
  logger.log({
    msg,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * Settings › Membership plans (membership M1; seller assistant build phase M): what each seller
 * plan of the Market gives, a seller's plan, and the admin overrides. Admin only; every change is
 * refused in an acting-as session. No payments: plans are not sold yet (M3).
 */
@ApiTags('memberships')
@ApiExtraModels(AssistantSellerValueBody, PhotoStudioValueBody)
@RoutePopulation('admin')
@ReadsSession()
@Controller('memberships/admin')
export class AdminMembershipsController {
  readonly #logger = new Logger('AdminMembershipsController');

  constructor(
    private readonly plans: ViewPlans,
    private readonly changeEntitlement: ChangePlanEntitlement,
    private readonly viewSeller: ViewSellerMembership,
    private readonly changePlan: ChangeSellerPlan,
    private readonly listOverrides: ListOpenOverrides,
    private readonly grant: GrantOverride,
    private readonly end: EndOverride,
  ) {}

  @Get('plans')
  @ApiOperation({
    summary: 'The seller plans of the Market and what each gives (admin)',
    description:
      'Needs memberships.plan.view. The registry plans (Starter is the default), each with its ' +
      'entitlement per key: the value and version, or null and version 0 when the plan has none ' +
      '(off). Also the assistant features and the form limits.',
  })
  @ApiOkResponse({ type: PlansBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async viewPlans(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.plans.execute(context, {});
    logRoute(
      this.#logger,
      'memberships.view-plans-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return plansBody(result.value);
  }

  @Post('plans/:plan/entitlements/:entitlementKey')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_CHANGE_STEP_UP)
  @ApiOperation({
    summary: 'Set what a seller plan gives for one entitlement key (admin)',
    description:
      'The whole value of the key (assistant.seller or catalog.photo-studio); expectedVersion 0 when the plan has ' +
      'no row yet. A stale version is 409 memberships.conflict and spends no code.' +
      STEP_UP_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'plan', description: 'starter, pro or business' })
  @ApiParam({ name: 'entitlementKey', description: 'assistant.seller or catalog.photo-studio' })
  @ApiBody({ type: ChangePlanEntitlementRequest })
  @ApiOkResponse({ type: PlanEntitlementBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict' })
  async changePlanEntitlement(
    @Call() context: CallContext,
    @Param('plan') plan: string,
    @Param('entitlementKey') entitlementKey: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'value']);
    if (invalid !== null) throw invalid;
    const { expectedVersion, value } = body as { expectedVersion?: unknown; value?: unknown };
    const result = await this.changeEntitlement.execute(context, {
      plan,
      entitlementKey,
      expectedVersion,
      value,
    });
    logRoute(
      this.#logger,
      'memberships.change-plan-entitlement-route',
      context,
      result.ok ? 'changed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return planEntitlementBody(result.value);
  }

  @Get('sellers/:sellerId')
  @ApiOperation({
    summary: "A seller's plan, what it has now and its open overrides (admin)",
    description:
      'Needs memberships.plan.view. planVersion 0 while the seller is on the default plan ' +
      'without a row. entitlements is the single entitlement answer other modules get.',
  })
  @ApiParam({ name: 'sellerId' })
  @ApiOkResponse({ type: SellerMembershipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (a malformed id)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found (no such seller)' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'memberships.unavailable' })
  async seller(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.viewSeller.execute(context, { sellerId });
    logRoute(
      this.#logger,
      'memberships.view-seller-membership-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerMembershipBody(result.value);
  }

  @Post('sellers/:sellerId/plan')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_CHANGE_STEP_UP)
  @ApiOperation({
    summary: 'Put a seller on a plan (admin)',
    description:
      'With a reason of 1 to 500 characters; expectedVersion is the planVersion the admin saw. ' +
      'The plan it is already on is validation.failed (plan: unchanged).' +
      STEP_UP_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'sellerId' })
  @ApiBody({ type: ChangeSellerPlanRequest })
  @ApiOkResponse({ type: SellerMembershipBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found (no such seller)' })
  @ApiConflictResponse({ ...ERROR, description: 'memberships.conflict' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'memberships.unavailable' })
  async changeSellerPlan(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['plan', 'expectedVersion', 'reason']);
    if (invalid !== null) throw invalid;
    const { plan, expectedVersion, reason } = body as {
      plan?: unknown;
      expectedVersion?: unknown;
      reason?: unknown;
    };
    const result = await this.changePlan.execute(context, {
      sellerId,
      plan,
      expectedVersion,
      reason,
    });
    logRoute(
      this.#logger,
      'memberships.change-seller-plan-route',
      context,
      result.ok ? 'changed' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return sellerMembershipBody(result.value);
  }

  @Get('overrides')
  @ApiOperation({
    summary: 'The open overrides of the Market (admin)',
    description:
      'Needs memberships.plan.view. Overrides not ended whose end date is ahead, ending soonest ' +
      'first (at most 200), with each seller store name. Ended ones are in the Audit log.',
  })
  @ApiOkResponse({ type: OverridesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async overrides(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.listOverrides.execute(context, {});
    logRoute(
      this.#logger,
      'memberships.list-open-overrides-route',
      context,
      result.ok ? 'read' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { overrides: result.value.map(overrideBody) } satisfies OverridesBody;
  }

  @Post('overrides')
  @HttpCode(200)
  @RequiresStepUp(MEMBERSHIPS_CHANGE_STEP_UP)
  @ApiOperation({
    summary: 'Give one seller an entitlement until an end date (admin)',
    description:
      'For a pilot seller of the assistant or assisted onboarding: the whole value, an end date ' +
      '1 hour to 366 days ahead and a reason of 1 to 500 characters. It wins over the plan while ' +
      'open. One open override per seller and key (409 memberships.override-open).' +
      STEP_UP_NOTE,
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: GrantOverrideRequest })
  @ApiOkResponse({ type: OverrideChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse(STEP_UP_FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found (no such seller)' })
  @ApiConflictResponse({ ...ERROR, description: 'memberships.override-open' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'memberships.unavailable' })
  async grantOverride(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, [
      'sellerId',
      'entitlementKey',
      'value',
      'endsAt',
      'reason',
    ]);
    if (invalid !== null) throw invalid;
    const { sellerId, entitlementKey, value, endsAt, reason } = body as Record<string, unknown>;
    const result = await this.grant.execute(context, {
      sellerId,
      entitlementKey,
      value,
      endsAt,
      reason,
    });
    logRoute(
      this.#logger,
      'memberships.grant-override-route',
      context,
      result.ok ? 'granted' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { override: overrideBody(result.value) } satisfies OverrideChangeBody;
  }

  @Post('overrides/:overrideId/end')
  @HttpCode(200)
  @ApiOperation({
    summary: 'End an open override early (admin)',
    description:
      'Needs the protected memberships.plan.manage; no two-step code (it takes access away); ' +
      'refused in an acting-as session. The seller falls back to its plan on the next request. ' +
      'Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam({ name: 'overrideId' })
  @ApiBody({ type: EndOverrideRequest })
  @ApiOkResponse({ type: OverrideChangeBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'memberships.not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'memberships.conflict or memberships.override-ended',
  })
  async endOverride(
    @Call() context: CallContext,
    @Param('overrideId') overrideId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    const { expectedVersion } = body as { expectedVersion?: unknown };
    const result = await this.end.execute(context, { overrideId, expectedVersion });
    logRoute(
      this.#logger,
      'memberships.end-override-route',
      context,
      result.ok ? 'ended' : result.error.code,
    );
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { override: overrideBody(result.value) } satisfies OverrideChangeBody;
  }
}
