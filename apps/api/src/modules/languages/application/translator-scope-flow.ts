import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { TranslatorScopeRemoved, TranslatorScopeSet } from '../domain/audit';
import type { SupportedLanguageCode } from '../domain/supported-languages';
import {
  accessOf,
  NO_ACCESS,
  parseScopeLanguages,
  parseScopeSurfaces,
  type TranslatorAccess,
} from '../domain/translator-scope';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { LanguageManagerCheck, TranslatorAccessReader } from './ports/translator-access';
import type {
  TranslatorScopeRecord,
  TranslatorScopeRepository,
} from './ports/translator-scope.repository';

// The scope of a translator's account (ADR-0068): which languages, on which surfaces. An admin who
// manages languages writes it; every use case that shows or writes a translation to a person reads it.

const logger = new Logger('TranslatorScopeFlow');

/** {@link TranslatorAccessReader} from the scope row and the account's own permissions. */
export class StoreTranslatorAccess implements TranslatorAccessReader {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly scopes: TranslatorScopeRepository,
    private readonly managers: LanguageManagerCheck,
  ) {}

  accessOf(context: CallContext): Promise<TranslatorAccess> {
    return this.read(context, (accountId) => this.managers.managesLanguages(context, accountId));
  }

  limitOf(context: CallContext): Promise<TranslatorAccess> {
    return this.read(context, () => Promise.resolve(true));
  }

  private async read(
    context: CallContext,
    unlimited: (accountId: Id<'Account'>) => Promise<boolean>,
  ): Promise<TranslatorAccess> {
    const accountId = adminAccountId(context);
    if (accountId === null) return NO_ACCESS;
    try {
      const scope = await this.unitOfWork.run<TranslatorScopeRecord | null, never>(
        context.market,
        async () => ok(await this.scopes.find(context.market, accountId)),
        { readOnly: true },
      );
      if (!scope.ok) return NO_ACCESS;
      if (scope.value !== null) return accessOf(scope.value, false);
      return accessOf(null, await unlimited(accountId));
    } catch {
      logger.warn({
        msg: 'languages.translator-access-unreadable',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return NO_ACCESS;
    }
  }
}

export interface TranslatorScopeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly scopes: TranslatorScopeRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type TranslatorScopeFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'languages.scope-not-found' }
  /** Someone else changed the scope first: reload. */
  | { readonly code: 'languages.conflict' }
  /** Nobody sets or removes their own scope. */
  | { readonly code: 'languages.own-scope' }
  | { readonly code: 'access.unavailable' };

export function listTranslatorScopes(
  deps: TranslatorScopeDependencies,
  context: CallContext,
): Promise<Result<readonly TranslatorScopeRecord[], TranslatorScopeFailure>> {
  return deps.unitOfWork.run<readonly TranslatorScopeRecord[], TranslatorScopeFailure>(
    context.market,
    async () => ok(await deps.scopes.list(context.market)),
    { readOnly: true },
  );
}

/** The account of a request, or the refusal: an id that is no id, or the asking admin's own. */
function accountOf(
  adminId: Id<'Account'>,
  raw: unknown,
  fields: FieldIssue[],
): Result<Id<'Account'> | null, TranslatorScopeFailure> {
  const parsed = typeof raw === 'string' ? parseId<'Account'>(raw) : null;
  if (parsed === null || !parsed.ok) {
    fields.push({ path: 'accountId', code: 'value' });
    return ok(null);
  }
  return parsed.value === adminId ? err({ code: 'languages.own-scope' }) : ok(parsed.value);
}

/** What the audit row keeps of the scope before a change; an account without one had nothing. */
const scopeFields = (scope: TranslatorScopeRecord | null) => ({
  languages: (scope?.languages ?? []) as readonly SupportedLanguageCode[],
  surfaces: scope?.surfaces ?? [],
});

