import { hasClaimWord } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  buyersReadName,
  type FieldIssue,
  type Owner,
  type PromotionDraft,
} from '../domain/promotion';
import type { PromotionsDependencies } from './promotions-dependencies';

/**
 * A name a seller wrote and buyers read never claims a certification: only the badge built from the
 * seller's certificates does (CERT-01). Two checks, either refuses: the Market's own certification
 * terms, and the shared claim words, which know the languages of the site (the name does not say in
 * which one it is written, so no language's exceptions apply). `null`: certification did not answer.
 */
export async function nameClaimIssues(
  deps: Pick<PromotionsDependencies, 'nameClaims'>,
  context: CallContext,
  owner: Owner,
  draft: Pick<PromotionDraft, 'name' | 'type'>,
): Promise<readonly FieldIssue[] | null> {
  if (owner.kind !== 'seller' || !buyersReadName(draft.type)) return [];
  const claims =
    hasClaimWord(draft.name) || (await deps.nameClaims.holdsClaim(context, draft.name));
  if (claims === null) return null;
  return claims ? [{ path: 'name', code: 'claim-term' }] : [];
}
