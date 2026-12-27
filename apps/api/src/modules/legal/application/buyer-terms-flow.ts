import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  BuyerTermsAgreement,
  BuyerTermsChange,
  BuyerTermsFailure,
} from '../contracts/buyer-terms.facade';
import type { LegalPageVersion, LegalPageVersionHistory } from '../contracts/legal-page-versions';
import type { BuyerTermsRepository } from './ports/buyer-terms.repository';

// Which version of the Terms of use a buyer accepted (lawyer's answer 24). Sign-up and "place order"
// say "you agree to the Terms of use"; the record is written afterwards from their events, with the
// version people read at that moment. Ids, a number and a hash: no name, email, device or text.

export interface BuyerTermsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly acceptances: BuyerTermsRepository;
  readonly pages: LegalPageVersionHistory;
  readonly ids: IdGenerator;
}

/** The storefront's key of the page. */
export const BUYER_TERMS_PAGE = 'terms';

/** The text that was read this long before a version is what its readers knew. */
const KNOWN_FOR_HOURS = 24;

const logger = new Logger('BuyerTerms');

/** The Terms at an instant, or now. Asked outside any unit: storefront reads them in its own. */
async function termsRead(
  deps: Pick<BuyerTermsDependencies, 'pages'>,
  context: CallContext,
  at: Temporal.Instant | null,
): Promise<Result<LegalPageVersion | null, BuyerTermsFailure>> {
  try {
    return ok(
      at === null
        ? await deps.pages.publishedVersion(context, BUYER_TERMS_PAGE)
        : await deps.pages.versionReadAt(context, BUYER_TERMS_PAGE, at),
    );
  } catch (error) {
    logger.error({
      msg: 'legal.buyer-terms.unreadable',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'terms.unavailable' });
  }
}

export async function recordBuyerTerms(
  deps: BuyerTermsDependencies,
  context: CallContext,
  { accountId, act, orderId, at }: BuyerTermsAgreement,
): Promise<Result<{ readonly recorded: boolean }, BuyerTermsFailure>> {
  const { actor, market, correlationId } = context;
  if (actor.kind !== 'system') return err({ code: 'access.denied' });
  const terms = await termsRead(deps, context, at);
  if (!terms.ok) return terms;
  const version = terms.value;
  // Nothing was on show to agree to.
  if (version === null) return ok({ recorded: false });
  return deps.unitOfWork.run(market, async () =>
    ok({
      recorded: await deps.acceptances.add(market, {
        id: deps.ids.next<'BuyerTermsAcceptance'>(),
        accountId,
        act,
        orderId,
        versionNo: version.versionNo,
        pageVersionId: version.versionId,
        textHash: version.textHash,
        acceptedAt: at,
        correlationId,
      }),
    }),
  );
}

export async function readBuyerTermsChange(
  deps: Pick<BuyerTermsDependencies, 'pages'>,
  context: CallContext,
): Promise<Result<BuyerTermsChange | null, BuyerTermsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const now = await termsRead(deps, context, null);
  if (!now.ok || now.value === null) return now.ok ? ok(null) : now;
  const { versionNo, publishedAt, textHash } = now.value;
  const before = await termsRead(deps, context, publishedAt.subtract({ milliseconds: 1 }));
  if (!before.ok) return before;
  if (before.value === null) return ok(null);
  // A slip that was put right within the day: buyers read again what they knew.
  const known = await termsRead(deps, context, publishedAt.subtract({ hours: KNOWN_FOR_HOURS }));
  if (!known.ok) return known;
  return ok(known.value?.textHash === textHash ? null : { versionNo, publishedAt });
}
