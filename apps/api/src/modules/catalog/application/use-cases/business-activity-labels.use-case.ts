import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CatalogValidationFailed } from '../../contracts/catalog.facade';
import {
  MAX_ACTIVITY_LABEL_IDS,
  type BusinessActivityLabel,
} from '../../contracts/catalog-activities.facade';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';

export interface BusinessActivityLabelsInput {
  readonly activityIds: readonly string[];
}

export interface BusinessActivityLabelsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityReader: BusinessActivityReader;
  readonly policy: CatalogMarketPolicy;
}

/**
 * `businessActivityLabels` (business activities v2 phase 3): the code and the name in the
 * Market's default locale of the requested activities, in any status, for `sellers` to write the
 * Requests file and its mails. Rule `anonymous`: activity names are shown to every seller already;
 * nothing else is read or returned. In-process only. An unknown id is absent. One read-only unit.
 */
export class BusinessActivityLabelsQuery extends UseCase<
  BusinessActivityLabelsInput,
  ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityLabel>,
  CatalogValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-labels',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityLabelsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityLabelsInput,
  ): Promise<
    Result<ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityLabel>, CatalogValidationFailed>
  > {
    if (!Array.isArray(input?.activityIds)) {
      return err({ code: 'validation.failed', fields: [{ path: 'activityIds', code: 'type' }] });
    }
    const requested = new Set<Id<'BusinessActivity'>>();
    for (const value of input.activityIds as readonly unknown[]) {
      const id = typeof value === 'string' ? parseId<'BusinessActivity'>(value) : null;
      if (id === null || !id.ok) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'activityIds', code: 'format' }],
        });
      }
      requested.add(id.value);
    }
    if (requested.size > MAX_ACTIVITY_LABEL_IDS) {
      return err({ code: 'validation.failed', fields: [{ path: 'activityIds', code: 'length' }] });
    }
    if (requested.size === 0) return ok(new Map());
    const { market } = context;
    const defaultLocale = this.deps.policy.locales(market).default;
    return this.deps.unitOfWork.run<
      ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityLabel>,
      CatalogValidationFailed
    >(
      market,
      async () => {
        const states = await this.deps.activityReader.byIds(market, [...requested]);
        return ok(
          new Map(
            states.map((state) => [
              state.id,
              {
                code: state.code,
                name:
                  state.names.find((entry) => entry.locale === defaultLocale)?.name ??
                  state.names[0]?.name ??
                  state.code,
                active: state.status === 'active',
              },
            ]),
          ),
        );
      },
      { readOnly: true },
    );
  }
}
