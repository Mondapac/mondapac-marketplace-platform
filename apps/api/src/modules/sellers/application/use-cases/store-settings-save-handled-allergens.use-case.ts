import { err, ok } from '@mondapac/shared-kernel';
import type { AllergenCode, CallContext, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_SETTINGS_EDIT } from '../../contracts/permissions';
import { HandledAllergensChanged } from '../../domain/audit';
import { HandledAllergensChangedEvent } from '../../domain/events';
import { parseHandledAllergens, sameAllergens } from '../../domain/handled-allergens';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { logDraftOutcome, reserveRateLimits, sellerActorOf } from '../draft/draft-support';
import {
  ruleOf,
  storeSettingsLogger,
  type HandledAllergensSaveFailure,
  type MinimumOrderSaveDependencies,
  type StoreSettingsView,
} from '../store-settings/store-settings';

/** The save's ports: the store settings ones, plus the outbox of `sellers.handled-allergens-changed.v1`. */
export interface HandledAllergensSaveDependencies extends MinimumOrderSaveDependencies {
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

/** The request as the seller sends it: the version the page read and the whole new list. */
export interface HandledAllergensSaveInput {
  readonly expectedVersion?: unknown;
  readonly handledAllergens?: unknown;
}

/**
 * `store-settings.save-handled-allergens` (diet and allergen plan, decision P2): replaces the
 * allergens the seller handles on site, which catalog applies as "may contain" to every fresh
 * product of the seller's own. Rule `permissions [sellers.store-settings.edit]`, approved sellers
 * only; the seller is always `ActorContext.sellerId`. In order: the saves limit is reserved; the
 * list is checked (known codes of the shared list, no repeats, at most 32) and put in the list's
 * order; one read-write unit refuses a stale `expectedVersion` (`conflict.stale`), writes over
 * that version, records `sellers.handled-allergens.changed` with before and after and appends
 * `sellers.handled-allergens-changed.v1` (search re-indexes the seller's Offers; catalog itself reads
 * the list live). A save that changes nothing writes, audits and publishes nothing.
 */
export class StoreSettingsSaveHandledAllergens extends UseCase<
  HandledAllergensSaveInput,
  StoreSettingsView,
  HandledAllergensSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-settings-save-handled-allergens',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_SETTINGS_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: HandledAllergensSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: HandledAllergensSaveInput,
  ): Promise<Result<StoreSettingsView, HandledAllergensSaveFailure>> {
    const result = await this.save(context, input ?? {});
    logDraftOutcome(
      'store-settings-save-handled-allergens',
      context,
      sellerActorOf(context)?.sellerId ?? null,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    input: HandledAllergensSaveInput,
  ): Promise<Result<StoreSettingsView, HandledAllergensSaveFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, storeProfiles, audit, clock } = this.deps;

    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const rule = await ruleOf(this.deps.minimumOrderPolicy, context);
    if (rule === null) return err({ code: 'sellers.unavailable' });
    const version = input.expectedVersion;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'expectedVersion', code: 'format' }],
      });
    }
    const wanted = parseHandledAllergens(input.handledAllergens);
    if (!wanted.ok) return wanted;

    try {
      return await unitOfWork.run<StoreSettingsView, HandledAllergensSaveFailure>(
        market,
        async () => {
          const current = await storeProfiles.find(market, owner.sellerId);
          if (current === null) return err({ code: 'file.not-found' });
          if (!current.approved) return err({ code: 'access.denied' });
          if (current.version !== version) return err({ code: 'conflict.stale' });
          const view = (
            newVersion: number,
            handledAllergens: readonly string[],
          ): StoreSettingsView => ({
            version: newVersion,
            minimumOrder: current.minimumOrder,
            currency: rule.currency,
            maximumAmount: rule.max,
            handledAllergens,
          });
          if (sameAllergens(current.handledAllergens, wanted.value)) {
            return ok(view(current.version, current.handledAllergens));
          }
          const newVersion = await storeProfiles.saveHandledAllergens(market, owner.sellerId, {
            expectedVersion: version,
            handledAllergens: wanted.value,
            changedByAccountId: owner.accountId,
            changedAt: clock.now(),
          });
          if (newVersion === null) return err({ code: 'conflict.stale' });
          await audit.record(
            context,
            HandledAllergensChanged.entry(owner.sellerId, {
              // Stored codes come from the shared list (checked on every save).
              before: { allergens: current.handledAllergens as readonly AllergenCode[] },
              after: { allergens: wanted.value as readonly AllergenCode[] },
            }),
          );
          await this.deps.outbox.append(context, [
            HandledAllergensChangedEvent.record({
              aggregateId: this.deps.ids.next(),
              aggregateVersion: 1,
              occurredAt: clock.now(),
              payload: { sellerId: owner.sellerId },
            }),
          ]);
          return ok(view(newVersion, wanted.value));
        },
      );
    } catch (error) {
      storeSettingsLogger.error({
        msg: 'sellers.store-settings-save-handled-allergens.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
