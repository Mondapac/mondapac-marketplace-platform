import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { err, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS, RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ADMIN_CHANGE_ROLE_STEP_UP,
  ADMIN_ENABLE_STEP_UP,
  ADMIN_INVITE_STEP_UP,
  ADMIN_RESET_SECOND_FACTOR_STEP_UP,
  PLATFORM_ROLES_CHANGE_STEP_UP,
} from '../contracts/step-up';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type { AdminStatusOutput } from '../application/use-cases/enable-admin-account.use-case';
import { AssignAdminRole } from '../application/use-cases/assign-admin-role.use-case';
import { DisableAdminAccount } from '../application/use-cases/disable-admin-account.use-case';
import { DisableCustomerAccount } from '../application/use-cases/disable-customer-account.use-case';
import { EnableAdminAccount } from '../application/use-cases/enable-admin-account.use-case';
import { EnableCustomerAccount } from '../application/use-cases/enable-customer-account.use-case';
import { FindCustomerAccount } from '../application/use-cases/find-customer-account.use-case';
import { InviteAdmin } from '../application/use-cases/invite-admin.use-case';
import {
  ListAdminTeam,
  MAX_ADMIN_TEAM_PAGE,
  type AdminTeamPage,
} from '../application/use-cases/list-admin-team.use-case';
import { ListPlatformRoles } from '../application/use-cases/list-platform-roles.use-case';
import { CreatePlatformRole } from '../application/use-cases/create-platform-role.use-case';
import { DeletePlatformRole } from '../application/use-cases/delete-platform-role.use-case';
import { EditPlatformRole } from '../application/use-cases/edit-platform-role.use-case';
import { ResendAdminInvitation } from '../application/use-cases/resend-admin-invitation.use-case';
import { ResetOtherAdminSecondFactor } from '../application/use-cases/reset-other-admin-second-factor.use-case';
import { RevokeAdminInvitation } from '../application/use-cases/revoke-admin-invitation.use-case';
import { adminBody, adminClient } from './admin.answer';
import {
  AdminAccountStatusChanged,
  AdminCustomerLookupRequest,
  AdminCustomerView,
  AdminEmptyRequest,
  AdminInvitationChanged,
  AdminSecondFactorReset,
  AdminTeamAccountRowView,
  AdminTeamInvitationRowView,
  AdminTeamPageView,
} from './admin-team.dto';
import { fail } from './customer-sign-up.controller';
import { ApiErrorBody } from './customer-sign-up.dto';
import {
  AdminAssignRoleReviewedRequest,
  AdminInvitationIssuedReviewed,
  AdminInviteReviewedRequest,
  AdminRoleAssignedReviewed,
  AdminStatusChangedReviewed,
  AdminStatusRequest,
  AdminTeamReviewedPageView,
  PlatformRoleCatalogueView,
  PlatformRoleCreatedView,
  PlatformRoleCreateRequest,
  PlatformRoleDeletedView,
  PlatformRoleDeleteRequest,
  PlatformRoleEditedView,
  PlatformRoleEditRequest,
} from './people-review.dto';
import {
  catalogueView,
  roleBody,
  rolePathId,
  roleRefusal,
  roleVersionBody,
} from './role-editor.http';

/**
 * The HTTP status of each refusal of the admin team routes (identity design 5.2, 8.6 row 1;
 * slices 8a-2 and 8b). The design names codes, not statuses. Chosen: a resource that is not one
 * of this Market's (or not of the route's kind) is 404, the same answer as a missing one; a rule
 * of R1 or R3 that the actor does not meet is 403; a state that refuses the change is 409.
 */
export const ADMIN_TEAM_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'account.unknown': 404,
  'customer.not-found': 404,
  'role.unknown': 404,
  'invitation.unknown': 404,
  'member.self': 403,
  'member.outranks-actor': 403,
  'role.not-grantable': 403,
  'member.last-holder': 409,
  'account.already-disabled': 409,
  'account.already-active': 409,
  'account.exists': 409,
  'invitation.already-pending': 409,
  'invitation.rejected': 409,
  'system-requests.already-pending': 409,
  'second-factor.none': 409,
  // The change's fresh admin two-step code (issue #491): the panel asks for it in place.
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'request.throttled': 429,
  'access.unavailable': 503,
});

