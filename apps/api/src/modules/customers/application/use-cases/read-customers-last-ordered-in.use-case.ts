import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ReadModelDependencies } from '../read-model-dependencies';

/** The most customers one page reads, and the longest time it looks at. */
export const MAX_LAST_ORDERED_PAGE = 500;
export const MAX_LAST_ORDERED_WINDOW_HOURS = 31 * 24;

export interface LastOrderedInput {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

export interface LastOrderedPage {
  /** By account id; may be empty before the end. */
  readonly customers: readonly {
    readonly accountId: Id<'Account'>;
    readonly lastOrderAt: Temporal.Instant;
  }[];
  /** Where the next page starts; null at the end. */
  readonly nextAfter: Id<'Account'> | null;
}

export type LastOrderedFailure = AccessDenied | { readonly code: 'validation.failed' };

/**
 * `customers.read-customers-last-ordered-in`: the active customers whose last confirmed order was
 * from `from` until before `to`, a page at a time (marketing 5.4, the automatic win-back email). A
 * customer who asked for their account to be deleted is left out. Rule `system`; ids and one
 * instant, never an address. Not exposed over HTTP.
 */
export class ReadCustomersLastOrderedIn extends UseCase<
  LastOrderedInput,
  LastOrderedPage,
  LastOrderedFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.read-customers-last-ordered-in',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<ReadModelDependencies, 'unitOfWork' | 'readModels'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { from, to, after, limit: asked }: LastOrderedInput,
  ): Promise<Result<LastOrderedPage, LastOrderedFailure>> {
    const length = to.epochMilliseconds - from.epochMilliseconds;
    if (length <= 0 || length > MAX_LAST_ORDERED_WINDOW_HOURS * 3_600_000) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    const limit = Math.min(Math.max(Math.trunc(asked), 1), MAX_LAST_ORDERED_PAGE);
    return this.deps.unitOfWork.run<LastOrderedPage, LastOrderedFailure>(
      context.market,
      async () => {
        const rows = await this.deps.readModels.lastOrderedPage(
          context.market,
          { from, to },
          after,
          limit,
        );
        return ok({
          customers: rows
            .filter((row) => !row.leaving)
            .map(({ accountId, lastOrderAt }) => ({ accountId, lastOrderAt })),
          nextAfter: rows.length < limit ? null : (rows.at(-1)?.accountId ?? null),
        });
      },
      { readOnly: true },
    );
  }
}
