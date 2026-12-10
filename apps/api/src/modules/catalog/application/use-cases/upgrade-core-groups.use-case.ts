import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FEATURE_SET_CORE_ATTRIBUTES } from '../../domain/attribute-family';
import { ATTRIBUTE_LOAD_MAX } from '../attributes/attribute-admin-views';
import type { AttributeAdminReader } from '../ports/attribute-admin.reader';
import type { FeatureSetStore } from '../ports/feature-set.store';

export interface UpgradeCoreGroupsOutput {
  /** Families given a new revision with the current Core by this run; 0 once all have it. */
  readonly revised: number;
  /** Families left as they are because their groups cannot be upgraded (logged by code). */
  readonly refused: number;
  /** Core members with no active definition in the Market: nothing is revised until they exist. */
  readonly missing: readonly string[];
  /** True when an admin saved a family during the run: the next run picks it up. */
  readonly raced: boolean;
}

export type UpgradeCoreGroupsFailure = { readonly code: 'access.denied' };

export interface UpgradeCoreGroupsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly featureSetStore: FeatureSetStore;
  readonly attributeAdminReader: AttributeAdminReader;
  readonly ids: IdGenerator;
}

/**
 * The Core upgrade (core group plan, phase 3): brings every active feature set of the Market,
 * the seeded `default` family included, to the current Core group (brand, country of origin,
 * manufacturer or responsible party) by writing its next revision through the domain
 * (`AttributeFamily.upgradeCore`), insert-only, as the system (author kind `seed`). Rule `system`,
 * per hosted Market at worker start and then hourly. It writes nothing until every Core member
 * has an active definition in the Market (the attribute seed creates them; a Market without one
 * logs the missing codes and stays as it is). A family already current is left alone, so a second
 * run changes nothing. Product revisions are never touched: a product meets the new groups at its
 * next submit, and no Core member it gains is required (the brand already was).
 */
export class UpgradeCoreGroups extends UseCase<
  Record<string, never>,
  UpgradeCoreGroupsOutput,
  UpgradeCoreGroupsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.upgrade-core-groups',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('UpgradeCoreGroups');

  constructor(
    gate: UseCaseGate,
    private readonly deps: UpgradeCoreGroupsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<UpgradeCoreGroupsOutput, UpgradeCoreGroupsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, featureSetStore, attributeAdminReader, ids } = this.deps;
    try {
      return await unitOfWork.run<UpgradeCoreGroupsOutput, UpgradeCoreGroupsFailure>(
        market,
        async () => {
          const definitions = await attributeAdminReader.definitions(market, ATTRIBUTE_LOAD_MAX);
          const active = new Set(
            definitions
              .filter((definition) => definition.status === 'active')
              .map((definition) => definition.code),
          );
          const missing = FEATURE_SET_CORE_ATTRIBUTES.filter((code) => !active.has(code));
          if (missing.length > 0) {
            this.#logger.warn({
              msg: 'catalog.upgrade-core-groups.definitions-missing',
              missing,
              marketId: market.marketId,
              correlationId: context.correlationId,
            });
            return ok({ revised: 0, refused: 0, missing, raced: false });
          }
          let revised = 0;
          let refused = 0;
          for (const record of await attributeAdminReader.featureSets(market, ATTRIBUTE_LOAD_MAX)) {
            if (record.status !== 'active') continue;
            const family = await featureSetStore.findById(market, record.id);
            if (family === null) continue;
            const next = family.upgradeCore({ revisionId: ids.next<'AttributeFamilyRevision'>() });
            if (!next.ok) {
              refused += 1;
              this.#logger.warn({
                msg: 'catalog.upgrade-core-groups.refused',
                code: next.error.code,
                familyId: record.id,
                marketId: market.marketId,
                correlationId: context.correlationId,
              });
              continue;
            }
            if (next.value === null) continue;
            await featureSetStore.saveSystemRevision(market, next.value);
            revised += 1;
          }
          return ok({ revised, refused, missing: [], raced: false });
        },
      );
    } catch (error) {
      // An admin saved a family between the read and the write: nothing of this run is kept,
      // and the next run starts from the admin's revision.
      if (error instanceof StaleAggregateError) {
        return ok({ revised: 0, refused: 0, missing: [], raced: true });
      }
      throw error;
    }
  }
}
