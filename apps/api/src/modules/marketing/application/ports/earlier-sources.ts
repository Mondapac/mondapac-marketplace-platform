import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccountSourceRecord } from '../../domain/source';

/** The two modules that recorded who brought a buyer before marketing owned it (ADR-0065). */
export const EARLIER_SOURCE_OWNERS = ['customers', 'promotions'] as const;
export type EarlierSourceOwner = (typeof EARLIER_SOURCE_OWNERS)[number];

/**
 * Their rows, through their own facades: a row written by the version before this one may not have
 * been copied yet. Never inside a unit.
 */
export interface EarlierSources {
  /** What the owners hold about the signed-in customer: none, one or both. */
  own(context: CallContext): Promise<Result<readonly AccountSourceRecord[], 'unavailable'>>;
  /** One owner's rows after an account id, by account id (the system actor). */
  page(
    context: CallContext,
    owner: EarlierSourceOwner,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<Result<readonly AccountSourceRecord[], 'unavailable'>>;
}

export const EARLIER_SOURCES = Symbol('MARKETING_EARLIER_SOURCES');