type Refusal = {
  readonly code: string;
  readonly fields?: readonly unknown[];
  readonly retryAfterSeconds?: number;
  /** `system-requests.already-pending`: the number of the request that already waits (SR-n). */
  readonly pendingNumber?: number;
  /** `second-factor.required` and `.enrolment-required`: the admin action the code is for. */
  readonly actionKey?: string;
};

function refusal(error: Refusal, response?: Response): HttpException {
  const status =
    ADMIN_TEAM_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS] ??
    500;
  if (error.fields !== undefined) return fail(status, error.code, { fields: error.fields });
  // As the step-up guard answers, so the panel's code dialog names the action.
  if (error.actionKey !== undefined)
    return fail(status, error.code, { actionKey: error.actionKey });
  if (error.pendingNumber !== undefined) {
    return fail(status, error.code, { pendingNumber: error.pendingNumber });
  }
  // The re-send's invitation mail counters (6.8): 429 with Retry-After, as the seller re-send.
  if (error.retryAfterSeconds !== undefined) {
    response?.setHeader('Retry-After', String(error.retryAfterSeconds));
    return fail(status, error.code, { retryAfterSeconds: error.retryAfterSeconds });
  }
  return fail(status, error.code);
}

/** A path id: malformed answers as an unknown resource, byte-identical to a missing one (5.2). */
function pathId<K extends string>(raw: string, unknown: string): Id<K> | HttpException {
  const parsed = parseId<K>(raw);
  return parsed.ok ? parsed.value : refusal({ code: unknown });
}

/**
 * The optional `note` of a reviewed change (Admin Inbox › System requests, area people), split
 * off the body before the route's closed check of the rest. A note that is not a string is a
 * field error; its length is checked by the review, and only where the Market reviews the area.
 */
function splitNote(body: unknown): {
  readonly rest: unknown;
  readonly note: string | undefined;
  readonly invalid: boolean;
} {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { rest: body, note: undefined, invalid: false };
  }
  if (!Object.hasOwn(body, 'note')) return { rest: body, note: undefined, invalid: false };
  const { note, ...rest } = body as Record<string, unknown>;
  return typeof note === 'string'
    ? { rest, note, invalid: false }
    : { rest, note: undefined, invalid: true };
}

const NOTE_TYPE = (): HttpException =>
  refusal({ code: 'validation.failed', fields: [{ path: 'note', code: 'type' }] });

/** A change's review request as JSON, or null. */
const requestView = (request: { readonly id: string; readonly number: number } | null) =>
  request === null ? null : { id: request.id, number: request.number };

/** The default page of the team list. */
const DEFAULT_TEAM_PAGE = 50;
const TEAM_QUERY_KEYS: ReadonlySet<string> = new Set(['after', 'limit']);

/**
 * The team list's query: only `after` and `limit`, each at most once (a repeated parameter is
 * an array and refused); `limit` digits only. The use case checks the range and the id.
 */
function teamQuery(
  query: Record<string, unknown>,
): { after: string | null; limit: number } | HttpException {
  const fields: { path: string; code: string }[] = [];
  for (const key of Object.keys(query)) {
    if (!TEAM_QUERY_KEYS.has(key)) fields.push({ path: key, code: 'unknown' });
  }
  const { after, limit } = query;
  if (after !== undefined && typeof after !== 'string')
    fields.push({ path: 'after', code: 'format' });
  if (limit !== undefined && (typeof limit !== 'string' || !/^[0-9]{1,4}$/.test(limit))) {
    fields.push({ path: 'limit', code: 'format' });
  }
  if (fields.length > 0) return refusal({ code: 'validation.failed', fields });
  return {
    after: typeof after === 'string' ? after : null,
    limit: typeof limit === 'string' ? Number(limit) : DEFAULT_TEAM_PAGE,
  };
}

/**
 * The role catalogue's query is closed and empty (slice 10a): any parameter, `scope` included,
 * is refused, so no parameter can reach the seller scope.
 */
function rolesQuery(query: Record<string, unknown>): Record<string, never> | HttpException {
  const keys = Object.keys(query).sort();
  if (keys.length === 0) return {};
  return refusal({
    code: 'validation.failed',
    fields: keys.slice(0, 10).map((path) => ({ path: path.slice(0, 64), code: 'unknown' })),
  });
}

/** The page as JSON: instants as ISO strings; nothing else is added or dropped. */
function teamPageView(page: AdminTeamPage): AdminTeamPageView {
  return {
    items: page.items.map((row) =>
      row.type === 'account'
        ? row
        : {
            ...row,
            createdAt: row.createdAt.toString(),
            expiresAt: row.expiresAt === null ? null : row.expiresAt.toString(),
          },
    ),
    next: page.next,
  };
}

