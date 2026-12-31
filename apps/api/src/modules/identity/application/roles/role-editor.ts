import type { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type {
  SystemActionProposer,
  SystemRequestRecorder,
} from '../../../../platform/change-review/change-review';
import type { SealedPermissionCatalogue } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { RoleCreatedAudit, RoleDeletedAudit, RoleUpdatedAudit } from '../../domain/audit';
import { parseRoleName, Role, normalizeRoleName, type RoleScope } from '../../domain/role';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import { endUnpermittedActingSessions } from '../acting/end-acting-sessions';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/seller-team.repository';
import {
  NOTHING_BEFORE,
  openPeopleReview,
  PLATFORM_ROLE_CREATION_SUBJECT_KIND,
  PLATFORM_ROLE_DELETION_SUBJECT_KIND,
  PLATFORM_ROLE_SUBJECT_KIND,
  proposePeopleAction,
  type ReviewRef,
} from '../people/people-review';
import { isActingAsSession } from '../sellers/access-decision-reads';
import {
  spendAdminStepUp,
  type AdminStepUpFailure,
  type AdminStepUpSpend,
} from '../step-up/admin-step-up-spend';
import { readActingGrants, roleIsInActorsReach, type GrantSubject } from './granting';
import {
  customRoleGrantVerdict,
  parseRoleKeys,
  roleDeleteVerdict,
  roleEditVerdict,
} from './role-editing';

// The three commands of the role editor for both scopes (identity design 5.3, 5.4 R1 to R3, R5,
// R7, R9 to R11, 2.3; slice 10), shared by the platform and the seller use cases. A use case
// supplies only its scope's keys and population; every rule is here, in the application layer,
// and the verdicts it calls are those of `role-editing.ts`, which the catalogue's hints call too.
// Each command runs in **one serializable unit** (HF8: the limit, the name's uniqueness and
// "nobody holds it" are all counted reads) and re-reads the actor in that unit (Mohammad C1).

/** What distinguishes the two editors. */
export interface RoleEditorScope {
  readonly scope: RoleScope;
  readonly population: 'admin' | 'seller';
  readonly createKey: string;
  readonly editKey: string;
  readonly deleteKey: string;
}

export interface RoleEditorDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly roles: RoleRepository;
  readonly assignments: Pick<RoleAssignmentRepository, 'heldRoles'>;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly permissions: Pick<SealedPermissionCatalogue, 'get' | 'list'>;
  readonly policy: Pick<IdentityMarketPolicy, 'customRoleLimit'>;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** SEL-08: an admin who lost the key loses their opening of a seller's panel in this unit. */
  readonly acting: ActingSessionRepository;
}

export interface CreateRoleInput {
  readonly name: string;
  readonly permissionKeys: readonly string[];
  /**
   * The admin's note for the reviewer (Admin Inbox › System requests, area people): read only by
   * the platform editor, and needed only where the Market reviews the area.
   */
  readonly note?: unknown;
}

export interface EditRoleInput extends CreateRoleInput {
  readonly roleId: Id<'Role'>;
  /** The `version` the editor read (required): a different stored version answers `conflict.stale`. */
  readonly expectedVersion: number;
}

export interface DeleteRoleInput {
  readonly roleId: Id<'Role'>;
  /** The `version` the editor read (required): a different stored version answers `conflict.stale`. */
  readonly expectedVersion: number;
  /** As {@link CreateRoleInput.note}: the platform delete waits for approval where reviewed. */
  readonly note?: unknown;
}

/** A missing or non-positive-integer version is a validation failure, not a stale write. */
const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

export type RoleEditorFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** A role of another owner, of the other scope or of another Market: "not found" (5.2). */
  | { readonly code: 'role.unknown' }
  | { readonly code: 'role.read-only' }
  | { readonly code: 'role.not-grantable' }
  | { readonly code: 'role.in-use' }
  | { readonly code: 'role.name-taken' }
  | { readonly code: 'role.limit' }
  /** The platform delete: the role already has a delete waiting for approval (SR-<pendingNumber>). */
  | { readonly code: 'system-requests.already-pending'; readonly pendingNumber: number }
  /** The platform editor only: the change's fresh two-step code is missing (`stepUp`). */
  | AdminStepUpFailure;