const isVersion = (value: unknown, least: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= least;

export interface SetTranslatorScopeInput {
  readonly accountId?: unknown;
  readonly languages?: unknown;
  readonly surfaces?: unknown;
  /** The version the admin saw; 0 when the account has no scope yet. */
  readonly expectedVersion?: unknown;
}

/**
 * Sets what an account may translate. The account is not looked up: a scope gives nothing by itself,
 * it only limits an account that holds the translation permissions.
 */
export async function setTranslatorScope(
  deps: TranslatorScopeDependencies,
  context: CallContext,
  input: SetTranslatorScopeInput,
): Promise<Result<TranslatorScopeRecord, TranslatorScopeFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const account = accountOf(adminId, input?.accountId, fields);
  if (!account.ok) return account;
  const languages = parseScopeLanguages(input?.languages);
  if (languages === null) fields.push({ path: 'languages', code: 'value' });
  const surfaces = parseScopeSurfaces(input?.surfaces);
  if (surfaces === null) fields.push({ path: 'surfaces', code: 'value' });
  const seen = input?.expectedVersion;
  if (!isVersion(seen, 0)) fields.push({ path: 'expectedVersion', code: 'type' });
  if (account.value === null || languages === null || surfaces === null || !isVersion(seen, 0)) {
    return err({ code: 'validation.failed', fields });
  }
  const accountId = account.value;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<TranslatorScopeRecord, TranslatorScopeFailure>(
    context.market,
    async () => {
      const existing = await deps.scopes.find(context.market, accountId);
      if ((existing?.version ?? 0) !== seen) return err({ code: 'languages.conflict' });
      const record: TranslatorScopeRecord = {
        accountId,
        languages,
        surfaces,
        version: seen + 1,
        addedAt: existing?.addedAt ?? now,
        updatedAt: now,
        updatedBy: adminId,
      };
      if (!(await deps.scopes.put(context.market, record))) {
        return err({ code: 'languages.conflict' });
      }
      await deps.audit.record(
        context,
        TranslatorScopeSet.entry(accountId, {
          before: scopeFields(existing),
          after: {
            languages: languages as readonly SupportedLanguageCode[],
            surfaces,
            version: record.version,
          },
        }),
      );
      return ok(record);
    },
  );
  logOutcome(context, 'set', result.ok ? 'set' : result.error.code);
  return result;
}

/**
 * Takes a scope away. An account that does not manage the Market's languages can then translate
 * nothing; the account of one who does is no longer limited.
 */
export async function removeTranslatorScope(
  deps: TranslatorScopeDependencies,
  context: CallContext,
  input: { readonly accountId?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<{ readonly removed: true }, TranslatorScopeFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const account = accountOf(adminId, input?.accountId, fields);
  if (!account.ok) return account;
  const seen = input?.expectedVersion;
  if (!isVersion(seen, 1)) fields.push({ path: 'expectedVersion', code: 'type' });
  if (account.value === null || !isVersion(seen, 1)) {
    return err({ code: 'validation.failed', fields });
  }
  const accountId = account.value;
  const result = await deps.unitOfWork.run<{ readonly removed: true }, TranslatorScopeFailure>(
    context.market,
    async () => {
      const existing = await deps.scopes.find(context.market, accountId);
      if (existing === null) {
        return err({ code: 'languages.scope-not-found' });
      }
      if (!(await deps.scopes.remove(context.market, accountId, seen))) {
        return err({ code: 'languages.conflict' });
      }
      await deps.audit.record(
        context,
        TranslatorScopeRemoved.entry(accountId, {
          before: scopeFields(existing),
          after: { version: seen },
        }),
      );
      return ok({ removed: true });
    },
  );
  logOutcome(context, 'removed', result.ok ? 'removed' : result.error.code);
  return result;
}

/** Codes only. */
function logOutcome(context: CallContext, action: string, outcome: string): void {
  logger.log({
    msg: `languages.translator-scope-${action}`,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