const ACCOUNT_PARAM = { name: 'accountId', description: 'The account. A UUID v7.' };
const ROLE_PARAM = { name: 'roleId', description: 'The role. A UUID v7.' };
const INVITATION_PARAM = { name: 'invitationId', description: 'The invitation. A UUID v7.' };
const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

/**
 * Admin team management over HTTP (identity design 3.1, 3.4, 3.6, 5.3 to 5.5, 7.3, 8.6; slices
 * 8a-2, 8b, 8c and 10a): the team list (accounts, open invitations and per-row action hints),
 * the platform role catalogue with a `grantable` hint per role, an
 * admin's role, admin invitations with their inviter, disabling and enabling admin and customer
 * accounts, and resetting another admin's second factor. Every route reads the
 * admin session of the request's Market (`@ReadsSession`), so its unsafe method needs the CSRF
 * token and the admin panel's origin (6.4); JSON only, with a closed body (`{}` where there is
 * no field). Thin adapters: the `CallContext` comes from `@Call()`, each route calls one use case
 * through its gate, which checks the route's permission, and maps the answer to the error format
 * of 5.2. Every route logs its outcome code with the correlation id; never an address or a name.
 */
@ApiTags('identity')
@ApiExtraModels(AdminTeamAccountRowView, AdminTeamInvitationRowView)
@RoutePopulation('admin')
@Controller('identity/admin')
export class AdminTeamController {
  readonly #logger = new Logger('AdminTeamController');

  constructor(
    private readonly assignAdminRole: AssignAdminRole,
    private readonly inviteAdmin: InviteAdmin,
    private readonly resendAdminInvitation: ResendAdminInvitation,
    private readonly revokeAdminInvitation: RevokeAdminInvitation,
    private readonly disableAdminAccount: DisableAdminAccount,
    private readonly enableAdminAccount: EnableAdminAccount,
    private readonly disableCustomerAccount: DisableCustomerAccount,
    private readonly enableCustomerAccount: EnableCustomerAccount,
    private readonly findCustomerAccount: FindCustomerAccount,
    private readonly resetOtherAdminSecondFactor: ResetOtherAdminSecondFactor,
    private readonly listAdminTeam: ListAdminTeam,
    private readonly listPlatformRoles: ListPlatformRoles,
    private readonly createPlatformRole: CreatePlatformRole,
    private readonly editPlatformRole: EditPlatformRole,
    private readonly deletePlatformRole: DeletePlatformRole,
  ) {}

