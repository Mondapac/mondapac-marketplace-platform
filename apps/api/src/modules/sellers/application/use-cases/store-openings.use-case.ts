import { err, ok, Temporal, type CallContext, type Id, type Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { storeOpeningAt, type StoreOpening } from '../../domain/store-opening';
import type { LaterOrderMethodsReader } from '../ports/later-order-methods';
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
  readonly stores: readonly PublicStoreOpening[];
}

export interface PublicStoreOpening extends StoreOpening {
  readonly sellerId: Id<'Seller'>;
  /**
   * A paused store or one closed for days: whether a buyer can still order for after it opens
   * again, by Pickup or a Scheduled delivery. Null: any other store, or not known now.
   */
  readonly takesOrdersForLater: boolean | null;
}

export interface StoreOpeningsDependencies extends StoreSchedulesDependencies {
  readonly laterMethods: LaterOrderMethodsReader;
}

/** Took itself off for now: the only stores a page says "order for later" of. */
const awaits = ({ openNow, status }: StoreOpening): boolean =>
  !openNow && (status === 'paused' || status === 'closed');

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
    private readonly deps: StoreOpeningsDependencies,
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
        const stores = [...schedules.value].flatMap(([sellerId, answer]) =>
          answer.kind === 'schedule'
            ? [{ sellerId, ...storeOpeningAt(answer.schedule, asOf) }]
            : [],
        );
        return ok({ enabled: true, asOf, stores: await this.withLater(context, asOf, stores) });
      },
    );
  }

  /** Asks for the delivery methods only when a store in the answer is paused or closed for days. */
  private async withLater(
    context: CallContext,
    asOf: Temporal.Instant,
    stores: readonly Omit<PublicStoreOpening, 'takesOrdersForLater'>[],
  ): Promise<readonly PublicStoreOpening[]> {
    const waiting = stores.filter(awaits).map(({ sellerId }) => sellerId);
    const methods =
      waiting.length === 0
        ? null
        : await guarded(context, 'sellers.store-openings.later-failed', async () =>
            ok(await this.deps.laterMethods.of(context, waiting)),
          );
    return stores.map((store) => {
      const offered = methods?.ok ? methods.value?.get(store.sellerId) : undefined;
      if (!awaits(store) || offered === undefined) return { ...store, takesOrdersForLater: null };
      const { opensAt, zone } = store;
      const days = offered.scheduledDaysAhead;
      const dayOf = (at: Temporal.Instant) => at.toZonedDateTimeISO(zone).toPlainDate();
      return {
        ...store,
        takesOrdersForLater:
          opensAt !== null &&
          (offered.pickup ||
            (days !== null &&
              Temporal.PlainDate.compare(dayOf(opensAt), dayOf(asOf).add({ days })) <= 0)),
      };
    });
  }
}
