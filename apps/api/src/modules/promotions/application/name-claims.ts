import { hasClaimWordInSellerText } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  buyersReadName,
  type FieldIssue,
  type Owner,
  type PromotionDraft,
} from '../domain/promotion';
import type { PromotionsDependencies } from './promotions-dependencies';

/**
 * A text a seller wrote and buyers read never claims a certification: only the badge built from the
 * seller's certificates does (CERT-01). That is the name of some types, and the code of a new
 * promotion (the cart names it back; it never changes, so an edit does not ask again). Two checks,
 * either refuses: the Market's own certification terms, and the shared claim words in their strictest
 * form, which knows the languages of the site and words that are glued together or split by signs (the
 * text does not say in which language it is written, so no language's exceptions apply). `null`: certification did not answer.
 */
export async function claimIssues(
  deps: Pick<PromotionsDependencies, 'nameClaims'>,
  context: CallContext,
  owner: Owner,
  draft: Pick<PromotionDraft, 'name' | 'type' | 'code'>,
  write: 'create' | 'edit',
): Promise<readonly FieldIssue[] | null> {
  if (owner.kind !== 'seller') return [];
  const read: { path: string; text: string }[] = [];
  if (buyersReadName(draft.type)) read.push({ path: 'name', text: draft.name });
  if (write === 'create' && draft.code !== null) read.push({ path: 'code', text: draft.code });
  const issues: FieldIssue[] = [];
  for (const { path, text } of read) {
    const claims =
      hasClaimWordInSellerText(text) || (await deps.nameClaims.holdsClaim(context, text));
    if (claims === null) return null;
    if (claims) issues.push({ path, code: 'claim-term' });
  }
  return issues;
}
