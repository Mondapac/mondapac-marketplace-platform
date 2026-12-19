import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CatalogValidationFailed } from '../../contracts/catalog.facade';
import {
  MAX_ACTIVITY_IDS,
  type BusinessActivityReviewChecklist,
} from '../../contracts/catalog-activities.facade';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';

export interface BusinessActivityReviewChecklistsInput {
  readonly activityIds: readonly string[];
}

export interface BusinessActivityReviewChecklistsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityReader: BusinessActivityReader;
  readonly policy: CatalogMarketPolicy;
}

/**
 * `businessActivityReviewChecklists` (business activities v2, phase 5; ADR-0040 decision 4): the
 * review checklist of each requested activity, in any status, with the activity's code and
 * default-locale name, for `sellers` to show a reviewer what to tick and to require the ticks on
 * approval. Rule `anonymous`: checklist items are short admin-written checks, never personal data
 * or a certification; the answer goes to in-process callers only, never over HTTP. An unknown id
 * is absent. More than {@link MAX_ACTIVITY_IDS} distinct ids, or a malformed one, is
 * `validation.failed`. One read-only unit.
 */
export class BusinessActivityReviewChecklistsQuery extends UseCase<
  BusinessActivityReviewChecklistsInput,
  ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityReviewChecklist>,
  CatalogValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-review-checklists',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityReviewChecklistsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityReviewChecklistsInput,
  ): Promise<
    Result<
      ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityReviewChecklist>,
      CatalogValidationFailed
    >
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
    if (requested.size > MAX_ACTIVITY_IDS) {
      return err({ code: 'validation.failed', fields: [{ path: 'activityIds', code: 'length' }] });
    }
    if (requested.size === 0) return ok(new Map());
    const { market } = context;
    const defaultLocale = this.deps.policy.locales(market).default;
    return this.deps.unitOfWork.run<
      ReadonlyMap<Id<'BusinessActivity'>, BusinessActivityReviewChecklist>,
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
                items: state.reviewChecklist.map((item) => ({ id: item.id, text: item.text })),
              },
            ]),
          ),
        );
      },
      { readOnly: true },
    );
  }
}
