import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { isActingAs } from '../../../../platform/authz';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { parseBusinessName, type BusinessName } from '../../domain/draft-fields';
import type { BusinessEntityKind } from '../ports/business-register-lookup';
import type { RegisterNameHasher } from '../ports/register-name-hasher';
import type { ComparedAnswer, LookupPlan } from './register-lookup';

const logger = new Logger('SellersRegisterName');

/**
 * What the Seller Owner is shown of the register (ADR-0071 decision 3.1): the registered name and the
 * kind of entity of a number that is active, nothing else. Personal data (a sole trader's name): it is
 * never logged, stored, sent in an event or a mail, or given to a model.
 */
export interface RegisterName {
  readonly name: BusinessName;
  readonly entityKind: BusinessEntityKind | null;
}

/** A name to show, with the keyed hash that is kept while the Owner has not confirmed it. */
export interface RegisterNameOffer {
  readonly shown: RegisterName;
  readonly hash: Uint8Array;
}

export interface RegisterNameDependencies {
  readonly nameHasher: RegisterNameHasher;
  readonly contentFilter: Pick<ContentFilter, 'problems'>;
}

/**
 * Whether the registered name may be shown in this call (ADR-0071 decisions 3.2 and 3.3): the Market
 * allows it, and nobody acts as the seller. That the caller is the Owner is the use case's rule.
 */
export const showsRegisterName = (
  context: CallContext,
  plan: LookupPlan | null,
): plan is LookupPlan =>
  plan !== null && plan.settings.showsRegisteredName === true && !isActingAs(context.actor);

/**
 * The name of an active answer, ready to be shown, or null when there is none to show: the register
 * told no name, or one that the business name field would refuse (too long, a blocked word). The
 * seller then types it, as in a Market that shows no name.
 */
export async function registerNameOffer(
  deps: RegisterNameDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  answer: ComparedAnswer,
): Promise<RegisterNameOffer | null> {
  if (answer.registered === null) return null;
  const { market } = context;
  try {
    const name = parseBusinessName(answer.registered.businessName);
    if (!name.ok) return null;
    if (deps.contentFilter.problems(market, { businessName: name.value }).length > 0) return null;
    const hash = await deps.nameHasher.hash(market, sellerId, name.value);
    if (!hash.ok) return null;
    return {
      shown: { name: name.value, entityKind: answer.registered.entityKind },
      hash: hash.value,
    };
  } catch (error) {
    // The error's class only: its message may quote the name.
    logger.error({
      msg: 'sellers.register-name.not-offered',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}

/** Whether two keyed hashes are of the same name. */
export const sameNameHash = (a: Uint8Array | null | undefined, b: Uint8Array): boolean =>
  a != null && Buffer.compare(a, b) === 0;
