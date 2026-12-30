import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { EvaluateClaims } from '../application/use-cases/evaluate-claims.use-case';
import type { EvaluateClaimsSystem } from '../application/use-cases/evaluate-claims-system.use-case';
import type { CertificationTypes } from '../application/use-cases/certification-types.use-case';
import type { CertificationTypesSystem } from '../application/use-cases/certification-types-system.use-case';
import type { AssertCategoriesRetirable } from '../application/use-cases/assert-categories-retirable.use-case';
import type { AssertCategoriesRetirableSystem } from '../application/use-cases/assert-categories-retirable-system.use-case';
import type { PlatformCategoriesRetired } from '../application/use-cases/platform-categories-retired.use-case';
import type { CertifiedCategories } from '../application/use-cases/certified-categories.use-case';
import type { SellerCertificateOverview } from '../application/use-cases/seller-certificate-overview.use-case';
import type { SellerValidCertificateTypes } from '../application/use-cases/seller-valid-certificate-types.use-case';
import type { SellerValidCertificateTypesSystem } from '../application/use-cases/seller-valid-certificate-types-system.use-case';
import type { AddTypeLanguageSystem } from '../application/use-cases/add-type-language-system.use-case';
import type { SellersOfIssuerSystem } from '../application/use-cases/sellers-of-issuer-system.use-case';
import type { ClaimTermList } from '../application/use-cases/claim-term-list.use-case';
import type { ClaimTermLocales } from '../application/use-cases/claim-term-locales.use-case';
import type { ClaimTermLocalesSystem } from '../application/use-cases/claim-term-locales-system.use-case';
import type { MatchClaimTerms } from '../application/use-cases/match-claim-terms.use-case';
import type { MatchClaimTermsSystem } from '../application/use-cases/match-claim-terms-system.use-case';
import type { MatchCandidateClaimTerms } from '../application/use-cases/match-candidate-claim-terms.use-case';
import type { MatchCandidateClaimTermsSystem } from '../application/use-cases/match-candidate-claim-terms-system.use-case';
import type {
  CandidateClaimTerms,
  CategoryReferencedByPolicy,
  CertificationFacade,
  CertificationTypeView,
  CertificationUnavailable,
  CertificationValidationFailed,
  ClaimTextInput,
  RetiredCategoriesFlagged,
  SellerCertificateOverviewRow,
  SellerValidCertificateTypesRow,
  TypeLanguageAdded,
} from '../contracts/certification.facade';
import type { ClaimTermMatch } from '../domain/claim-text-matcher';
import type { ClaimDecision, ClaimQuery } from '../domain/claim-types';

/** The use cases behind the facade, two per method (the `anonymous` and `system` pair). */
export interface CertificationFacadeUseCases {
  readonly evaluateClaims: EvaluateClaims;
  readonly evaluateClaimsSystem: EvaluateClaimsSystem;
  readonly claimTermList: ClaimTermList;
  readonly matchClaimTerms: MatchClaimTerms;
  readonly matchClaimTermsSystem: MatchClaimTermsSystem;
  readonly matchCandidateClaimTerms: MatchCandidateClaimTerms;
  readonly matchCandidateClaimTermsSystem: MatchCandidateClaimTermsSystem;
  readonly claimTermLocales: ClaimTermLocales;
  readonly claimTermLocalesSystem: ClaimTermLocalesSystem;
  readonly certificationTypes: CertificationTypes;
  readonly certificationTypesSystem: CertificationTypesSystem;
  readonly sellerCertificateOverview: SellerCertificateOverview;
  readonly sellerValidCertificateTypes: SellerValidCertificateTypes;
  readonly sellerValidCertificateTypesSystem: SellerValidCertificateTypesSystem;
  readonly sellersOfIssuerSystem: SellersOfIssuerSystem;
  readonly addTypeLanguageSystem: AddTypeLanguageSystem;
  readonly certifiedCategories: CertifiedCategories;
  readonly assertCategoriesRetirable: AssertCategoriesRetirable;
  readonly assertCategoriesRetirableSystem: AssertCategoriesRetirableSystem;
  readonly platformCategoriesRetired: PlatformCategoriesRetired;
}

type Failure = AccessDenied | CertificationValidationFailed | CertificationUnavailable;

/**
 * The implementation of {@link CertificationFacade} (design 8.1): each method passes the
 * caller's `CallContext` unchanged to one use case through `execute`, so the gate runs. The one
 * decision here is which of the pair; the gate still checks the rule.
 */
export class CertificationFacadeImplementation implements CertificationFacade {
  constructor(private readonly useCases: CertificationFacadeUseCases) {}

