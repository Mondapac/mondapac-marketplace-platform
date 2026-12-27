import type { Logger } from '@nestjs/common';
import { ok, type CallContext, type MarketContext } from '@mondapac/shared-kernel';
import type { SellerSignUpSwitch } from '../../../platform/market-config/seller-sign-up-switch';
import { NestedUnitOfWorkError } from '../../../platform/unit-of-work/errors';
import {
  acceptedValue,
  findDefinition,
  SELLER_ANSWER_DAYS_CODE,
  SELLER_REGISTER_LOOKUP_CODE,
  SELLER_SIGN_UP_CODES,
  SELLER_SIGN_UP_CODE,
} from '../domain/definitions';
import type { SettingsDependencies } from './settings-dependencies';
import type { DefaultOf } from './settings-flow';

/** Whether the Market's own config starts with sign-up open (`identity.sellerSignUp.open`). */
export type SignUpOpenAtStart = (market: MarketContext) => boolean;

/** The Market's own `sellers.reviewAnswer.days`; undefined for a Market without sellers. */
export type AnswerDaysAtStart = (market: MarketContext) => number | undefined;

/** The Market's own `sellers.registerLookup.enabled`; null for a Market with no register to ask. */
export type RegisterLookupAtStart = (market: MarketContext) => boolean | null;

/** What the Seller sign-up page shows in a Market, and each setting's value while it has no row. */
export interface SellerSignUpPage {
  readonly codesOf: (context: CallContext) => readonly string[];
  readonly defaultOf: (context: CallContext) => DefaultOf;
}

/** The page of a Market: one with no business register has no switch for it. */
export const sellerSignUpPageOf = (
  openAtStart: SignUpOpenAtStart,
  answerDaysAtStart: AnswerDaysAtStart,
  registerAtStart: RegisterLookupAtStart,
): SellerSignUpPage => ({
  codesOf: ({ market }) =>
    registerAtStart(market) === null
      ? SELLER_SIGN_UP_CODES.filter((code) => code !== SELLER_REGISTER_LOOKUP_CODE)
      : SELLER_SIGN_UP_CODES,
  defaultOf: sellerSignUpDefaultOf(openAtStart, answerDaysAtStart, registerAtStart),
});

/** The value of each setting of the page while the Market has no row: its config value. */
export const sellerSignUpDefaultOf =
  (
    openAtStart: SignUpOpenAtStart,
    answerDaysAtStart: AnswerDaysAtStart,
    registerAtStart: RegisterLookupAtStart = () => null,
  ): ((context: CallContext) => DefaultOf) =>
  ({ market }) =>
  (code) => {
    if (code === SELLER_SIGN_UP_CODE) return openAtStart(market) ? 'on' : 'off';
    if (code === SELLER_REGISTER_LOOKUP_CODE) return registerAtStart(market) ? 'on' : 'off';
    return code === SELLER_ANSWER_DAYS_CODE ? answerDaysAtStart(market)?.toString() : undefined;
  };

/**
 * settings' implementation of the platform port `identity` asks before it makes a seller account
 * (seller sign-up journey PR 0.4). Not a use case: the caller is the anonymous sign-up, and the
 * answer is what the sign-up page shows to everyone. It reads the Market in a read-only unit of its
 * own; a store that cannot be read, or a stored value the definition does not allow, is closed.
 */
export class SettingsSellerSignUpSwitch implements SellerSignUpSwitch {
  constructor(
    private readonly deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    private readonly openAtStart: SignUpOpenAtStart,
    private readonly logger: Pick<Logger, 'error'>,
  ) {}

  async isOpen(context: CallContext): Promise<boolean> {
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.settings.find(market, SELLER_SIGN_UP_CODE)),
        { readOnly: true },
      );
      if (!read.ok) return this.closed(context, 'unit-failed');
      if (read.value === null) return this.openAtStart(market);
      const value = acceptedValue(findDefinition(SELLER_SIGN_UP_CODE)!, read.value.value);
      return value === null ? this.closed(context, 'stored-value-invalid') : value === 'on';
    } catch (error) {
      // A caller's mistake, not an unreadable store: it must not read as a closed Market.
      if (error instanceof NestedUnitOfWorkError) throw error;
      // Never the error text: it can carry connection details.
      return this.closed(context, 'store-unreadable');
    }
  }

  private closed(context: CallContext, reason: string): false {
    this.logger.error({
      msg: 'settings.seller-sign-up-closed-on-failure',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return false;
  }
}
