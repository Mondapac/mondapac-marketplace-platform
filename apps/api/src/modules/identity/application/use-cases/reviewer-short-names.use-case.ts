import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { shortDisplayName } from '../../domain/display-name';
import type { AccountRepository } from '../ports/account.repository';
import type { CustomerShortNameView } from './customer-short-names.use-case';

/** At most one page of reviews (the reviews page size is far below this). */
export const MAX_REVIEWER_IDS = 100;

export interface ReviewerShortNamesInput {
  readonly accountIds: readonly string[];
}

export type ReviewerShortNamesFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
};

export interface ReviewerShortNamesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  /**
   * The Market's content filter: a short name with a blocked word (one saved before the word was
   * listed) is left out, so the review shows "Verified buyer" (unified blocked words phase 4).
   */
  readonly contentFilter: Pick<ContentFilter, 'isBlocked'>;
}

/**
 * `reviewerShortNames` (buyer reviews v2 phase 2): per customer account, the short form of its
 * display name ("Maryam R."), for the public review list. Rule `anonymous`: the public page has
 * no signed-in actor. It is in-process only (never over HTTP) and the caller, `reviews`, asks only
 * for authors of PUBLISHED, NON-anonymous reviews; account ids are random and never listed. Only
 * the first name (cut at a few characters) and the initial of the last word leave identity: never
 * the full name, the address or the status. Up to 100 ids; a malformed id is skipped; another
 * Market's account, another population's and a nameless account are absent. One read-only unit,
 * nothing logged (the names are PERSONAL DATA).
 */
export class ReviewerShortNames extends UseCase<
  ReviewerShortNamesInput,
  readonly CustomerShortNameView[],
  ReviewerShortNamesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.reviewer-short-names',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewerShortNamesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewerShortNamesInput,
  ): Promise<Result<readonly CustomerShortNameView[], ReviewerShortNamesFailure>> {
    const raw = input?.accountIds as unknown;
    if (!Array.isArray(raw) || raw.length > MAX_REVIEWER_IDS) {
      return err({ code: 'validation.failed', fields: [{ path: 'accountIds', code: 'length' }] });
    }
    const ids = new Set<Id<'Account'>>();
    for (const value of raw as readonly unknown[]) {
      const parsed = typeof value === 'string' ? parseId<'Account'>(value) : null;
      if (parsed !== null && parsed.ok) ids.add(parsed.value);
    }
    if (ids.size === 0) return ok([]);
    return this.deps.unitOfWork.run(
      context.market,
      async () => {
        const rows = await this.deps.accounts.customerSummaries(context.market, [...ids]);
        const names: CustomerShortNameView[] = [];
        for (const row of rows) {
          const shortName = shortDisplayName(row.displayName);
          if (shortName !== null && !this.deps.contentFilter.isBlocked(context.market, shortName)) {
            names.push({ accountId: row.id, shortName });
          }
        }
        return ok(names);
      },
      { readOnly: true },
    );
  }
}
