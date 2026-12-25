import 'server-only';
import type { SubmitDocuments } from '../setup/types.ts';
import { sellerTermsOf } from '../setup/seller-terms.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';

interface CurrentDocuments {
  readonly sellerTerms: { readonly versionNo: number; readonly publishedAt: string };
  readonly licenceStatement: { readonly versionNo: number; readonly text: string };
  readonly detailsStatement: { readonly versionNo: number; readonly text: string };
}

async function readOnce(): Promise<SubmitDocuments | 'moved' | null> {
  const [current, page] = await Promise.all([
    serverGet<CurrentDocuments>('sellers/my-file/documents'),
    // No language: the source text, which is what the acceptance records (its hash covers no
    // translation).
    serverGet<unknown>('storefront/pages/seller-terms', { anonymous: true }),
  ]);
  if (current.kind !== 'ok' || page.kind !== 'ok') return null;
  const terms = sellerTermsOf(page.body, panelConfig().storefrontOrigin);
  if (terms === null) return null;
  const { sellerTerms, licenceStatement, detailsStatement } = current.body;
  // The text on the page must be the version the API will record.
  if (terms.versionNo !== sellerTerms.versionNo) return 'moved';
  return {
    sellerTerms: { ...sellerTerms, blocks: terms.blocks },
    licenceStatement,
    detailsStatement,
  };
}

/**
 * What the seller agrees to on the review step (VER-11), or null when it cannot be shown now. The
 * two reads can fall on both sides of a publish, so a mismatch is read once more.
 */
export async function loadSubmitDocuments(): Promise<SubmitDocuments | null> {
  const first = await readOnce();
  if (first !== 'moved') return first;
  const second = await readOnce();
  return second === 'moved' ? null : second;
}
