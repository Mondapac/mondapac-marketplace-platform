import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  ContentHash,
  Id,
  IdGenerator,
  Result,
} from '@mondapac/shared-kernel';
import { sha256ContentHash } from '../../../platform/hashing/content-hash';
import { isActingAs, isPlatformAdminActor } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { LegalPageVersion, LegalPageVersions } from '../contracts/legal-page-versions';
import type {
  AcceptedVersions,
  AcceptSellerDocumentsFailure,
  CurrentSellerDocuments,
  SellerAcceptance,
  SellerAcceptances,
  TermsUnavailable,
} from '../contracts/seller-acceptance.facade';
import {
  LICENCE_STATEMENT,
  parseVersionNo,
  SELLER_TERMS_PAGE,
  type SellerDocument,
} from '../domain/seller-documents';
import type {
  SellerAcceptanceRecord,
  SellerAcceptanceRepository,
} from './ports/seller-acceptance.repository';

// The acceptance of the Seller terms and the licence statement (VER-11; seller sign-up journey PR
// 0.5a). Seller and member come from the session. The versions the client names must be the current
// ones, and the hash is taken here, so a record never names a text that was not on show. No
// network address, device, email or text is stored or logged.

export interface SellerAcceptanceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly acceptances: SellerAcceptanceRepository;
  readonly pages: LegalPageVersions;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

type Denied = { readonly code: 'access.denied' };

const logger = new Logger('SellerAcceptance');

/** The signed-in member and their seller; null for any other actor, an acting admin included. */
function memberOf(
  context: CallContext,
): { readonly sellerId: Id<'Seller'>; readonly accountId: Id<'Account'> } | null {
  const { actor } = context;
  if (
    actor.kind !== 'authenticated' ||
    actor.population !== 'seller' ||
    actor.sellerId === null ||
    isActingAs(actor)
  ) {
    return null;
  }
  return { sellerId: actor.sellerId, accountId: actor.accountId };
}

const acceptanceOf = (record: SellerAcceptanceRecord): SellerAcceptance => ({
  id: record.id,
  versionNo: record.versionNo,
  acceptedAt: record.acceptedAt,
  acceptedBy: record.accountId,
});

/** The published Seller terms, asked outside any unit: storefront reads them in its own. */
async function publishedTerms(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
): Promise<Result<LegalPageVersion, TermsUnavailable>> {
  try {
    const version = await deps.pages.publishedVersion(context, SELLER_TERMS_PAGE);
    return version === null ? err({ code: 'terms.unavailable' }) : ok(version);
  } catch (error) {
    logger.error({
      msg: 'legal.seller-terms.unreadable',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'terms.unavailable' });
  }
}

export async function viewSellerDocuments(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
): Promise<Result<CurrentSellerDocuments, Denied | TermsUnavailable>> {
  if (memberOf(context) === null) return err({ code: 'access.denied' });
  const terms = await publishedTerms(deps, context);
  if (!terms.ok) return terms;
  const { versionNo, publishedAt } = terms.value;
  return ok({
    sellerTerms: { versionNo, publishedAt },
    licenceStatement: { ...LICENCE_STATEMENT },
  });
}

export async function acceptSellerDocuments(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  shown: AcceptedVersions,
): Promise<Result<SellerAcceptances, AcceptSellerDocumentsFailure>> {
  const member = memberOf(context);
  if (member === null) return err({ code: 'access.denied' });
  const shownTerms = parseVersionNo(shown.sellerTerms);
  const shownStatement = parseVersionNo(shown.licenceStatement);
  if (shownTerms === null || shownStatement === null) {
    const fields = [
      ...(shownTerms === null ? [{ path: 'sellerTerms', code: 'invalid' }] : []),
      ...(shownStatement === null ? [{ path: 'licenceStatement', code: 'invalid' }] : []),
    ];
    return err({ code: 'validation.failed', fields });
  }
  const terms = await publishedTerms(deps, context);
  if (!terms.ok) return terms;
  const outdated = (document: SellerDocument, currentVersionNo: number) =>
    err({ code: 'terms.outdated', document, currentVersionNo } as const);
  if (shownTerms !== terms.value.versionNo) {
    return outdated('seller-terms', terms.value.versionNo);
  }
  if (shownStatement !== LICENCE_STATEMENT.versionNo) {
    return outdated('licence-statement', LICENCE_STATEMENT.versionNo);
  }

  const { market, correlationId } = context;
  const { acceptances, ids, clock, unitOfWork } = deps;
  const statementHash = sha256ContentHash(new TextEncoder().encode(LICENCE_STATEMENT.text));
  return unitOfWork.run<SellerAcceptances, TermsUnavailable>(market, async () => {
    const acceptedAt = clock.now();
    const record = (
      document: SellerDocument,
      versionNo: number,
      pageVersionId: Id<'StorefrontPageVersion'> | null,
      textHash: ContentHash,
    ): SellerAcceptanceRecord => ({
      id: ids.next<'SellerAcceptance'>(),
      ...member,
      document,
      versionNo,
      pageVersionId,
      textHash,
      acceptedAt,
      correlationId,
    });
    const now = {
      sellerTerms: record('seller-terms', shownTerms, terms.value.versionId, terms.value.textHash),
      licenceStatement: record('licence-statement', shownStatement, null, statementHash),
    };
    await acceptances.add(market, [now.sellerTerms, now.licenceStatement]);
    // The first acceptance of a version stands, whichever of a double click or a second tab wrote
    // it. It must be of the text on show now: a version whose text changed proves nothing.
    const standing = async (wanted: SellerAcceptanceRecord) => {
      const { document, versionNo } = wanted;
      const found = await acceptances.find(market, member.sellerId, document, versionNo);
      if (found === null) throw new Error(`accept-seller-documents: no ${document} was recorded`);
      if (found.textHash === wanted.textHash && found.pageVersionId === wanted.pageVersionId) {
        return acceptanceOf(found);
      }
      logger.error({
        msg: 'legal.seller-acceptance.text-changed',
        document,
        versionNo,
        acceptanceId: found.id,
        marketId: market.marketId,
        correlationId,
      });
      return null;
    };
    const sellerTerms = await standing(now.sellerTerms);
    const licenceStatement = await standing(now.licenceStatement);
    return sellerTerms === null || licenceStatement === null
      ? err({ code: 'terms.unavailable' })
      : ok({ sellerTerms, licenceStatement });
  });
}

export async function readSellerAcceptance(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  input: { readonly sellerId: Id<'Seller'>; readonly ids: readonly Id<'SellerAcceptance'>[] },
): Promise<
  Result<
    {
      readonly sellerTerms: SellerAcceptance | null;
      readonly licenceStatement: SellerAcceptance | null;
    },
    Denied
  >
> {
  const { actor, market } = context;
  if (!isPlatformAdminActor(actor)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run(
    market,
    async () => {
      const found = await deps.acceptances.findByIds(market, input.sellerId, input.ids);
      const of = (document: SellerDocument) => {
        const record = found.find((candidate) => candidate.document === document);
        return record === undefined ? null : acceptanceOf(record);
      };
      return ok({ sellerTerms: of('seller-terms'), licenceStatement: of('licence-statement') });
    },
    { readOnly: true },
  );
}
