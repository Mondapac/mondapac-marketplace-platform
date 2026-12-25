import type { SellerDraftingReader } from '../../src/modules/catalog/application/ports/seller-drafting.reader';

type Answer = Awaited<ReturnType<SellerDraftingReader['draftingEligibility']>>;

/** The catalog's drafting question with one answer (ADR-0071 decision 2); `approved` by default. */
export const draftingAnswers = (answer: Answer = 'approved'): SellerDraftingReader => ({
  draftingEligibility: () => Promise.resolve(answer),
});
