import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import {
  asksSignUpOffer,
  isTooLarge,
  type PopupContent,
  type PopupDraftInput,
} from '../domain/popups';
import {
  isSameDiscount,
  rewardFactsOf,
  signUpOfferFactsOf,
  type SignUpOfferFacts,
} from '../domain/sign-up-offer';
import { offerStateAt, type SiteOfferAnswer } from '../domain/slider-offers';
import { slideOfferKey } from '../domain/sliders';
import type { PopupOfferFacts, PopupRewardFacts } from './ports/popup-offers';
import type { StorefrontDependencies } from './storefront-dependencies';

// The first-order discount on a sign-up form (guest sign-up PR 3.1). The server writes the discount
// into the form at every save; approval refuses when the running discount is another one; and the
// site shows the offer and the pictures only while the two are the same, else the text look alone.
// Whether the discount may run at all (switched on, the Market's tax ruling, the month's budget) is
// only ever what promotions answers.

const FIRST_ORDER = { kind: 'first-order' } as const;
const OFFER = 'content.offer';

/** The discount to write into a form that is saved now, or why there is none to write. */
export type OfferToSave =
  | { readonly kind: 'none' }
  | { readonly kind: 'facts'; readonly facts: SignUpOfferFacts }
  | { readonly kind: 'refused'; readonly problems: Problems };

/**
 * Reads the discount for a body that asks for a sign-up form with an offer; asked before the saving
 * unit opens (its owner runs its own). One that is held is written too: a form may be prepared while
 * the discount waits.
 */
export async function offerToSave(
  deps: Pick<StorefrontDependencies, 'siteOffers'>,
  context: CallContext,
  body: unknown,
): Promise<OfferToSave> {
  if (!asksSignUpOffer(body)) return { kind: 'none' };
  const refused = (code: string): OfferToSave => ({
    kind: 'refused',
    problems: [{ path: OFFER, code }],
  });
  const answer = await deps.siteOffers
    .describeMany(context, [FIRST_ORDER])
    .then((answers) => answers.get(slideOfferKey(FIRST_ORDER)))
    .catch(() => undefined);
  if (answer === undefined || answer.status === 'unavailable') return refused('unverifiable');
  const line = answer.status === 'found' ? answer.offer.line : null;
  // What is left of the budget cannot be compared with a percentage that has no cap, so its last
  // orders could get less than the form says.
  if (line?.kind === 'reward' && line.reward.kind === 'percent' && line.cap === null) {
    return refused('no-cap');
  }
  const facts = line?.kind === 'reward' ? signUpOfferFactsOf(line) : null;
  return facts === null ? refused('not-found') : { kind: 'facts', facts };
}

/** The checked input with the discount written into it, or why it cannot be saved. */
export function withOfferFacts(
  input: PopupDraftInput,
  offer: OfferToSave,
):
  | { readonly ok: true; readonly value: PopupDraftInput }
  | { readonly ok: false; readonly problems: Problems } {
  if (input.content.layout !== 'sign-up' || input.content.offer === null) {
    return { ok: true, value: input };
  }
  if (offer.kind !== 'facts') {
    return {
      ok: false,
      problems: offer.kind === 'refused' ? offer.problems : [{ path: OFFER, code: 'unverifiable' }],
    };
  }
  const content: PopupContent = { ...input.content, offerFacts: offer.facts };
  return isTooLarge(content)
    ? { ok: false, problems: [{ path: 'content.art', code: 'too-large' }] }
    : { ok: true, value: { ...input, content } };
}

/**
 * Why a sign-up form with this kept discount cannot be approved now; null: it can. A discount that
 * does not run is refused with its reason, so nobody approves a promise that is not made. Only a used
 * up budget passes: the same discount is back with the next month.
 */
export function signUpOfferRefusal(
  kept: SignUpOfferFacts | null,
  answer: SiteOfferAnswer | undefined,
  now: Temporal.Instant,
): string | null {
  if (answer?.status === 'missing') return 'not-found';
  if (answer?.status !== 'found') return 'unverifiable';
  const { heldBy, line } = answer.offer;
  const state = offerStateAt(answer, now);
  if (state === 'held' && heldBy !== 'budget-used-up') return heldBy ?? 'not-running';
  if (state !== 'held' && state !== 'live') return state === 'ended' ? 'ended' : 'not-running';
  return kept !== null && line?.kind === 'reward' && isSameDiscount(kept, line) ? null : 'changed';
}

/** Whether promotions has another discount now than the one this form was saved with. */
export function isOfferChanged(
  content: Pick<PopupContent, 'offerFacts'> | null,
  answers: ReadonlyMap<string, SiteOfferAnswer>,
): boolean {
  const kept = content?.offerFacts ?? null;
  const answer = answers.get(slideOfferKey(FIRST_ORDER));
  if (kept === null || answer?.status !== 'found') return false;
  const { line } = answer.offer;
  return line?.kind === 'reward' && !isSameDiscount(kept, line);
}

/**
 * Whether buyers get a live form without its discount: it does not run, or it is not the approved
 * one any more. An owner that does not answer is no reason, as for every other offer.
 */
export function showsWithoutDiscount(
  kept: SignUpOfferFacts | null,
  answer: SiteOfferAnswer | undefined,
  now: Temporal.Instant,
): boolean {
  if (answer === undefined || answer.status === 'unavailable') return false;
  if (offerStateAt(answer, now) !== 'live') return true;
  const line = answer.status === 'found' ? answer.offer.line : null;
  return kept === null || line?.kind !== 'reward' || !isSameDiscount(kept, line);
}

/** The discount as it was kept, for a preview only; it has no end, so its zone is never written. */
export const keptOffer = (kept: SignUpOfferFacts): PopupRewardFacts => ({
  ...rewardFactsOf(kept),
  endsAt: null,
  timeZone: 'UTC',
  live: true,
});

/** Whether this running offer is the discount the form was approved with. */
export const isApprovedOffer = (kept: SignUpOfferFacts | null, offer: PopupOfferFacts): boolean =>
  offer.live &&
  kept !== null &&
  offer.kind !== 'price' &&
  offer.endsAt === null &&
  isSameDiscount(kept, offer);
