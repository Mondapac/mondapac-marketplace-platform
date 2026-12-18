import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FEATURE_SET_CORE_ATTRIBUTES } from '../../domain/attribute-family';
import { FOOD_FACTS_ATTRIBUTES } from '../../domain/food-facts';
import { countryListOptions, ORIGIN_ATTRIBUTE } from '../../domain/iso-countries';
import { ATTRIBUTE_LOAD_MAX } from '../attributes/attribute-admin-views';
import type { CheckClaimText } from '../claim-text/check-claim-text.service';
import { checkSeedTexts, type SeedClaimRefusal } from '../claim-text/seed-claim-check';
import type { AttributeAdminReader } from '../ports/attribute-admin.reader';
import type { AttributeDefinitionStore } from '../ports/attribute-definition.store';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { FeatureSetStore } from '../ports/feature-set.store';

export interface UpgradeCoreGroupsOutput {
  /**
   * The country of origin's step to the country list: `converted` by this run, `current` when it
   * already is a select (or has no definition yet), `refused` when the domain or the database
   * would not take it (logged by code), `raced` when an admin saved it meanwhile.
   */
  readonly origin: 'converted' | 'current' | 'refused' | 'raced';
  /** Families given a new revision with the current Core by this run; 0 once all have it. */
  readonly revised: number;
  /** Families left as they are because their groups cannot be upgraded (logged by code). */
  readonly refused: number;
  /** Core members with no active definition in the Market: nothing is revised until they exist. */
  readonly missing: readonly string[];
  /** True when an admin saved a family during the run: the next run picks it up. */
  readonly raced: boolean;
}

export type UpgradeCoreGroupsFailure = { readonly code: 'access.denied' } | SeedClaimRefusal;

export interface UpgradeCoreGroupsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly featureSetStore: FeatureSetStore;
  readonly attributeStore: AttributeDefinitionStore;
  readonly attributeAdminReader: AttributeAdminReader;
  readonly check: CheckClaimText;
  readonly policy: CatalogMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

type Origin = UpgradeCoreGroupsOutput['origin'];

/**
 * The Core upgrade (core group plan, phase 3). First the country of origin: a definition still
 * holding free text becomes the country list (a select of the ISO 3166 codes and "Multiple
 * countries", labelled per Market locale from the runtime's locale data) through
 * `AttributeDefinition.convertTextToSelect`, as a system revision; every label passes the
 * claim-text check as the system first (a match or an unavailable check refuses the run, as a seed
 * does). Then it brings every active feature set of the Market,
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
    // The feature sets first: admin saves need the current Core, and that must not wait on the
    // claim check the country list conversion needs (review A1 on PR 1833).
    const families = await this.#families(context);
    if (!families.ok) return families;
    const origin = await this.#originToCountryList(context);
    if (!origin.ok) return origin;
    return ok({ origin: origin.value, ...families.value });
  }

  async #originToCountryList(context: CallContext): Promise<Result<Origin, SeedClaimRefusal>> {
    const { market } = context;
    const { unitOfWork, attributeStore, attributeAdminReader, check, policy, clock, ids } =
      this.deps;
    const found = await unitOfWork.run(
      market,
      async () =>
        ok(
          (await attributeAdminReader.definitions(market, ATTRIBUTE_LOAD_MAX)).find(
            (definition) => definition.code === ORIGIN_ATTRIBUTE,
          ) ?? null,
        ),
      { readOnly: true },
    );
    if (!found.ok) return ok('current');
    const record = found.value;
    if (record === null || record.dataType !== 'text' || record.status !== 'active') {
      return ok('current');
    }
    let locales: readonly string[];
    try {
      const known = policy.locales(market);
      locales = [known.default, ...known.supported.filter((locale) => locale !== known.default)];
    } catch {
      return err({ code: 'seed.claim-text-unavailable', places: [] });
    }
    const options = countryListOptions(locales);
    // A definition the conversion would refuse (made material, say) is told before the claim
    // check, so an hourly run does not send every label again for nothing (review A2 on PR 1833).
    const current = await unitOfWork.run(
      market,
      async () => ok(await attributeStore.findById(market, record.id)),
      { readOnly: true },
    );
    if (!current.ok || current.value === null) return ok('current');
    const trial = current.value.convertTextToSelect({
      revisionId: ids.next<'AttributeDefinitionRevision'>(),
      options,
      now: clock.now(),
    });
    if (!trial.ok) {
      this.#logger.warn({
        msg: 'catalog.upgrade-core-groups.origin-refused',
        code: trial.error.code,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return ok('refused');
    }
    // Outside any unit: the check is a facade call (P 3.1 row 5).
    const checked = await checkSeedTexts(
      check,
      policy,
      context,
      options.flatMap((option) =>
        Object.entries(option.labels).map(([locale, text]) => ({
          field: 'attribute-definition.option-label' as const,
          ref: `${ORIGIN_ATTRIBUTE}-${option.code}`.slice(0, 64),
          locale,
          text,
        })),
      ),
    );
    if (!checked.ok) {
      this.#logger.error({
        msg: 'catalog.upgrade-core-groups.claim-text',
        code: checked.error.code,
        places: checked.error.places.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return checked;
    }
    try {
      return await unitOfWork.run<Origin, never>(market, async () => {
        const definition = await attributeStore.findById(market, record.id);
        if (definition === null || definition.state.dataType !== 'text') return ok('current');
        const next = definition.convertTextToSelect({
          revisionId: ids.next<'AttributeDefinitionRevision'>(),
          options,
          now: clock.now(),
        });
        if (!next.ok) {
          this.#logger.warn({
            msg: 'catalog.upgrade-core-groups.origin-refused',
            code: next.error.code,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
          return ok('refused');
        }
        await attributeStore.saveSystemConversion(market, next.value);
        return ok('converted');
      });
    } catch (error) {
      if (error instanceof StaleAggregateError) return ok('raced');
      throw error;
    }
  }

  async #families(
    context: CallContext,
  ): Promise<Result<Omit<UpgradeCoreGroupsOutput, 'origin'>, never>> {
    const { market } = context;
    const { unitOfWork, featureSetStore, attributeAdminReader, ids } = this.deps;
    try {
      return await unitOfWork.run<Omit<UpgradeCoreGroupsOutput, 'origin'>, never>(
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
          const foodFactsReady = FOOD_FACTS_ATTRIBUTES.every((code) => active.has(code));
          let revised = 0;
          let refused = 0;
          for (const record of await attributeAdminReader.featureSets(market, ATTRIBUTE_LOAD_MAX)) {
            if (record.status !== 'active') continue;
            const family = await featureSetStore.findById(market, record.id);
            if (family === null) continue;
            const next = family.upgradeCore({
              revisionId: ids.next<'AttributeFamilyRevision'>(),
              foodFactsReady,
            });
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