export interface RoleWritten {
  readonly code: 'role.created' | 'role.updated' | 'role.unchanged' | 'role.deleted';
  readonly roleId: Id<'Role'>;
  /**
   * Only on the platform editor: the review a create or an edit opened, or the request a delete
   * waits on (Admin Inbox › System requests, area people); null when the area is off or nothing
   * changed.
   */
  readonly request?: ReviewRef | null;
}

type Outcome = Result<RoleWritten, RoleEditorFailure>;

/**
 * The platform delete waits for another admin's approval (Admin Inbox › System requests): nothing
 * was deleted yet; `request` is the request it waits on.
 */
export interface RoleDeleteRequested {
  readonly code: 'role.delete-requested';
  readonly roleId: Id<'Role'>;
  readonly request: ReviewRef;
}

type DeleteOutcome = Result<RoleWritten | RoleDeleteRequested, RoleEditorFailure>;

/** The actor as a grant subject, or null: only the scope's population, and never acting-as. */
function subjectOf(context: CallContext, editor: RoleEditorScope): GrantSubject | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== editor.population) return null;
  if (isActingAsSession(actor)) return null;
  if (editor.population === 'seller' && actor.sellerId === null) return null;
  return {
    accountId: actor.accountId,
    population: editor.population,
    // R6: the seller is the actor's, never input.
    sellerId: editor.population === 'seller' ? actor.sellerId : null,
  };
}

const invalidName = (rule: string): Outcome =>
  err({ code: 'validation.failed', fields: [{ path: 'name', code: rule }] });

const invalidVersion = (): Outcome =>
  err({ code: 'validation.failed', fields: [{ path: 'expectedVersion', code: 'type' }] });

/** A stale throw skips `finish`: log its outcome code, then let the conflict filter answer 409. */
async function loggingStale<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  work: Promise<T>,
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof StaleAggregateError)
      log(logger, msg, context, { outcome: 'conflict.stale' });
    throw error;
  }
}

