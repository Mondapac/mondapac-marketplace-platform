import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CommissionTaxTerms } from '../domain/commission-tax';
import type { RateTable } from '../domain/rate-version';
import { readOpenTopics } from './adviser-answer-flow';
import { ownRegistrationAt } from './own-registration-flow';
import { ratesInForce } from './rates-in-force';
import type { TaxDependencies } from './tax-dependencies';

type Unavailable = { readonly code: 'tax.unavailable' };
const logger = new Logger('CommissionTaxTerms');

/** Both answers of the tax adviser that the tax on the commission needs (ADR-0073 decision 7.3). */
const TOPICS = ['own-registration', 'commission'] as const;

/**
 * The tax on the commission of an order placed now: null unless Mondapac is registered and both topics
 * are open. `registered` and `rates` come from the caller's own reading of the same instant. What
 * cannot be read is a fault: never "no tax", which an order would keep for good.
 */
export async function commissionTaxTerms(
  deps: Pick<TaxDependencies, 'unitOfWork' | 'answers' | 'commissionTaxRule'>,
  context: CallContext,
  registered: boolean | null,
  rates: RateTable,
): Promise<Result<CommissionTaxTerms | null, Unavailable>> {
  if (registered !== true) return ok(null);
  const open = await readOpenTopics(deps, context, TOPICS);
  if (!open.ok) return open;
  if (!TOPICS.every((topic) => open.value.has(topic))) return ok(null);
  try {
    const method = await deps.commissionTaxRule.inForce(context);
    return ok({ rateBps: rates.commissionRateBps, method });
  } catch (error) {
    logger.error({
      msg: 'tax.commission-rule-unreadable',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'tax.unavailable' });
  }
}

/** The same for a preview: what an order placed now would freeze. */
export async function readCommissionTaxTerms(
  deps: TaxDependencies,
  context: CallContext,
): Promise<Result<CommissionTaxTerms | null, Unavailable>> {
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const now = deps.clock.now();
  const own = await ownRegistrationAt(deps, context, now);
  if (!own.ok) return own;
  // Nothing more is read while no tax can apply: the usual case until Mondapac registers.
  if (own.value.registered !== true) return ok(null);
  const inForce = await ratesInForce(deps, market, settings, now);
  if (!inForce.ok) return inForce;
  return commissionTaxTerms(deps, context, own.value.registered, inForce.value.rates);
}
