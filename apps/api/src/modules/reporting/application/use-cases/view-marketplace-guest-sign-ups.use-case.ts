import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import { STOREFRONT_POPUP_READ } from '../../../storefront';
import {
  guestSignUpResult,
  signUpResultWindow,
  type GuestSignUpResult,
} from '../../domain/guest-sign-ups';
import type { GuestSignUpStore } from '../ports/guest-sign-up-store';
import type { SignUpTestSource } from '../ports/sign-up-test-source';

const logger = new Logger('ViewMarketplaceGuestSignUps');

export interface GuestSignUpResultDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: Pick<GuestSignUpStore, 'totalsByGroup'>;
  readonly source: SignUpTestSource;
  readonly clock: Clock;
}

export interface GuestSignUpsAnswer {
  /** The UTC days read, both included; the same whatever period the page shows. */
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
  readonly generatedAt: Temporal.Instant;
  readonly result: GuestSignUpResult;
}

/**
 * `reporting.view-marketplace-guest-sign-ups` (guest sign-up PR 3.1b): the two groups of the guest
 * sign-up form's comparison test side by side, over the last 12 full weeks that are counted. The days
 * are added up first, then a group under five is hidden. The groups are compared by who was shown the
 * form only, never by where an account was made: browsers in no group are left out, so the numbers are
 * not all sign-ups. No winner is named and nothing but this card reads them. Keys
 * `ordering.order.view` (first orders) and `storefront.popup.read`, a platform admin acting as
 * themselves.
 */
export class ViewMarketplaceGuestSignUps extends UseCase<
  Record<string, never>,
  GuestSignUpsAnswer,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-guest-sign-ups',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key, STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: GuestSignUpResultDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<GuestSignUpsAnswer, AccessDenied>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { market } = context;
    const now = this.deps.clock.now();
    const { from, to } = signUpResultWindow(
      now.toZonedDateTimeISO('UTC').toPlainDate(),
      this.deps.source.countedAfterDays,
    );
    try {
      const [guests, totals] = await Promise.all([
        this.deps.source.guestsByGroup(context, { from, to }),
        this.deps.unitOfWork.run(
          market,
          async () => ok(await this.deps.store.totalsByGroup(market, from, to)),
          { readOnly: true },
        ),
      ]);
      if (!guests.ok) return guests;
      if (!totals.ok) return err({ code: 'access.unavailable' });
      return ok({
        from,
        to,
        generatedAt: now,
        result: guestSignUpResult(guests.value, totals.value),
      });
    } catch (error) {
      logger.warn({
        msg: 'reporting.guest-sign-ups.read-failed',
        thrown: error instanceof Error ? error.constructor.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
