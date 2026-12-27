import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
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

/** The published Seller terms, null when there are none, asked outside any unit: storefront reads them in its own. */
async function readTerms(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
): Promise<Result<LegalPageVersion | null, TermsUnavailable>> {
  try {
    return ok(await deps.pages.publishedVersion(context, SELLER_TERMS_PAGE));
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

/** The published Seller terms; none is as unavailable as unreadable ones to who wants to accept. */
async function publishedTerms(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
): Promise<Result<LegalPageVersion, TermsUnavailable>> {
  const terms = await readTerms(deps, context);
  if (!terms.ok) return terms;
  return terms.value === null ? err({ code: 'terms.unavailable' }) : ok(terms.value);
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

const invalid = (path: string) => ({ path, code: 'invalid' });
const outdated = (document: SellerDocument, currentVersionNo: number) =>
  err({ code: 'terms.outdated', document, currentVersionNo } as const);

type Member = NonNullable<ReturnType<typeof memberOf>>;

/** A document on show now, with what a record of it holds. */
type Shown = Pick<SellerAcceptanceRecord, 'document' | 'versionNo' | 'pageVersionId' | 'textHash'>;

const shownTerms = (terms: LegalPageVersion): Shown => ({
  document: 'seller-terms',
  versionNo: terms.versionNo,
  pageVersionId: terms.versionId,
  textHash: terms.textHash,
});

/** Records every document for the member's seller, or none, and answers their acceptances in order. */
function record(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  member: Member,
  documents: readonly Shown[],
): Promise<Result<readonly SellerAcceptance[], TermsUnavailable>> {
  const { market, correlationId } = context;
  const { acceptances, ids, clock, unitOfWork } = deps;
  return unitOfWork.run<readonly SellerAcceptance[], TermsUnavailable>(market, async () => {
    const acceptedAt = clock.now();
    const wanted = documents.map((shown): SellerAcceptanceRecord => ({
      id: ids.next<'SellerAcceptance'>(),
      ...member,
      ...shown,
      acceptedAt,
      correlationId,
    }));
    await acceptances.add(market, wanted);
    // The first acceptance of a version stands, whichever of a double click or a second tab wrote
    // it. It must be of the text on show now: a version whose text changed proves nothing.
    const standing: SellerAcceptance[] = [];
    for (const { document, versionNo, textHash, pageVersionId } of wanted) {
      const found = await acceptances.find(market, member.sellerId, document, versionNo);
      if (found === null) throw new Error(`accept-seller-documents: no ${document} was recorded`);
      if (found.textHash === textHash && found.pageVersionId === pageVersionId) {
        standing.push(acceptanceOf(found));
        continue;
      }
      logger.error({
        msg: 'legal.seller-acceptance.text-changed',
        document,
        versionNo,
        acceptanceId: found.id,
        marketId: market.marketId,
        correlationId,
      });
      return err({ code: 'terms.unavailable' });
    }
    return ok(standing);
  });
}

export async function acceptSellerDocuments(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  shown: AcceptedVersions,
): Promise<Result<SellerAcceptances, AcceptSellerDocumentsFailure>> {
  const member = memberOf(context);
  if (member === null) return err({ code: 'access.denied' });
  const termsNo = parseVersionNo(shown.sellerTerms);
  const statementNo = parseVersionNo(shown.licenceStatement);
  if (termsNo === null || statementNo === null) {
    const fields = [
      ...(termsNo === null ? [invalid('sellerTerms')] : []),
      ...(statementNo === null ? [invalid('licenceStatement')] : []),
    ];
    return err({ code: 'validation.failed', fields });
  }
  const terms = await publishedTerms(deps, context);
  if (!terms.ok) return terms;
  if (termsNo !== terms.value.versionNo) return outdated('seller-terms', terms.value.versionNo);
  if (statementNo !== LICENCE_STATEMENT.versionNo) {
    return outdated('licence-statement', LICENCE_STATEMENT.versionNo);
  }
  const recorded = await record(deps, context, member, [
    shownTerms(terms.value),
    {
      document: 'licence-statement',
      versionNo: statementNo,
      pageVersionId: null,
      textHash: sha256ContentHash(new TextEncoder().encode(LICENCE_STATEMENT.text)),
    },
  ]);
  if (!recorded.ok) return recorded;
  const [sellerTerms, licenceStatement] = recorded.value;
  return ok({ sellerTerms: sellerTerms!, licenceStatement: licenceStatement! });
}

/** The Seller terms alone, by a seller that is approved already. */
export async function acceptSellerTerms(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  shown: Pick<AcceptedVersions, 'sellerTerms'>,
): Promise<Result<SellerAcceptance, AcceptSellerDocumentsFailure>> {
  const member = memberOf(context);
  if (member === null) return err({ code: 'access.denied' });
  const versionNo = parseVersionNo(shown.sellerTerms);
  if (versionNo === null)
    return err({ code: 'validation.failed', fields: [invalid('sellerTerms')] });
  const terms = await publishedTerms(deps, context);
  if (!terms.ok) return terms;
  if (versionNo !== terms.value.versionNo) return outdated('seller-terms', terms.value.versionNo);
  const recorded = await record(deps, context, member, [shownTerms(terms.value)]);
  return recorded.ok ? ok(recorded.value[0]!) : recorded;
}

export async function sellerTermsAcceptedBy(
  deps: SellerAcceptanceDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<
  Result<
    { readonly versionNo: number; readonly accepted: ReadonlySet<Id<'Seller'>> } | null,
    Denied | TermsUnavailable
  >
> {
  const { actor, market } = context;
  if (actor.kind !== 'system') return err({ code: 'access.denied' });
  const terms = await readTerms(deps, context);
  if (!terms.ok || terms.value === null) return terms.ok ? ok(null) : terms;
  const { versionNo } = terms.value;
  return deps.unitOfWork.run(
    market,
    async () =>
      ok({
        versionNo,
        accepted: await deps.acceptances.acceptedBy(market, sellerIds, 'seller-terms', versionNo),
      }),
    { readOnly: true },
  );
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
