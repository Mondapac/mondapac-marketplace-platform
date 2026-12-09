import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_CHANGE_SET_ROWS,
  parseChangeInstruction,
  type ChangeInstruction,
  type ProposedRow,
} from '../domain/change-set';
import { parseConversationId } from '../domain/conversation';
import { SELLER_PROMPT_VERSION } from '../domain/seller-instructions';
import {
  BULK_EDIT_CONFIRM_OFFERS,
  instructionJson,
  parseBulkEditSearch,
  type BulkEditInstructionJson,
  type SellerToolRequest,
} from '../domain/seller-tools';
import type { AssistantDependencies } from './assistant-dependencies';
import { createChangeSet, holdConversation, type ChangeSetFailure } from './change-set-flow';
import type { OwnOfferValues } from './ports/price-list-source';
import type { SellerToolOutcome } from './ports/seller-assistant';
import { currentSellerSettings, isActingAs, sellerCallerOf } from './seller-caller';

// The bulk edit of the seller assistant (build phase 2, design section 6): "raise all rice prices
// 5%". The model only names a search, a status and a closed instruction; the server selects the
// seller's own Offers with the Offers list's own search, reads the price in force and the stock
// with the seller's own reads (the caller's `CallContext` unchanged, ADR-0019 R3), and the
// ChangeSet engine applies the instruction to each row's own value. Nothing is saved (R4): the
// seller panel shows the set as unsaved suggestions, and the seller's own Save runs the normal
// pricing and inventory routes, with their checks (R4 price jump, the stock floor).
//
// More than 200 Offers are never prepared by the model's call: the reply carries a "This changes
// 350 offers. Continue?" card, and only the seller's own press of Continue (a seller panel route,
// no model) prepares the set. The confirmation is the seller's, never the model's.

export type BulkEditRequest = Extract<SellerToolRequest, { tool: 'propose_offer_changes' }>;

export interface BulkEditSearch {
  readonly text: string | null;
  readonly status: string | null;
}

/** What the seller panel shows under the reply: counts and the search, never a value. */
export interface BulkEditCard {
  readonly changeSetId: string;
  readonly field: 'price' | 'stock';
  /** The search the Offers were selected with. */
  readonly search: BulkEditSearch;
  /** Offers the search selected. */
  readonly offers: number;
  /** Suggested values (one per size, or per size and stock location). */
  readonly rows: number;
  readonly unchanged: number;
  /** Values the user may not change (no price or stock right). */
  readonly withheld: number;
  readonly outOfRange: number;
  /** Sizes with no price yet, a closed price, or stock at several locations. */
  readonly skipped: number;
  /** Stock set to 0 on every location of a size (the review page asks for it apart). */
  readonly allLocations: boolean;
  readonly expiresAt: string;
}

/**
 * A large bulk edit the seller must confirm in the panel: the search, how many Offers it selects,
 * and the instruction as the seller panel sends it back (the server parses it again).
 */
export interface BulkEditConfirmCard {
  readonly search: BulkEditSearch;
  readonly offers: number;
  readonly change: BulkEditInstructionJson;
}

export type BulkEditFailure =
  | ChangeSetFailure
  | { readonly code: 'validation.failed'; readonly fields: readonly { path: string }[] }
  /** No Offer matches the search. */
  | { readonly code: 'assistant.bulk-edit-no-offers' }
  /** More Offers than one change set may hold: narrow the search. */
  | { readonly code: 'assistant.bulk-edit-too-many-offers'; readonly offers: number }
  /** None of the Offers has a value this change can move. */
  | { readonly code: 'assistant.bulk-edit-nothing-to-change'; readonly skipped: number }
  /** The search selects more Offers now than the card the seller confirmed showed. */
  | { readonly code: 'assistant.bulk-edit-offers-changed'; readonly offers: number }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'assistant.unavailable' };

type Prepared =
  | { readonly kind: 'card'; readonly card: BulkEditCard }
  | { readonly kind: 'confirm'; readonly confirm: BulkEditConfirmCard };

/**
 * The rows of a bulk edit from the seller's own Offers as their reads give them: a price row per
 * size with a price in force (a size with none yet, or a closed one, is skipped: a bulk edit only
 * moves a price that exists); a stock row per size with one open stock location. Setting stock to 0
 * is the same on every location, so it takes them all; any other count on a size with several
 * locations is skipped (it would multiply the stock).
 */
