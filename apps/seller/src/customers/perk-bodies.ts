/**
 * The bodies the Exclusive perks forms send (Marketing, Exclusive perks). This file imports nothing,
 * because the API's own tests build the same bodies from it and send them through its rules.
 *
 * Each body is the whole definition of a create or an edit, with the segment and the funding fixed.
 * Without a start (`startsAt: null`, a new perk) the API starts it when it is made.
 */

/** The exclusive discount: the shop's customers who joined through its invite link. */
export function promotionBody(input: {
  readonly name: string;
  readonly reward: Record<string, unknown>;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
}): Record<string, unknown> {
  return {
    type: 'CUSTOMER_GROUP',
    name: input.name,
    funding: 'SELLER',
    segment: { kind: 'SELLER_EXCLUSIVE' },
    reward: input.reward,
    ...(input.startsAt === null ? {} : { startsAt: input.startsAt }),
    ...(input.endsAt === null ? {} : { endsAt: input.endsAt }),
  };
}

/** The exclusive cashback, for the same customers. */
export function cashbackBody(input: {
  readonly name: string;
  readonly bps: number;
  readonly capMinor: string;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
}): Record<string, unknown> {
  return {
    type: 'CASHBACK',
    name: input.name,
    funding: 'SELLER',
    segment: { kind: 'SELLER_EXCLUSIVE' },
    reward: { kind: 'PERCENT', bps: input.bps },
    capMinor: input.capMinor,
    ...(input.startsAt === null ? {} : { startsAt: input.startsAt }),
    ...(input.endsAt === null ? {} : { endsAt: input.endsAt }),
  };
}
