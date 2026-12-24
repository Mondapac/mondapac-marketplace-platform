import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import { popupFactsOf, type PopupOfferView } from './popup-offer-facts';
import { offerEndAt, type PopupOfferRef } from '../domain/popups';
import { offerStateAt, UNAVAILABLE_OFFER, type SiteOfferAnswer } from '../domain/slider-offers';
import { slideOfferKey } from '../domain/sliders';
import { adminOf } from './page-flow';
import { withStaff } from './popup-staff';
import type { PopupDetailView, PopupFailure, PopupSummaryView } from './popup-flow';
import { untranslatedPopups, withTranslationAttention } from './popup-translation-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The offers a popup may advertise, for the panel (popup upgrade PR 2.2): what the editor's picker
// lists, how the linked offer stands now and why it is not shown, and the popups whose offer is
// gone. All from the shared site offers (slider PR 1.5), always asked outside a unit: promotions and
// search open their own.

export interface PopupOfferChoices {
  /** `off`: promotions are switched off in the Market; `unavailable`: they did not answer. */
  readonly promotions: 'on' | 'off' | 'unavailable';
  readonly firstOrder: PopupOfferView;
  /** Platform promotions that may be advertised, newest first; never one that is over. */
  readonly platform: readonly PopupOfferView[];
  /** More promotions match than were read. */
  readonly more: boolean;
  /** The offer asked for with `offer`; null when none was. */
  readonly chosen: PopupOfferView | null;
}

export type PopupOfferFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems };

type Answers = ReadonlyMap<string, SiteOfferAnswer>;

/** How these offers stand, test promotions included; a read that throws leaves all unavailable. */
export async function popupOfferAnswers(
  deps: Pick<StorefrontDependencies, 'siteOffers'>,
  context: CallContext,
  refs: readonly (PopupOfferRef | null)[],
): Promise<Answers> {
  const unique = new Map(
    refs.flatMap((ref) => (ref === null ? [] : [[slideOfferKey(ref), ref] as const])),
  );
  if (unique.size === 0) return new Map();
  try {
    return await deps.siteOffers.describeMany(context, [...unique.values()], { includeTest: true });
  } catch {
    return new Map();
  }
}

function viewOf(
  deps: Pick<StorefrontDependencies, 'terms'>,
  context: CallContext,
  ref: PopupOfferRef,
  answer: SiteOfferAnswer,
  now: Temporal.Instant,
): PopupOfferView {
  const offer = answer.status === 'found' ? answer.offer : null;
  const facts = offer === null ? null : popupFactsOf(offer, now);
  const written = facts === null ? null : deps.terms.write(context, facts);
  return {
    ref,
    status: answer.status,
    state: offerStateAt(answer, now),
    heldBy: offer?.heldBy ?? null,
    label: offer === null || offer.label === '' ? null : offer.label,
    startsAt: offer?.startsAt ?? null,
    endsAt: offer?.endsAt ?? null,
    timeZone: offer?.timeZone ?? null,
    offerText: written?.offerText ?? null,
    terms: written?.terms ?? null,
  };
}

/** What the attention of a popup needs of its live version. */
export interface LiveOffer {
  readonly offer: PopupOfferRef;
  readonly startsAt: Temporal.Instant;
  readonly endsWithOffer: boolean;
}

/**
 * A popup row that also says its live version's offer is gone (`offer-missing`: it can never be
 * shown again until the popup is changed) or, when the popup ends with the offer, now ends later
 * than the end approval fixed (`offer-extended`). An offer that ends sooner needs nobody: the site
 * hides the popup with it. Not while the owner is silent, nor once the popup is archived or over.
 */
export function withOfferAttention<T extends PopupSummaryView>(
  row: T,
  live: LiveOffer | null,
  answers: Answers,
  now: Temporal.Instant,
): T {
  const over = row.status === 'archived' || Temporal.Instant.compare(now, row.endsAt) >= 0;
  if (live === null || over) return row;
  const answer = answers.get(slideOfferKey(live.offer));
  if (answer?.status === 'missing') {
    return { ...row, attention: [...row.attention, 'offer-missing'] };
  }
  if (answer?.status !== 'found' || !live.endsWithOffer) return row;
  // Over for good, or a product with no special now: nothing to follow.
  const state = offerStateAt(answer, now);
  if (state === 'ended' || state === 'waiting') return row;
  const end = offerEndAt(live.startsAt, answer.offer.endsAt);
  return Temporal.Instant.compare(end, row.endsAt) > 0
    ? { ...row, attention: [...row.attention, 'offer-extended'] }
    : row;
}