function log(
  logger: Logger,
  msg: string,
  context: CallContext,
  fields: Record<string, string>,
): void {
  // Ids and codes only: never the role's name or a key list (R5).
  logger.log({
    msg,
    ...fields,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * Create a custom role (`.role.create`). With `review` (the platform editor only), the creation
 * opens its review in Admin Inbox › System requests in the same unit (owner decision of 18 Nov
 * 2026: a create goes live at once and is reviewed after), with the admin's `note`; a refusal (a
 * missing note) rolls the creation back.
 */
export async function createCustomRole(
  deps: RoleEditorDependencies,
  editor: RoleEditorScope,
  logger: Logger,
  context: CallContext,
  input: CreateRoleInput,
  review?: SystemRequestRecorder,
  stepUp?: AdminStepUpSpend,
): Promise<Outcome> {
  const { market } = context;
  const self = subjectOf(context, editor);
  const finish = (result: Outcome): Outcome => {
    log(logger, `identity.create-${editor.scope}-role`, context, {
      outcome: result.ok ? result.value.code : result.error.code,
    });
    return result;
  };
  if (self === null) return finish(err({ code: 'access.denied' }));
  // A platform change always spends the admin's fresh code (#491): a caller without one fails closed.
  if (editor.scope === 'platform' && stepUp === undefined) {
    return finish(err({ code: 'access.unavailable' }));
  }
  const name = parseRoleName(input?.name);
  if (!name.ok) return finish(invalidName(name.error.rule));
  const keys = parseRoleKeys(input.permissionKeys, editor.scope, deps.permissions);
  if (!keys.ok) return finish(err(keys.error));
  // Fail closed while the Market configures no limit (identity design 2.3).
  const limit = deps.policy.customRoleLimit(market, editor.scope);
  if (limit === null) return finish(err({ code: 'access.unavailable' }));
  const owner = self.sellerId;
  return finish(
    await deps.unitOfWork.run(
      market,
      async (): Promise<Outcome> => {
        const acting = await readActingGrants(deps, market, self, [], [editor.createKey]);
        if (acting === null) return err({ code: 'access.denied' });
        const id = deps.ids.next<'Role'>();
        const granted = customRoleGrantVerdict(acting.actor, editor.scope, keys.value, deps, id);
        if (!granted.ok) {
          log(logger, `identity.create-${editor.scope}-role.not-grantable`, context, {
            reason: granted.error.reason,
          });
          return err({ code: 'role.not-grantable' });
        }
        if (
          await deps.roles.nameTaken(market, editor.scope, owner, normalizeRoleName(name.value))
        ) {
          return err({ code: 'role.name-taken' });
        }
        if ((await deps.roles.countCustom(market, editor.scope, owner)) >= limit) {
          return err({ code: 'role.limit' });
        }
        // The platform editor spends the admin's fresh code right before the change (#491).
        if (stepUp !== undefined) {
          const spent = await spendAdminStepUp(stepUp, context);
          if (!spent.ok) return err(spent.error);
        }
        const role = Role.createCustom({
          id,
          marketId: market.marketId,
          scope: editor.scope,
          sellerId: owner,
          name: name.value,
          permissionKeys: keys.value,
          now: deps.clock.now(),
        });
        await deps.roles.addCustom(market, role);
        await deps.outbox.append(context, role.pendingEvents);
        await deps.audit.record(
          context,
          RoleCreatedAudit.entry(id, {
            after: { scope: editor.scope, sellerId: owner, addedKeys: [...keys.value] },
          }),
        );
        if (review === undefined) return ok({ code: 'role.created', roleId: id });
        const opened = await openPeopleReview(review, context, {
          subjectKind: PLATFORM_ROLE_CREATION_SUBJECT_KIND,
          subjectRef: id,
          before: NOTHING_BEFORE,
          after: { exists: true, name: name.value, permissionKeys: [...keys.value] },
          note: input.note,
        });
        if (!opened.ok) return err(opened.error);
        return ok({ code: 'role.created', roleId: id, request: opened.value });
      },
      { isolation: 'serializable' },
    ),
  );
}

/**
 * Edit a custom role (`.role.edit`): its name and its whole key set. With `review` (the platform
 * editor only), the edit opens its review in Admin Inbox › System requests in the same unit, with
 * the values `{ name, permissionKeys }` before and after and the admin's `note`; a refusal (a
 * missing note) rolls the edit back.
 */
export async function editCustomRole(
  deps: RoleEditorDependencies,
  editor: RoleEditorScope,
  logger: Logger,
  context: CallContext,
  input: EditRoleInput,
  review?: SystemRequestRecorder,
  stepUp?: AdminStepUpSpend,
): Promise<Outcome> {
  const { market } = context;
  const self = subjectOf(context, editor);
  const finish = (result: Outcome): Outcome => {
    log(logger, `identity.edit-${editor.scope}-role`, context, {
      outcome: result.ok ? result.value.code : result.error.code,
    });
    return result;
  };
  if (self === null) return finish(err({ code: 'access.denied' }));
  // A platform change always spends the admin's fresh code (#491): a caller without one fails closed.
  if (editor.scope === 'platform' && stepUp === undefined) {
    return finish(err({ code: 'access.unavailable' }));
  }
  const name = parseRoleName(input?.name);
  if (!name.ok) return finish(invalidName(name.error.rule));
  const keys = parseRoleKeys(input.permissionKeys, editor.scope, deps.permissions);
  if (!keys.ok) return finish(err(keys.error));
  if (!isVersion(input.expectedVersion)) return finish(invalidVersion());
  const isDeclared = (key: string): boolean => deps.permissions.get(key) !== undefined;
  return finish(
    await loggingStale(
      logger,
      `identity.edit-${editor.scope}-role`,
      context,
      deps.unitOfWork.run(
        market,
        async (): Promise<Outcome> => {
          const acting = await readActingGrants(deps, market, self, [], [editor.editKey]);
          if (acting === null) return err({ code: 'access.denied' });
          const role = await deps.roles.findById(market, input.roleId);
          if (role === null || !roleIsInActorsReach(role, self))
            return err({ code: 'role.unknown' });
          // After the reach check, so a role outside it stays "not found" whatever the version.
          if (role.state.version !== input.expectedVersion) {
            throw new StaleAggregateError('role', role.state.id);
          }
          // The actor must dominate the role as it stands (R1, R11), then as it will be.
          const editable = roleEditVerdict(acting.actor, role, deps);
          if (!editable.ok) {
            if (editable.error.code === 'role.not-grantable') {
              log(logger, `identity.edit-${editor.scope}-role.not-grantable`, context, {
                reason: editable.error.reason,
              });
            }
            return err({ code: editable.error.code as 'role.read-only' | 'role.not-grantable' });
          }
          const granted = customRoleGrantVerdict(
            acting.actor,
            editor.scope,
            keys.value,
            deps,
            role.state.id,
          );
          if (!granted.ok) {
            log(logger, `identity.edit-${editor.scope}-role.not-grantable`, context, {
              reason: granted.error.reason,
            });
            return err({ code: 'role.not-grantable' });
          }
          const sameKeys =
            role.state.permissionKeys.length === keys.value.length &&
            role.state.permissionKeys.every((key, index) => key === keys.value[index]);
          if (sameKeys && role.state.name === name.value) {
            return ok({
              code: 'role.unchanged',
              roleId: role.state.id,
              ...(review === undefined ? {} : { request: null }),
            });
          }
          if (
            role.nameNormalized !== normalizeRoleName(name.value) &&
            (await deps.roles.nameTaken(
              market,
              editor.scope,
              self.sellerId,
              normalizeRoleName(name.value),
              role.state.id,
            ))
          ) {
            return err({ code: 'role.name-taken' });
          }
          if (stepUp !== undefined) {
            const spent = await spendAdminStepUp(stepUp, context);
            if (!spent.ok) return err(spent.error);
          }
          const edit = role.edit({
            name: name.value,
            permissionKeys: keys.value,
            isDeclared,
            now: deps.clock.now(),
          });
          await deps.roles.saveCustom(market, edit);
          if (role.state.scope === 'platform') {
            await endUnpermittedActingSessions(deps, context, deps.clock.now());
          }
          await deps.outbox.append(context, edit.role.pendingEvents);
          await deps.audit.record(
            context,
            RoleUpdatedAudit.entry(role.state.id, {
              after: {
                scope: editor.scope,
                sellerId: role.state.sellerId,
                addedKeys: [...edit.addedKeys],
                removedKeys: [...edit.removedKeys],
                renamed: edit.renamed,
              },
            }),
          );
          if (review === undefined) return ok({ code: 'role.updated', roleId: role.state.id });
          const opened = await openPeopleReview(review, context, {
            subjectKind: PLATFORM_ROLE_SUBJECT_KIND,
            subjectRef: role.state.id,
            before: {
              name: role.state.name ?? null,
              permissionKeys: [...role.state.permissionKeys],
            },
            after: { name: name.value, permissionKeys: [...keys.value] },
            note: input.note,
          });
          if (!opened.ok) return err(opened.error);
          return ok({ code: 'role.updated', roleId: role.state.id, request: opened.value });
        },
        { isolation: 'serializable' },
      ),
    ),
  );
}

/** Delete a custom role nobody holds (`.role.delete`), at once (the seller editor). */
export async function deleteCustomRole(
  deps: RoleEditorDependencies,
  editor: RoleEditorScope,
  logger: Logger,
  context: CallContext,
  input: DeleteRoleInput,
): Promise<Outcome> {
  // Without a proposer nothing waits for approval: the answer is always a RoleWritten.
  return (await deleteOrProposeCustomRole(deps, editor, logger, context, input)) as Outcome;
}

/**
 * Delete a custom role nobody holds (`.role.delete`). With `proposer` (the platform editor only),
 * where the Market reviews area people the delete waits for another admin's approval (owner
 * decision of 18 Nov 2026): after every check of the delete, the unit files the proposal with the
 * role as it stands and the admin's `note`, and writes nothing else (`role.delete-requested`);
 * the approval runs the deletion applier (people-creations.ts). Where the area is off, the role is
 * deleted at once as before.
 */
export async function deleteOrProposeCustomRole(
  deps: RoleEditorDependencies,
  editor: RoleEditorScope,
  logger: Logger,
  context: CallContext,
  input: DeleteRoleInput,
  proposer?: SystemActionProposer,
  stepUp?: AdminStepUpSpend,
): Promise<DeleteOutcome> {
  const { market } = context;
  const self = subjectOf(context, editor);
  const finish = (result: DeleteOutcome): DeleteOutcome => {
    log(logger, `identity.delete-${editor.scope}-role`, context, {
      outcome: result.ok ? result.value.code : result.error.code,
    });
    return result;
  };
  if (self === null) return finish(err({ code: 'access.denied' }));
  // A platform change always spends the admin's fresh code (#491): a caller without one fails closed.
  if (editor.scope === 'platform' && stepUp === undefined) {
    return finish(err({ code: 'access.unavailable' }));
  }
  if (!isVersion(input?.expectedVersion)) return finish(invalidVersion());
  const isDeclared = (key: string): boolean => deps.permissions.get(key) !== undefined;
  return finish(
    await loggingStale(
      logger,
      `identity.delete-${editor.scope}-role`,
      context,
      deps.unitOfWork.run(
        market,
        async (): Promise<DeleteOutcome> => {
          const acting = await readActingGrants(deps, market, self, [], [editor.deleteKey]);
          if (acting === null) return err({ code: 'access.denied' });
          const role = await deps.roles.findById(market, input.roleId);
          if (role === null || !roleIsInActorsReach(role, self))
            return err({ code: 'role.unknown' });
          if (role.state.version !== input.expectedVersion) {
            throw new StaleAggregateError('role', role.state.id);
          }
          const held = (await deps.assignments.heldRoles(market, [role.state.id])).has(
            role.state.id,
          );
          const deletable = roleDeleteVerdict(acting.actor, role, held, deps);
          if (!deletable.ok) {
            if (deletable.error.code === 'role.not-grantable') {
              log(logger, `identity.delete-${editor.scope}-role.not-grantable`, context, {
                reason: deletable.error.reason,
              });
            }
            return err({ code: deletable.error.code });
          }
          // Before the proposal too: filing a delete for approval is the admin's change.
          if (stepUp !== undefined) {
            const spent = await spendAdminStepUp(stepUp, context);
            if (!spent.ok) return err(spent.error);
          }
          if (proposer !== undefined) {
            const proposed = await proposePeopleAction(proposer, context, {
              subjectKind: PLATFORM_ROLE_DELETION_SUBJECT_KIND,
              subjectRef: role.state.id,
              before: deletionBefore(role),
              after: { action: 'delete' },
              note: input.note,
            });
            if (!proposed.ok) return err(proposed.error);
            if (proposed.value !== null) {
              return ok({
                code: 'role.delete-requested',
                roleId: role.state.id,
                request: proposed.value,
              });
            }
          }
          const removed = role.remove({ isDeclared, now: deps.clock.now() });
          await deps.roles.deleteCustom(market, removed);
          await deps.outbox.append(context, removed.pendingEvents);
          await deps.audit.record(
            context,
            RoleDeletedAudit.entry(role.state.id, {
              before: {
                scope: editor.scope,
                sellerId: role.state.sellerId,
                removedKeys: role.state.permissionKeys.filter(isDeclared),
              },
            }),
          );
          return ok({
            code: 'role.deleted',
            roleId: role.state.id,
            ...(proposer === undefined ? {} : { request: null }),
          });
        },
        { isolation: 'serializable' },
      ),
    ),
  );
}

/**
 * The values before of a platform role's delete proposal: the role as it stands when asked. The
 * applier deletes only a role that still holds exactly these (its name, keys and version).
 */
export function deletionBefore(role: Role): {
  readonly name: string | null;
  readonly permissionKeys: string[];
  readonly version: number;
} {
  return {
    name: role.state.name ?? null,
    permissionKeys: [...role.state.permissionKeys],
    version: role.state.version,
  };
}
