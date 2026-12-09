import type { CallContext } from '@mondapac/shared-kernel';
import {
  MAX_CHANGE_SET_ROWS,
  type ChangeInstruction,
  type ProposedRow,
} from '../domain/change-set';
import { SELLER_PROMPT_VERSION } from '../domain/seller-instructions';
import { BULK_EDIT_CONFIRM_OFFERS, type SellerToolRequest } from '../domain/seller-tools';
import type { AssistantDependencies } from './assistant-dependencies';
import { createChangeSet, holdConversation } from './change-set-flow';
import type { OwnOfferValues } from './ports/price-list-source';
import type { SellerToolOutcome } from './ports/seller-assistant';

// The bulk edit of the seller assistant (build phase 2, design section 6): "raise all rice prices
// 5%". The model only names a search, a status and a closed instruction; the server selects the
// seller's own Offers with the Offers list's own search, reads the price in force and the stock
// with the seller's own reads (the caller's `CallContext` unchanged, ADR-0019 R3), and the
// ChangeSet engine applies the instruction to each row's own value. Nothing is saved (R4): the
// seller panel shows the set as unsaved suggestions in the Offers list, and the seller's own Save
// runs the normal pricing and inventory routes, with their checks (R4 price jump, the stock floor).

export type BulkEditRequest = Extract<SellerToolRequest, { tool: 'propose_offer_changes' }>;

/** What the seller panel shows under the reply: counts and the search, never a value. */
export interface BulkEditCard {
  readonly changeSetId: string;
  readonly field: 'price' | 'stock';
  /** The search the Offers list opens with. */
  readonly search: { readonly text: string | null; readonly status: string | null };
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
  readonly expiresAt: string;
}

export interface BulkEditOutcome extends SellerToolOutcome {
  readonly card: BulkEditCard | null;
  /** The tool asked the seller to confirm a large change (the same turn may not confirm it). */
  readonly askedToConfirm: boolean;
}

const forModel = (value: unknown, isError = false) => ({
  forModel: JSON.stringify(value),
  isError,
  card: null,
  askedToConfirm: false,
});

const FAILED = forModel(
  { error: 'could not prepare the change now; say so and do not guess' },
  true,
);
const DENIED = forModel(
  {
    error:
      "this seller user may not change these values; tell them to ask their store's owner for access",
  },
  true,
);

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
): { readonly rows: readonly ProposedRow[]; readonly skipped: number } {
  const rows: ProposedRow[] = [];
  let skipped = 0;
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
  return { rows, skipped };
}

/** What the model is told for an engine or store refusal: what happened, never a value. */
function refusalForModel(code: string, maxRows?: number) {
  switch (code) {
    case 'assistant.change-set-empty':
      return forModel({
        prepared: false,
        reason: 'nothing would change for these offers; say so',
      });
    case 'assistant.change-set-too-large':
      return forModel({
        prepared: false,
        reason: `more than ${maxRows ?? MAX_CHANGE_SET_ROWS} values; ask the seller to narrow the search`,
      });
    case 'assistant.change-set-limit':
      return forModel({
        prepared: false,
        reason:
          'the seller already has the most open suggestion sets; ask them to save or discard one in the Offers list first',
      });
    case 'assistant.feature-off':
    case 'assistant.off':
    case 'assistant.not-in-plan':
      return forModel({ prepared: false, reason: 'bulk changes are not offered now' }, true);
    case 'access.denied':
      return DENIED;
    default:
      return FAILED;
  }
}

/**
 * Runs the bulk edit tool for one seller turn, outside any unit of work. More than
 * {@link BULK_EDIT_CONFIRM_OFFERS} Offers need the seller's yes first, which `confirmLarge`
 * carries on a later turn; `allowConfirm` is false on the turn the tool asked.
 */
export async function proposeOfferChanges(
  deps: AssistantDependencies,
  context: CallContext,
  input: {
    readonly conversationId: string;
    readonly request: BulkEditRequest;
    readonly allowConfirm: boolean;
  },
): Promise<BulkEditOutcome> {
  const { request } = input;
  const source = deps.priceLists;
  try {
    // The right to change this value, before anything is read (the engine checks it again).
    const rights = await deps.changeSetAccess.rights(context);
    if (!rights.has(request.change.field)) return DENIED;
    const selected = await source.selectOwnOffers(
      context,
      { text: request.text, status: request.status },
      MAX_CHANGE_SET_ROWS,
    );
    if (!selected.ok) return selected.error.code === 'access.denied' ? DENIED : FAILED;
    const { offerIds, total } = selected.value;
    if (total === 0 || offerIds.length === 0) {
      return forModel({ prepared: false, offers: 0, reason: 'no offer matches; say so' });
    }
    if (total > MAX_CHANGE_SET_ROWS) {
      return forModel({
        prepared: false,
        offers: total,
        reason: 'too many offers for one change; ask the seller to narrow the search',
      });
    }
    if (total > BULK_EDIT_CONFIRM_OFFERS && !(request.confirmLarge && input.allowConfirm)) {
      return { ...forModel({ needs_confirmation: true, offers: total }), askedToConfirm: true };
    }
    const values = await source.ownOfferValues(context, offerIds);
    if (!values.ok) return values.error.code === 'access.denied' ? DENIED : FAILED;
    const readable = values.value.some((offer) =>
      request.change.field === 'price' ? offer.priceReadable : offer.stockReadable,
    );
    if (!readable) return DENIED;
    const currency = source.currencyOf(context.market);
    const { rows, skipped } = bulkEditRows(values.value, request.change, currency);
    if (rows.length === 0) {
      return forModel({
        prepared: false,
        offers: offerIds.length,
        skipped,
        reason: 'none of these offers has a value this change can move; say so',
      });
    }
    if (!(await holdConversation(deps, context, input.conversationId))) return FAILED;
    const made = await createChangeSet(deps, context, {
      conversationId: input.conversationId,
      kind: 'bulk-edit',
      promptVersion: SELLER_PROMPT_VERSION,
      currency,
      instruction: request.change,
      rows,
    });
    if (!made.ok) {
      return refusalForModel(
        made.error.code,
        made.error.code === 'assistant.change-set-too-large' ? made.error.maxRows : undefined,
      );
    }
    const summary = made.value;
    return {
      forModel: JSON.stringify({
        prepared: true,
        offers: offerIds.length,
        suggestions: summary.rows,
        unchanged: summary.unchanged,
        not_allowed: summary.withheld,
        out_of_range: summary.outOfRange,
        skipped,
        note:
          'The suggestions wait in the Offers list as unsaved changes. Nothing is saved until ' +
          'the seller reviews them and presses Save there.',
      }),
      isError: false,
      askedToConfirm: false,
      card: {
        changeSetId: summary.id,
        field: request.change.field,
        search: { text: request.text, status: request.status },
        offers: offerIds.length,
        rows: summary.rows,
        unchanged: summary.unchanged,
        withheld: summary.withheld,
        outOfRange: summary.outOfRange,
        skipped,
        expiresAt: summary.expiresAt,
      },
    };
  } catch {
    return FAILED;
  }
}
