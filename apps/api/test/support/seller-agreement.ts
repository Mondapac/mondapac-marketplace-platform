import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, ContentHash, Id, Result } from '@mondapac/shared-kernel';
import type {
  AcceptedVersions,
  AcceptSellerDocumentsFailure,
  LegalPageVersion,
  LegalPageVersionsRegistry,
  SellerAcceptance,
  SellerAcceptances,
} from '../../src/modules/legal';
import type { SellerDocuments } from '../../src/modules/sellers/application/ports/seller-documents';
import type { SubmissionAgreement } from '../../src/modules/sellers/domain/submission-agreement';

// What a seller agrees to when submitting (VER-11), for the tests that submit or store a revision.

/** The versions every fake here has on show. */
export const AGREED = { sellerTerms: 1, licenceStatement: 1, detailsStatement: 1 } as const;

/** The agreement of a revision a test builds by hand. */
export const TEST_AGREEMENT: SubmissionAgreement = {
  sellerTermsAcceptanceId: '0192b3c4-0000-7000-8000-00000000a001' as Id<'SellerAcceptance'>,
  licenceStatementAcceptanceId: '0192b3c4-0000-7000-8000-00000000a002' as Id<'SellerAcceptance'>,
  detailsStatementVersionNo: 1,
};

/** `legal` in memory: answers TEST_AGREEMENT's ids; `next` and `failing` stand for its refusals. */
export class FakeSellerDocuments implements SellerDocuments {
  readonly accepted: AcceptedVersions[] = [];
  next: AcceptSellerDocumentsFailure | null = null;
  current: Awaited<ReturnType<SellerDocuments['currentSellerDocuments']>> = ok({
    sellerTerms: { versionNo: 1, publishedAt: Temporal.Instant.from('2026-10-01T00:00:00Z') },
    licenceStatement: { versionNo: 1, text: 'I have the licences my business needs.' },
  });
  failing = false;
  /** Runs when the acceptance is asked for: shows it is asked outside the caller's unit of work. */
  onAccept: (() => void) | null = null;

  currentSellerDocuments(): ReturnType<SellerDocuments['currentSellerDocuments']> {
    return this.failing
      ? Promise.reject(new Error('legal is down'))
      : Promise.resolve(this.current);
  }

  acceptSellerDocuments(
    context: CallContext,
    shown: AcceptedVersions,
  ): Promise<Result<SellerAcceptances, AcceptSellerDocumentsFailure>> {
    this.onAccept?.();
    if (this.failing) return Promise.reject(new Error('legal is down'));
    if (this.next !== null) return Promise.resolve({ ok: false, error: this.next });
    this.accepted.push(shown);
    const actor = context.actor;
    const by = (id: Id<'SellerAcceptance'>): SellerAcceptance => ({
      id,
      versionNo: 1,
      acceptedAt: Temporal.Instant.from('2026-10-08T10:00:00Z'),
      acceptedBy: (actor.kind === 'authenticated' ? actor.accountId : '') as Id<'Account'>,
    });
    return Promise.resolve(
      ok({
        sellerTerms: by(TEST_AGREEMENT.sellerTermsAcceptanceId),
        licenceStatement: by(TEST_AGREEMENT.licenceStatementAcceptanceId),
      }),
    );
  }
}

/** Published Seller terms, for a database test whose Market has no pages; `published` is settable. */
export class PublishedSellerTerms implements LegalPageVersionsRegistry {
  published: LegalPageVersion | null = {
    versionId: '0192b3c4-0000-7000-8000-00000000b001' as Id<'StorefrontPageVersion'>,
    versionNo: 1,
    publishedAt: Temporal.Instant.from('2026-10-01T00:00:00Z'),
    textHash: `sha256:${'a'.repeat(64)}` as ContentHash,
  };

  register(): void {
    // The storefront module registers itself at start-up; this test's page stands instead.
  }

  publishedVersion(): Promise<LegalPageVersion | null> {
    return Promise.resolve(this.published);
  }

  versionReadAt(): Promise<LegalPageVersion | null> {
    return Promise.resolve(this.published);
  }
}