export function bulkEditRows(
  offers: readonly OwnOfferValues[],
  instruction: ChangeInstruction,
  currency: string,
): {
  readonly rows: readonly ProposedRow[];
  readonly skipped: number;
  readonly allLocations: boolean;
} {
  const rows: ProposedRow[] = [];
  let skipped = 0;
  let allLocations = false;
  for (const offer of offers) {
    for (const variant of offer.variants) {
      if (instruction.field === 'price') {
        if (!variant.priceOpen || variant.regularMinor === null || variant.seriesVersion === null) {
          skipped += 1;
          continue;
        }
        rows.push({
          target: { kind: 'offer-price', offerId: offer.offerId, variantId: variant.variantId },
          before: { amount: BigInt(variant.regularMinor), currency },
          value: null,
          baseVersion: variant.seriesVersion,
          sourceLine: null,
        });
        continue;
      }
      const zero = instruction.transform.op === 'set' && instruction.transform.count === 0;
      const lines = zero || variant.stock.length === 1 ? variant.stock : [];
      if (lines.length === 0) {
        skipped += 1;
        continue;
      }
      if (lines.length > 1) allLocations = true;
      for (const line of lines) {
        rows.push({
          target: {
            kind: 'offer-stock',
            offerId: offer.offerId,
            variantId: variant.variantId,
            sourceId: line.sourceId,
          },
          before: line.onHand,
          value: null,
          baseVersion: line.version,
          sourceLine: null,
        });
      }
    }
  }
  return { rows, skipped, allLocations };
}

/**
 * Selects, reads and makes the set; outside any unit of work. With `confirmAbove` a selection of
 * more Offers answers the confirmation card instead and makes nothing.
 */
async function prepareBulkEdit(
  deps: AssistantDependencies,
  context: CallContext,
  input: {
    readonly conversationId: string;
    readonly search: BulkEditSearch;
    readonly change: ChangeInstruction;
    readonly confirmAbove: number | null;
    /** The count the seller confirmed: a search that selects more now is refused. */
    readonly confirmedOffers: number | null;
  },
): Promise<Result<Prepared, BulkEditFailure>> {
  const source = deps.priceLists;
  // The right to change this value, before anything is read (the engine checks it again).
  const rights = await deps.changeSetAccess.rights(context);
  if (!rights.has(input.change.field)) return err({ code: 'access.denied' });
  const selected = await source.selectOwnOffers(context, input.search, MAX_CHANGE_SET_ROWS);
  if (!selected.ok) {
    return err(
      selected.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'assistant.unavailable' },
    );
  }
  const { offerIds, total } = selected.value;
  if (total === 0 || offerIds.length === 0) return err({ code: 'assistant.bulk-edit-no-offers' });
  if (total > MAX_CHANGE_SET_ROWS) {
    return err({ code: 'assistant.bulk-edit-too-many-offers', offers: total });
  }
  if (input.confirmedOffers !== null && total > input.confirmedOffers) {
    return err({ code: 'assistant.bulk-edit-offers-changed', offers: total });
  }
  if (input.confirmAbove !== null && total > input.confirmAbove) {
    return ok({
      kind: 'confirm',
      confirm: { search: input.search, offers: total, change: instructionJson(input.change) },
    });
  }
  const values = await source.ownOfferValues(context, offerIds);
  if (!values.ok) {
    return err(
      values.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'assistant.unavailable' },
    );
  }
  const readable = values.value.some((offer) =>
    input.change.field === 'price' ? offer.priceReadable : offer.stockReadable,
  );
  if (!readable) return err({ code: 'access.denied' });
  const currency = source.currencyOf(context.market);
  const { rows, skipped, allLocations } = bulkEditRows(values.value, input.change, currency);
  if (rows.length === 0) return err({ code: 'assistant.bulk-edit-nothing-to-change', skipped });
  if (!(await holdConversation(deps, context, input.conversationId))) {
    return err({ code: 'assistant.unavailable' });
  }
  const made = await createChangeSet(deps, context, {
    conversationId: input.conversationId,
    kind: 'bulk-edit',
    promptVersion: SELLER_PROMPT_VERSION,
    currency,
    instruction: input.change,
    rows,
  });
  if (!made.ok) return made;
  const summary = made.value;
  return ok({
    kind: 'card',
    card: {
      changeSetId: summary.id,
      field: input.change.field,
      search: input.search,
      offers: offerIds.length,
      rows: summary.rows,
      unchanged: summary.unchanged,
      withheld: summary.withheld,
      outOfRange: summary.outOfRange,
      skipped,
      allLocations,
      expiresAt: summary.expiresAt,
    },
  });
}

export interface BulkEditOutcome extends SellerToolOutcome {
  readonly card: BulkEditCard | null;
  readonly confirm: BulkEditConfirmCard | null;
}

const forModel = (value: unknown, isError = false): BulkEditOutcome => ({
  forModel: JSON.stringify(value),
  isError,
  card: null,
  confirm: null,
});

