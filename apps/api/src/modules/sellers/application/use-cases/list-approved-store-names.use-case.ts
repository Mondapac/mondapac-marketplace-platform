import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_BULK_SELLER_IDS } from '../../contracts/sellers.facade';
import type { StoreProfileRepository } from '../ports/store-profile.repository';

export type ApprovedStoreNamesView = ReadonlyMap<Id<'Seller'>, string>;

export interface ApprovedStoreNamesFailure {
  readonly code: 'sellers.unavailable';
}

export interface ListApprovedStoreNamesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly storeProfiles: StoreProfileRepository;
}

const logger = new Logger('ListApprovedStoreNames');

/**
 * `approvedStoreNames`: the approved public store name of every seller of the Market, for an admin
 * list that another module keeps and that is searched and sorted by store name. The names are
 * public, so the rule is `anonymous`, and the gate then hides who asks: that only an admin gets
 * the whole list is checked by the facade method, the one way in (not over HTTP). More sellers
 * than one bulk read holds, or a failed read, is `sellers.unavailable`: never a cut list.
 */
export class ListApprovedStoreNames extends UseCase<
  Record<string, never>,
  ApprovedStoreNamesView,
  ApprovedStoreNamesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.list-approved-store-names',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ListApprovedStoreNamesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ApprovedStoreNamesView, ApprovedStoreNamesFailure>> {
    const { market } = context;
    const failed = (reason: string, error?: unknown) => {
      logger.error({
        msg: `sellers.list-approved-store-names.${reason}`,
        ...(error === undefined ? {} : { error: error instanceof Error ? error.name : 'unknown' }),
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' as const });
    };
    try {
      const read = await this.deps.unitOfWork.run<ApprovedStoreNamesView, never>(
        market,
        async () =>
          ok(await this.deps.storeProfiles.listApprovedStoreNames(market, MAX_BULK_SELLER_IDS + 1)),
        { readOnly: true },
      );
      if (!read.ok) return failed('read-failed');
      return read.value.size > MAX_BULK_SELLER_IDS ? failed('too-many-sellers') : read;
    } catch (error) {
      return failed('read-failed', error);
    }
  }
}