/**
 * The answer of a popup read or command with its offers as they stand now, whether its live words
 * are translated and the names of its admins, read after the unit closed. The command has been done by then, so a silent owner never
 * fails it: the offer is then `unavailable`, and an admin unnamed.
 */
export async function withOffers(
  deps: StorefrontDependencies,
  context: CallContext,
  answer: Promise<Result<PopupDetailView, PopupFailure>>,
): Promise<Result<PopupDetailView, PopupFailure>> {
  const result = await answer;
  if (!result.ok) return result;
  const { live } = result.value;
  const liveOffer = live?.content?.offer ?? null;
  const refs = [result.value.draft?.content?.offer ?? null, liveOffer];
  const now = deps.clock.now();
  const { id, status, endsAt } = result.value;
  const served = status !== 'archived' && Temporal.Instant.compare(now, endsAt) < 0;
  const [answers, untranslated] = await Promise.all([
    popupOfferAnswers(deps, context, refs),
    untranslatedPopups(
      deps,
      context,
      served && live?.content != null ? [{ id, content: live.content }] : [],
    ),
  ]);
  const offers = Object.fromEntries(
    refs.flatMap((ref) => {
      if (ref === null) return [];
      const key = slideOfferKey(ref);
      return [[key, viewOf(deps, context, ref, answers.get(key) ?? UNAVAILABLE_OFFER, now)]];
    }),
  );
  const linked = live === null || liveOffer === null ? null : { ...live, offer: liveOffer };
  const named = await withStaff(deps, context, result.value);
  const row = withOfferAttention(named, linked, answers, now);
  return ok({ ...withTranslationAttention(row, untranslated), offers });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const TEXT_MAX = 120;

/** An offer key of a query (`first-order`, `promotion:<id>`, `product-special:<id>`). */
function refOfKey(key: string): PopupOfferRef | null {
  if (key === 'first-order') return { kind: 'first-order' };
  const [kind, id, ...rest] = key.split(':');
  if (id === undefined || rest.length > 0 || !UUID.test(id)) return null;
  if (kind === 'promotion') return { kind, id };
  return kind === 'product-special' ? { kind, productId: id } : null;
}

function readAsk(
  query: unknown,
): { readonly text: string | null; readonly chosen: PopupOfferRef | null } | Problems {
  const problems: Problems = [];
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries((query ?? {}) as Record<string, unknown>)) {
    if (key !== 'q' && key !== 'offer') {
      problems.push({ path: 'query', code: 'unknown-field' });
    } else if (typeof value !== 'string') problems.push({ path: key, code: 'type' });
    else values[key] = value.trim();
  }
  const text = values['q'] ?? '';
  if (Array.from(text).length > TEXT_MAX) problems.push({ path: 'q', code: 'length' });
  else if (/\p{Cc}/u.test(text)) problems.push({ path: 'q', code: 'format' });
  const key = values['offer'] ?? '';
  const chosen = key === '' ? null : refOfKey(key);
  if (key !== '' && chosen === null) problems.push({ path: 'offer', code: 'format' });
  return problems.length > 0 ? problems : { text: text === '' ? null : text, chosen };
}

/** What the popup editor may link: the first-order discount and the platform promotions by name. */
export async function listPopupOffers(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PopupOfferChoices, PopupOfferFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const ask = readAsk(input?.query);
  if (!('chosen' in ask)) return err({ code: 'validation.failed', fields: ask });
  const FIRST_ORDER = { kind: 'first-order' } as const;
  const [listed, answers] = await Promise.all([
    Promise.resolve(deps.siteOffers.list?.(context, { text: ask.text })).catch(() => undefined),
    popupOfferAnswers(deps, context, [FIRST_ORDER, ask.chosen]),
  ]);
  const now = deps.clock.now();
  const view = (ref: PopupOfferRef) =>
    viewOf(deps, context, ref, answers.get(slideOfferKey(ref)) ?? UNAVAILABLE_OFFER, now);
  const found = listed?.status === 'found' ? listed : null;
  return ok({
    promotions: found !== null ? 'on' : listed?.status === 'off' ? 'off' : 'unavailable',
    firstOrder: view(FIRST_ORDER),
    platform: (found?.offers ?? []).map(({ ref, offer }) =>
      viewOf(deps, context, ref, { status: 'found', offer }, now),
    ),
    more: found?.more ?? false,
    chosen: ask.chosen === null ? null : view(ask.chosen),
  });
}
