import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { storeOpeningAt, type StoreOpening } from '../../domain/store-opening';
import { guarded } from '../store-settings/order-alerts';
import {
  storeSchedulesFor,
  type StoreSchedulesDependencies,
  type StoreSchedulesFailure,
  type StoreSchedulesInput,
} from './store-schedules.use-case';

/** The most stores one public read answers: a cart holds far fewer. */
export const STORE_OPENINGS_MAX = 20;

export interface StoreOpenings {
  /** False: store hours are off in the Market (R18), no page shows them and `stores` is empty. */
  readonly enabled: boolean;
  readonly asOf: Temporal.Instant;
  /** The stores whose hours are known, in the order asked; any other id is simply absent. */
  readonly stores: readonly (StoreOpening & { readonly sellerId: Id<'Seller'> })[];
}

/**
 * When stores are open, for the buyer site (seller panel upgrade 1.6): the store page, the cart,
 * checkout and the order page. Public and the same for everyone; why a store paused is not in it.
 */
export class StoreOpeningsRead extends UseCase<
  StoreSchedulesInput,
  StoreOpenings,
  StoreSchedulesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-openings',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreSchedulesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreSchedulesInput,
  ): Promise<Result<StoreOpenings, StoreSchedulesFailure>> {
    const asked: unknown = input?.sellerIds;
    if (!Array.isArray(asked) || asked.length === 0 || asked.length > STORE_OPENINGS_MAX) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'length' }] });
    }
    return guarded<StoreOpenings, StoreSchedulesFailure>(
      context,
      'sellers.store-openings.failed',
      async () => {
        const market = await this.deps.marketHours.read(context);
        if (market === null) return err({ code: 'sellers.unavailable' });
        const asOf = this.deps.clock.now();
        if (!market.enabled) return ok({ enabled: false, asOf, stores: [] });
        const schedules = await storeSchedulesFor(this.deps, context, input);
        if (!schedules.ok) return schedules;
        return ok({
          enabled: true,
          asOf,
          stores: [...schedules.value].flatMap(([sellerId, answer]) =>
            answer.kind === 'schedule'
              ? [{ sellerId, ...storeOpeningAt(answer.schedule, asOf) }]
              : [],
          ),
        });
      },
    );
  }
}
