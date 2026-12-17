import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccessReviewer, AdminKeyHolders } from '../ports/access-reviewers';

/**
 * The admin key whose holders get the search-engine indexing mail (SEO settings phase 3): the
 * protected key that changes the indexing switch (storefront's `STOREFRONT_SEO_MANAGE`), which only
 * senior admins hold. identity does not import storefront, so the key is written here; a contract
 * spec checks it equals storefront's declaration.
 */
export const SEO_INDEXING_ALERT_KEY = 'storefront.seo.manage';

/** The most addresses one answer holds, in account-id order (as the Offer backlog mail). */
export const MAX_SEO_INDEXING_ALERT_RECIPIENTS = 50;

export type SeoIndexingAlertRecipientsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface SeoIndexingAlertRecipientsDependencies {
  readonly keyHolders: AdminKeyHolders;
}

/**
 * `seoIndexingAlertRecipients` (SEO settings phase 3): the addresses the mail about a change of
 * the Market's search-engine indexing switch goes to. Rule `system`; any other actor is refused. The recipients
 * are the reviewer rule of identity design 8.7 over a fixed key ({@link SEO_INDEXING_ALERT_KEY}):
 * admin accounts of the context's Market that are active, have a verified email and an active
 * second factor, and hold the key among their effective keys. No caller input chooses the key or
 * the population. At most {@link MAX_SEO_INDEXING_ALERT_RECIPIENTS}, by account id; more is an
 * error log with the count only. A failed read is `access.unavailable`, never a guess. Personal
 * data: the caller uses each address for one send and never logs, stores or puts it in an event;
 * this use case logs counts only.
 */
export class SeoIndexingAlertRecipients extends UseCase<
  Record<string, never>,
  readonly string[],
  SeoIndexingAlertRecipientsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seo-indexing-alert-recipients',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SeoIndexingAlertRecipients');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoIndexingAlertRecipientsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly string[], SeoIndexingAlertRecipientsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    let holders: readonly AccessReviewer[];
    try {
      holders = await this.deps.keyHolders.holdersOf(market, SEO_INDEXING_ALERT_KEY);
    } catch {
      this.#logger.error({
        msg: 'identity.seo-indexing-alert-recipients.unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    if (holders.length > MAX_SEO_INDEXING_ALERT_RECIPIENTS) {
      this.#logger.error({
        msg: 'identity.seo-indexing-alert-recipients.capped',
        count: holders.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok(holders.slice(0, MAX_SEO_INDEXING_ALERT_RECIPIENTS).map((holder) => holder.email));
  }
}