  evaluateClaims(
    context: CallContext,
    queries: readonly ClaimQuery[],
  ): Promise<Result<readonly ClaimDecision[], AccessDenied | CertificationValidationFailed>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.evaluateClaimsSystem
        : this.useCases.evaluateClaims;
    return useCase.execute(context, { queries });
  }

  matchClaimTerms(
    context: CallContext,
    texts: readonly ClaimTextInput[],
  ): Promise<Result<readonly (readonly ClaimTermMatch[])[], Failure>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.matchClaimTermsSystem
        : this.useCases.matchClaimTerms;
    return useCase.execute(context, { texts });
  }

  matchCandidateClaimTerms(
    context: CallContext,
    candidate: CandidateClaimTerms,
    texts: readonly ClaimTextInput[],
  ): Promise<Result<readonly (readonly ClaimTermMatch[])[], Failure>> {
    const input = { candidate, texts };
    return context.actor.kind === 'system'
      ? this.useCases.matchCandidateClaimTermsSystem.execute(context, input)
      : this.useCases.matchCandidateClaimTerms.execute(context, input);
  }

  async claimTermList(
    context: CallContext,
  ): Promise<Result<readonly string[], AccessDenied | CertificationUnavailable>> {
    const result = await this.useCases.claimTermList.execute(context, {});
    if (result.ok) return result;
    return result.error.code === 'access.denied'
      ? err(result.error)
      : err({ code: 'certification.unavailable' });
  }

  claimTermLocales(context: CallContext): Promise<Result<readonly string[], Failure>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.claimTermLocalesSystem
        : this.useCases.claimTermLocales;
    return useCase.execute(context, {});
  }

  certificationTypes(
    context: CallContext,
    filter: { readonly status?: 'active' | 'inactive' },
  ): Promise<Result<readonly CertificationTypeView[], Failure>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.certificationTypesSystem
        : this.useCases.certificationTypes;
    return useCase.execute(context, { filter });
  }

  async certifiedCategoryIds(
    context: CallContext,
  ): Promise<Result<readonly Id<'Category'>[], AccessDenied | CertificationUnavailable>> {
    const result = await this.useCases.certifiedCategories.execute(context, {});
    if (result.ok) return result;
    return result.error.code === 'access.denied'
      ? err(result.error)
      : err({ code: 'certification.unavailable' });
  }

  assertCategoriesRetirable(
    context: CallContext,
    categoryIds: readonly string[],
  ): Promise<Result<void, Failure | CategoryReferencedByPolicy>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.assertCategoriesRetirableSystem
        : this.useCases.assertCategoriesRetirable;
    return useCase.execute(context, { categoryIds });
  }

  platformCategoriesRetired(
    context: CallContext,
    categoryIds: readonly string[],
  ): Promise<Result<RetiredCategoriesFlagged, Failure>> {
    return this.useCases.platformCategoriesRetired.execute(context, { categoryIds });
  }

  async sellerCertificateOverview(
    context: CallContext,
    sellerIds: readonly string[],
  ): Promise<Result<readonly SellerCertificateOverviewRow[], Failure>> {
    const result = await this.useCases.sellerCertificateOverview.execute(context, { sellerIds });
    if (result.ok) return result;
    const { error } = result;
    if (error.code === 'access.denied' || error.code === 'validation.failed') {
      return err(error);
    }
    return err({ code: 'certification.unavailable' });
  }

  async sellerValidCertificateTypes(
    context: CallContext,
    sellerIds: readonly string[],
    typeCodes: readonly string[],
  ): Promise<Result<readonly SellerValidCertificateTypesRow[], Failure>> {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerValidCertificateTypesSystem
        : this.useCases.sellerValidCertificateTypes;
    const result = await useCase.execute(context, { sellerIds, typeCodes });
    if (result.ok) return result;
    const { error } = result;
    if (error.code === 'access.denied' || error.code === 'validation.failed') return err(error);
    return err({ code: 'certification.unavailable' });
  }

  async sellersOfIssuer(
    context: CallContext,
    issuerId: string,
    afterSellerId: string | null,
    limit: number,
  ): Promise<Result<readonly Id<'Seller'>[], Failure>> {
    const result = await this.useCases.sellersOfIssuerSystem.execute(context, {
      issuerId,
      afterSellerId,
      limit,
    });
    if (result.ok) return result;
    const { error } = result;
    if (error.code === 'access.denied' || error.code === 'validation.failed') return err(error);
    return err({ code: 'certification.unavailable' });
  }

  async addTypeLanguage(
    context: CallContext,
    language: string,
  ): Promise<Result<TypeLanguageAdded, Failure>> {
    const result = await this.useCases.addTypeLanguageSystem.execute(context, { language });
    if (result.ok) return result;
    const { error } = result;
    if (error.code === 'access.denied') return err(error);
    if (error.code === 'type.language-unknown') {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'language', code: 'unknown' }],
      });
    }
    return err({ code: 'certification.unavailable' });
  }
}