  @Get('roles')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the platform roles of the Market, with their permissions and your options',
    description:
      'Needs identity.platform-role.view. The platform roles of the Market, by id: kind, seed ' +
      'code (the label key of a seeded role), the name of a custom role, the permissions each ' +
      'confers, `grantable` (whether you may give it now) and whether you may edit or delete it ' +
      '(`actions`), plus `keys`: every platform permission with whether you may put it in a ' +
      'custom role. All flags are hints: assigning, inviting, creating, editing and deleting ' +
      'check again. Never a seller role. No query parameter is accepted. Not cached.',
  })
  @ApiOkResponse({ type: PlatformRoleCatalogueView })
  @ApiBadRequestResponse({
    type: ApiErrorBody,
    description: 'validation.failed: any query parameter (details.fields)',
  })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  async roles(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PlatformRoleCatalogueView> {
    const input = rolesQuery(query);
    let outcome: PlatformRoleCatalogueView | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.listPlatformRoles.execute(context, input);
      outcome = result.ok
        ? {
            ...catalogueView(result.value),
            review: { reviewed: result.value.review.reviewed, risk: result.value.review.risk },
          }
        : refusal(result.error);
    }
    // What the actor may grant: never stored by a cache.
    response.setHeader('Cache-Control', 'no-store');
    return this.settle('identity.admin-list-roles', context, outcome);
  }

  @Post('roles')
  @RequiresStepUp(PLATFORM_ROLES_CHANGE_STEP_UP)
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Create a custom platform role',
    description:
      'Needs identity.platform-role.create. A name and the whole key set. Every key must be one ' +
      'you hold; a protected key needs the Platform Administrator role (R11). At most 40 ' +
      'permissions; the Market limits how many custom roles it holds (role.limit; ' +
      'access.unavailable while the Market sets none). Where the Market reviews area people ' +
      '(`review` of the catalogue), the creation needs a `note`, goes live at once and opens a ' +
      'high-risk review in Admin Inbox › System requests (`request`); a reviewer who rejects it ' +
      'deletes the role only while nobody holds it and its permissions are unchanged.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: PlatformRoleCreateRequest })
  @ApiCreatedResponse({ type: PlatformRoleCreatedView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, role.not-grantable, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'role.name-taken, role.limit, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async createRole(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<PlatformRoleCreatedView> {
    const split = splitNote(body);
    const input = roleBody(request, split.rest);
    let outcome: PlatformRoleCreatedView | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (split.invalid) outcome = NOTE_TYPE();
    else {
      const result = await this.createPlatformRole.execute(context, {
        name: input.name,
        permissionKeys: input.permissionKeys as string[],
        note: split.note,
      });
      outcome = result.ok
        ? {
            code: result.value.code,
            roleId: result.value.roleId,
            request: requestView(result.value.request),
          }
        : roleRefusal(result.error);
    }
    return this.settle('identity.admin-create-role', context, outcome);
  }

  @Put('roles/:roleId')
  @RequiresStepUp(PLATFORM_ROLES_CHANGE_STEP_UP)
  @ReadsSession()
  @ApiOperation({
    summary: 'Edit a custom platform role',
    description:
      'Needs identity.platform-role.edit. Replaces the name and the whole key set of a custom ' +
      'role. Never a system or default role (role.read-only), never a role that outranks you ' +
      'or a key you may not give (role.not-grantable). The same name and keys answer ' +
      'role.unchanged and write nothing. Holders of the role see the change at once. Where the ' +
      'Market reviews area people (`review` of the catalogue), the edit needs a `note` and opens ' +
      'a high-risk review in Admin Inbox › System requests (`request`); a reviewer who rejects it ' +
      'restores the role only when that removes keys or renames it, never when it would add one.',
  })
  @ApiParam(ROLE_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: PlatformRoleEditRequest })
  @ApiOkResponse({ type: PlatformRoleEditedView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, role.not-grantable, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'role.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'role.read-only, role.name-taken, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  async editRole(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('roleId') rawRoleId: string,
    @Body() body: unknown,
  ): Promise<PlatformRoleEditedView> {
    const roleId = rolePathId(rawRoleId);
    const split = splitNote(body);
    const input = roleBody(request, split.rest, true);
    let outcome: PlatformRoleEditedView | HttpException;
    if (roleId instanceof HttpException) outcome = roleId;
    else if (input instanceof HttpException) outcome = input;
    else if (split.invalid) outcome = NOTE_TYPE();
    else {
      const result = await this.editPlatformRole.execute(context, {
        roleId,
        name: input.name,
        permissionKeys: input.permissionKeys as string[],
        expectedVersion: input.expectedVersion,
        note: split.note,
      });
      outcome = result.ok
        ? {
            code: result.value.code,
            roleId: result.value.roleId,
            request: requestView(result.value.request),
          }
        : roleRefusal(result.error);
    }
    return this.settle('identity.admin-edit-role', context, outcome);
  }

  @Delete('roles/:roleId')
  @RequiresStepUp(PLATFORM_ROLES_CHANGE_STEP_UP)
  @ReadsSession()
  @ApiOperation({
    summary: 'Delete a custom platform role',
    description:
      'Needs identity.platform-role.delete. Only a custom role that no account holds ' +
      '(role.in-use: reassign its holders first). Open invitations for it can no longer be ' +
      'accepted. Never a system or default role (role.read-only). Where the Market reviews area ' +
      'people (`review` of the catalogue), the delete needs a `note` and waits for another ' +
      "admin's approval in Admin Inbox › System requests: 202 with `request`, and the role stays " +
      'until the approval, which deletes it only if it is unchanged and still unheld. One delete ' +
      'waits per role (system-requests.already-pending, details.pendingNumber).',
  })
  @ApiParam(ROLE_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: PlatformRoleDeleteRequest })
  @ApiOkResponse({ type: PlatformRoleDeletedView, description: 'Deleted (request null).' })
  @ApiAcceptedResponse({
    type: PlatformRoleDeletedView,
    description: 'role.delete-requested: waits for approval (request).',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, role.not-grantable, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'role.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'role.read-only, role.in-use, system-requests.already-pending (details.pendingNumber), ' +
      'conflict.stale or conflict.retry',
  })
  async deleteRole(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('roleId') rawRoleId: string,
    @Body() body: unknown,
  ): Promise<PlatformRoleDeletedView> {
    const roleId = rolePathId(rawRoleId);
    const split = splitNote(body);
    const expectedVersion = roleVersionBody(request, split.rest);
    let outcome: PlatformRoleDeletedView | HttpException;
    if (roleId instanceof HttpException) outcome = roleId;
    else if (expectedVersion instanceof HttpException) outcome = expectedVersion;
    else if (split.invalid) outcome = NOTE_TYPE();
    else {
      const result = await this.deletePlatformRole.execute(context, {
        roleId,
        expectedVersion,
        note: split.note,
      });
      const waits = result.ok && result.value.code === 'role.delete-requested';
      // A delete that waits for approval changed nothing yet: 202 Accepted.
      if (waits) response.status(202);
      outcome = result.ok
        ? {
            code: waits ? 'role.delete-requested' : 'role.deleted',
            roleId: result.value.roleId,
            request: requestView(result.value.request),
          }
        : roleRefusal(result.error);
    }
    return this.settle('identity.admin-delete-role', context, outcome);
  }

  @Get('team')
  @ReadsSession()
  @ApiOperation({
    summary: 'List the admin team: admin accounts with their roles and open invitations',
    description:
      'Needs identity.admin-account.view. Admin accounts and pending admin invitations of the ' +
      'Market, merged by id (creation order), paged with `after` and `limit`. Each row carries, ' +
      'per action, `allowed` and the code the command would answer now (access.denied for an ' +
      'action whose permission the actor lacks). Hints only: every command checks again. Not ' +
      'cached.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: `Rows per page, 1 to ${MAX_ADMIN_TEAM_PAGE}; default ${DEFAULT_TEAM_PAGE}.`,
  })
  @ApiQuery({
    name: 'after',
    required: false,
    description: '`next` of the previous page (a UUID v7); absent for the first page.',
  })
  @ApiOkResponse({ type: AdminTeamReviewedPageView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async team(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminTeamReviewedPageView> {
    const input = teamQuery(query);
    let outcome: AdminTeamReviewedPageView | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.listAdminTeam.execute(context, input);
      outcome = result.ok
        ? {
            ...teamPageView(result.value),
            review: { reviewed: result.value.review.reviewed, risk: result.value.review.risk },
          }
        : refusal(result.error);
    }
    // Personal data of the team: never stored by a cache.
    response.setHeader('Cache-Control', 'no-store');
    return this.settle('identity.admin-list-team', context, outcome);
  }

  @Post('accounts/:accountId/role')
  @RequiresStepUp(ADMIN_CHANGE_ROLE_STEP_UP)
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Change an admin's role",
    description:
      'Needs identity.platform-role.assign. Never on oneself; never on an admin who holds a ' +
      'permission the actor lacks; never a role with a permission the actor lacks, or a ' +
      'protected one without the Platform Administrator role; never leaves the Market without ' +
      'a Platform Administrator who can sign in. Sessions stay: permissions are read on every ' +
      'request. Where the Market reviews area people (`review` of the team list), the change ' +
      'needs a `note` and opens a high-risk review in Admin Inbox › System requests (`request`); ' +
      'a reviewer who rejects it restores the role before only when that confers no permission ' +
      'the current role lacks.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminAssignRoleReviewedRequest })
  @ApiOkResponse({ type: AdminRoleAssignedReviewed })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, member.self, member.outranks-actor, role.not-grantable, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown or role.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'member.last-holder, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async assignRole(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminRoleAssignedReviewed> {
    const accountId = pathId<'Account'>(rawAccountId, 'account.unknown');
    const split = splitNote(body);
    const input = adminBody(request, split.rest, ['roleId'] as const);
    let outcome: AdminRoleAssignedReviewed | HttpException;
    if (accountId instanceof HttpException) outcome = accountId;
    else if (input instanceof HttpException) outcome = input;
    else if (split.invalid) outcome = NOTE_TYPE();
    else {
      const roleId = parseId<'Role'>(input.roleId);
      const result = roleId.ok
        ? await this.assignAdminRole.execute(context, {
            accountId,
            roleId: roleId.value,
            note: split.note,
          })
        : err({ code: 'validation.failed', fields: [{ path: 'roleId', code: 'format' }] });
      outcome = result.ok
        ? {
            code: result.value.code,
            accountId: result.value.accountId,
            roleId: result.value.roleId,
            request: requestView(result.value.request),
          }
        : refusal(result.error);
    }
    return this.settle('identity.admin-assign-role', context, outcome);
  }

  @Post('invitations')
  @RequiresStepUp(ADMIN_INVITE_STEP_UP)
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Invite an admin with a role',
    description:
      'Needs identity.admin-account.invite. The actor is the inviter: the role must be one it ' +
      'could assign, and the acceptance checks again that it still is active and could. One ' +
      'pending invitation per address; a stale one is replaced. The mail follows shortly. ' +
      'Where the Market reviews area people (`review` of the team list), the invitation needs a ' +
      '`note`, is sent at once and opens a high-risk review in Admin Inbox › System requests ' +
      '(`request`); a reviewer who rejects it revokes it while pending, or disables the admin ' +
      'who accepted it and ends their sessions. An invitation to a sensitive role (the Platform ' +
      'Administrator, or a role with a protected permission: `sensitive` of the role catalogue) ' +
      "waits for another admin's approval there instead: 202 with code invitation.proposed and " +
      '`request`, nothing is sent and no link exists until the approval, which sends it only if ' +
      'the role is unchanged and the approving admin could give it too. One pending or waiting ' +
      'invitation per address (invitation.already-pending).',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminInviteReviewedRequest })
  @ApiCreatedResponse({ type: AdminInvitationIssuedReviewed, description: 'invitation.issued' })
  @ApiAcceptedResponse({
    type: AdminInvitationIssuedReviewed,
    description: 'invitation.proposed: waits for approval (request); nothing is sent yet.',
  })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, role.not-grantable, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'role.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description:
      'account.exists, invitation.already-pending (also while one waits for approval), ' +
      'system-requests.already-pending (details.pendingNumber) or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description:
      'request.throttled (details.retryAfterSeconds, Retry-After): the invitation mail counters ' +
      'of the address or the client are used up',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async invite(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AdminInvitationIssuedReviewed> {
    const split = splitNote(body);
    const input = adminBody(request, split.rest, ['email', 'roleId'] as const);
    const client = input instanceof HttpException ? input : adminClient(request);
    let outcome: AdminInvitationIssuedReviewed | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else if (split.invalid) outcome = NOTE_TYPE();
    else {
      const roleId = parseId<'Role'>(input.roleId);
      const result = roleId.ok
        ? await this.inviteAdmin.execute(context, {
            email: input.email,
            roleId: roleId.value,
            origin: client.origin,
            note: split.note,
          })
        : err({ code: 'validation.failed', fields: [{ path: 'roleId', code: 'format' }] });
      // An invitation that waits for approval sent nothing yet: 202 Accepted.
      if (result.ok && result.value.code === 'invitation.proposed') response.status(202);
      outcome = result.ok
        ? {
            code: result.value.code,
            invitationId: result.value.invitationId,
            request: requestView(result.value.request),
          }
        : refusal(result.error, response);
    }
    return this.settle('identity.admin-invite', context, outcome);
  }

  @Post('invitations/:invitationId/resend')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Send a pending admin invitation again',
    description:
      'Needs identity.admin-account.invite and a role the actor could still assign. The ' +
      'earlier link stops working at once; a new mail with a new expiry follows.',
  })
  @ApiParam(INVITATION_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminEmptyRequest })
  @ApiOkResponse({ type: AdminInvitationChanged })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, role.not-grantable or request.csrf',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'invitation.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'invitation.rejected (decided, or its role is gone) or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description:
      'request.throttled (details.retryAfterSeconds, Retry-After): the invitation mail counters ' +
      'of the address or the client are used up',
  })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async resend(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('invitationId') rawInvitationId: string,
    @Body() body: unknown,
  ): Promise<AdminInvitationChanged> {
    const outcome = await this.onInvitation(
      request,
      rawInvitationId,
      body,
      (invitationId, origin) =>
        this.resendAdminInvitation.execute(context, { invitationId, origin }),
      response,
    );
    return this.settle('identity.admin-resend-invitation', context, outcome);
  }

  @Post('invitations/:invitationId/revoke')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Revoke a pending admin invitation',
    description: 'Needs identity.admin-account.invite. Its link stops working at once.',
  })
  @ApiParam(INVITATION_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminEmptyRequest })
  @ApiOkResponse({ type: AdminInvitationChanged })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'invitation.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'invitation.rejected (already decided) or conflict.stale',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async revoke(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('invitationId') rawInvitationId: string,
    @Body() body: unknown,
  ): Promise<AdminInvitationChanged> {
    const outcome = await this.onInvitation(request, rawInvitationId, body, (invitationId) =>
      this.revokeAdminInvitation.execute(context, { invitationId }),
    );
    return this.settle('identity.admin-revoke-invitation', context, outcome);
  }

  @Post('accounts/:accountId/disable')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Disable an admin account',
    description:
      'Needs identity.admin-account.disable. Every session of the account ends and its open ' +
      'sign-ins are void. Never oneself, never an admin who holds a permission the actor ' +
      'lacks, never the last Platform Administrator who can sign in. A disable is a stop: it ' +
      'is never reviewed in Admin Inbox › System requests (`request` is always null) and never ' +
      'needs a note.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminStatusRequest })
  @ApiOkResponse({ type: AdminStatusChangedReviewed })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'access.denied, member.self, member.outranks-actor or request.csrf',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'account.already-disabled, member.last-holder, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async disableAdmin(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminStatusChangedReviewed> {
    const outcome = await this.onAdminStatus(request, rawAccountId, body, (accountId) =>
      this.disableAdminAccount.execute(context, { accountId }),
    );
    return this.settle('identity.admin-disable-admin', context, outcome);
  }

  @Post('accounts/:accountId/enable')
  @RequiresStepUp(ADMIN_ENABLE_STEP_UP)
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Enable a disabled admin account again',
    description:
      'Needs identity.admin-account.disable; the guards of a disable but the last one. Where ' +
      'the Market reviews area people (`review` of the team list), the enabling needs a `note` ' +
      'and opens a high-risk review in Admin Inbox › System requests (`request`); a reviewer ' +
      'who rejects it disables the account again, ending its sessions.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminStatusRequest })
  @ApiOkResponse({ type: AdminStatusChangedReviewed })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, member.self, member.outranks-actor, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'account.already-active, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async enableAdmin(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminStatusChangedReviewed> {
    const outcome = await this.onAdminStatus(request, rawAccountId, body, (accountId, note) =>
      this.enableAdminAccount.execute(context, { accountId, note }),
    );
    return this.settle('identity.admin-enable-admin', context, outcome);
  }

  @Post('customers/lookup')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Find a customer account by exact email',
    description:
      'Needs identity.customer-account.view. Exact match on the address as normalised at ' +
      'sign-in; no partial search. An unknown address and one outside the Market give the same ' +
      'customer.not-found. A POST so the address stays out of URLs and access logs. Not cached.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminCustomerLookupRequest })
  @ApiOkResponse({ type: AdminCustomerView })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'customer.not-found' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  async lookupCustomer(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AdminCustomerView> {
    const input = adminBody(request, body, ['email'] as const);
    let outcome: AdminCustomerView | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.findCustomerAccount.execute(context, { email: input.email });
      outcome = result.ok
        ? { ...result.value, createdAt: result.value.createdAt.toString() }
        : refusal(result.error);
    }
    // Personal data: never stored by a cache.
    response.setHeader('Cache-Control', 'no-store');
    return this.settle('identity.admin-find-customer', context, outcome);
  }

  @Post('customers/:accountId/disable')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Disable a customer account',
    description:
      'Needs identity.customer-account.disable. Every session of the account ends; it cannot ' +
      'sign in until it is enabled again.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminEmptyRequest })
  @ApiOkResponse({ type: AdminAccountStatusChanged })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'account.already-disabled, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async disableCustomer(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminAccountStatusChanged> {
    const outcome = await this.onAccount(request, rawAccountId, body, (accountId) =>
      this.disableCustomerAccount.execute(context, { accountId }),
    );
    return this.settle('identity.admin-disable-customer', context, outcome);
  }

  @Post('customers/:accountId/enable')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Enable a disabled customer account again',
    description: 'Needs identity.customer-account.disable.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminEmptyRequest })
  @ApiOkResponse({ type: AdminAccountStatusChanged })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'account.already-active, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async enableCustomer(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminAccountStatusChanged> {
    const outcome = await this.onAccount(request, rawAccountId, body, (accountId) =>
      this.enableCustomerAccount.execute(context, { accountId }),
    );
    return this.settle('identity.admin-enable-customer', context, outcome);
  }

  @Post('accounts/:accountId/second-factor/reset')
  @RequiresStepUp(ADMIN_RESET_SECOND_FACTOR_STEP_UP)
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Reset another admin's second factor",
    description:
      'Needs identity.admin-account.reset-second-factor. The factor and its recovery codes are ' +
      'removed, every session of the account ends and the account is mailed; its next sign-in ' +
      "mails an enrolment link. Never one's own factor; never an admin who holds a permission " +
      'the actor lacks.',
  })
  @ApiParam(ACCOUNT_PARAM)
  @ApiHeader(CSRF)
  @ApiBody({ type: AdminEmptyRequest })
  @ApiOkResponse({ type: AdminSecondFactorReset })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description:
      'access.denied, member.self, member.outranks-actor, request.csrf, ' +
      'second-factor.required or second-factor.enrolment-required (details.actionKey)',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'account.unknown' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'second-factor.none, conflict.stale or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async resetSecondFactor(
    @Call() context: CallContext,
    @Req() request: Request,
    @Param('accountId') rawAccountId: string,
    @Body() body: unknown,
  ): Promise<AdminSecondFactorReset> {
    const outcome = await this.onAccount(request, rawAccountId, body, (accountId) =>
      this.resetOtherAdminSecondFactor.execute(context, { accountId }),
    );
    return this.settle('identity.admin-reset-second-factor', context, outcome);
  }

  /** A route on one account with an empty body: the path id, the body, then the use case. */
  private async onAccount<T extends { readonly code: string; readonly accountId: string }>(
    request: Request,
    rawAccountId: string,
    body: unknown,
    run: (accountId: Id<'Account'>) => Promise<Result<T, Refusal>>,
  ): Promise<{ code: T['code']; accountId: string } | HttpException> {
    const accountId = pathId<'Account'>(rawAccountId, 'account.unknown');
    if (accountId instanceof HttpException) return accountId;
    const input = adminBody(request, body, []);
    if (input instanceof HttpException) return input;
    const result = await run(accountId);
    return result.ok
      ? { code: result.value.code, accountId: result.value.accountId }
      : refusal(result.error);
  }

  /**
   * An admin's disable or enable: the path id, a body with only the optional `note`, then the use
   * case; the answer carries the review request (always null for a disable).
   */
  private async onAdminStatus(
    request: Request,
    rawAccountId: string,
    body: unknown,
    run: (
      accountId: Id<'Account'>,
      note: string | undefined,
    ) => Promise<Result<AdminStatusOutput, Refusal>>,
  ): Promise<AdminStatusChangedReviewed | HttpException> {
    const accountId = pathId<'Account'>(rawAccountId, 'account.unknown');
    if (accountId instanceof HttpException) return accountId;
    const split = splitNote(body);
    const input = adminBody(request, split.rest, []);
    if (input instanceof HttpException) return input;
    if (split.invalid) return NOTE_TYPE();
    const result = await run(accountId, split.note);
    return result.ok
      ? {
          code: result.value.code,
          accountId: result.value.accountId,
          request: requestView(result.value.request),
        }
      : refusal(result.error);
  }

  /** A route on one invitation with an empty body. */
  private async onInvitation<T extends { readonly code: string; readonly invitationId: string }>(
    request: Request,
    rawInvitationId: string,
    body: unknown,
    run: (invitationId: Id<'Invitation'>, origin: string) => Promise<Result<T, Refusal>>,
    response?: Response,
  ): Promise<{ code: T['code']; invitationId: string } | HttpException> {
    const invitationId = pathId<'Invitation'>(rawInvitationId, 'invitation.unknown');
    if (invitationId instanceof HttpException) return invitationId;
    const input = adminBody(request, body, []);
    if (input instanceof HttpException) return input;
    // After the path and the body, as the seller invitation routes (Hassan, info 2).
    const client = adminClient(request);
    if (client instanceof HttpException) return client;
    const result = await run(invitationId, client.origin);
    return result.ok
      ? { code: result.value.code, invitationId: result.value.invitationId }
      : refusal(result.error, response);
  }

  /** Logs the outcome code with the correlation id, then answers or throws. */
  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    this.#logger.log({
      msg,
      outcome:
        outcome instanceof HttpException
          ? (outcome.getResponse() as { code: string }).code
          : ((outcome as { code?: string }).code ?? 'ok'),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