/** What the model is told for a refusal: what happened, never a value. */
function refusalForModel(failure: BulkEditFailure): BulkEditOutcome {
  switch (failure.code) {
    case 'assistant.bulk-edit-no-offers':
      return forModel({ prepared: false, offers: 0, reason: 'no offer matches; say so' });
    case 'assistant.bulk-edit-too-many-offers':
      return forModel({
        prepared: false,
        offers: failure.offers,
        reason: 'too many offers for one change; ask the seller to narrow the search',
      });
    case 'assistant.bulk-edit-nothing-to-change':
      return forModel({
        prepared: false,
        skipped: failure.skipped,
        reason: 'none of these offers has a value this change can move; say so',
      });
    case 'assistant.change-set-empty':
      return forModel({ prepared: false, reason: 'nothing would change for these offers; say so' });
    case 'assistant.change-set-too-large':
      return forModel({
        prepared: false,
        reason: 'too many values for one change; ask the seller to narrow the search',
      });
    case 'assistant.change-set-limit':
      return forModel({
        prepared: false,
        reason:
          'the seller already has the most open suggestion sets; ask them to save or discard one first',
      });
    case 'assistant.feature-off':
    case 'assistant.off':
    case 'assistant.not-in-plan':
      return forModel({ prepared: false, reason: 'bulk changes are not offered now' }, true);
    case 'access.denied':
    case 'access.acting-as-refused':
      return forModel(
        {
          error:
            "this seller user may not change these values; tell them to ask their store's owner for access",
        },
        true,
      );
    default:
      return forModel({ error: 'could not prepare the change now; say so and do not guess' }, true);
  }
}

/**
 * Runs the bulk edit tool for one seller turn, outside any unit of work. More than
 * {@link BULK_EDIT_CONFIRM_OFFERS} Offers make nothing: the model is told to ask, and the reply
 * carries the confirmation card the seller presses (or not).
 */
export async function proposeOfferChanges(
  deps: AssistantDependencies,
  context: CallContext,
  input: { readonly conversationId: string; readonly request: BulkEditRequest },
): Promise<BulkEditOutcome> {
  const { request } = input;
  try {
    const prepared = await prepareBulkEdit(deps, context, {
      conversationId: input.conversationId,
      search: { text: request.text, status: request.status },
      change: request.change,
      confirmAbove: BULK_EDIT_CONFIRM_OFFERS,
      confirmedOffers: null,
    });
    if (!prepared.ok) return refusalForModel(prepared.error);
    if (prepared.value.kind === 'confirm') {
      return {
        ...forModel({
          needs_confirmation: true,
          offers: prepared.value.confirm.offers,
          note: 'The panel shows the seller a Continue button; nothing is prepared until they press it.',
        }),
        confirm: prepared.value.confirm,
      };
    }
    const { card } = prepared.value;
    return {
      forModel: JSON.stringify({
        prepared: true,
        offers: card.offers,
        suggestions: card.rows,
        unchanged: card.unchanged,
        not_allowed: card.withheld,
        out_of_range: card.outOfRange,
        skipped: card.skipped,
        note:
          'The suggestions wait for the seller to review them. Nothing is saved until the ' +
          'seller presses Save there.',
      }),
      isError: false,
      card,
      confirm: null,
    };
  } catch {
    return refusalForModel({ code: 'assistant.unavailable' });
  }
}

/**
 * The seller's own Continue on a large bulk edit's confirmation card (a seller panel route; no
 * model): the search and the instruction are parsed again as any input, and the set is made for
 * however many Offers the search selects now (up to the change set's cap).
 */
export async function confirmBulkEdit(
  deps: AssistantDependencies,
  context: CallContext,
  input: {
    readonly conversationId: unknown;
    readonly text?: unknown;
    readonly status?: unknown;
    readonly change: unknown;
    readonly offers: unknown;
  },
): Promise<Result<BulkEditCard, BulkEditFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  const fields: { path: string }[] = [];
  const conversationId = parseConversationId(input?.conversationId);
  if (!conversationId.ok) fields.push({ path: 'conversationId' });
  const search = parseBulkEditSearch(input?.text, input?.status);
  if (search === null) fields.push({ path: 'search' });
  const change = parseChangeInstruction(input?.change);
  if (!change.ok) fields.push({ path: `change.${change.error.field}` });
  const offers = input?.offers;
  const confirmed =
    typeof offers === 'number' && Number.isSafeInteger(offers) && offers > 0 ? offers : null;
  if (confirmed === null) fields.push({ path: 'offers' });
  if (
    fields.length > 0 ||
    search === null ||
    !change.ok ||
    !conversationId.ok ||
    confirmed === null
  ) {
    return err({ code: 'validation.failed', fields });
  }
  try {
    // The user's 10-minute rate, the same counter class and limit as their messages: each
    // Continue reads up to 20 list pages and 40 price and stock pages.
    const { market } = context;
    const read = await deps.unitOfWork.run<number, never>(
      market,
      async () => ok((await currentSellerSettings(deps, market)).settings.userMessagesPer10Minutes),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'assistant.unavailable' });
    let counted: { readonly count: number; readonly retryAfterSeconds: number };
    try {
      counted = await deps.limits.count(`seller-bulk-edit:${market.marketId}:${caller.accountId}`);
    } catch {
      // A counter that cannot be read fails closed.
      return err({ code: 'assistant.unavailable' });
    }
    if (counted.count > read.value) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
    const prepared = await prepareBulkEdit(deps, context, {
      conversationId: conversationId.value,
      search,
      change: change.value,
      confirmAbove: null,
      confirmedOffers: confirmed,
    });
    if (!prepared.ok) return prepared;
    return prepared.value.kind === 'card'
      ? ok(prepared.value.card)
      : err({ code: 'assistant.unavailable' });
  } catch {
    return err({ code: 'assistant.unavailable' });
  }
}
