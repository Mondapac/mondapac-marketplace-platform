import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { supportEmail } from '../server/support-email.ts';
import { BuyingNoticeBanner } from './buying-notice-banner.tsx';
import { BUYING_STATUS_PATH, buyingNoticeOf } from './types.ts';

/**
 * The notice on Home about a store that its GST status closes for buying (tax section PR 0.6),
 * streamed in so the page never waits for it. Nothing shows for an open store or when the read fails.
 */
export function BuyingNotice({ zone }: { readonly zone: string | null }) {
  return (
    <Suspense fallback={null}>
      <Notice zone={zone} />
    </Suspense>
  );
}

async function Notice({ zone }: { readonly zone: string | null }) {
  const answer = await serverGet<unknown>(BUYING_STATUS_PATH);
  const notice = answer.kind === 'ok' ? buyingNoticeOf(answer.body) : null;
  if (notice === null) return null;
  return <BuyingNoticeBanner notice={notice} zone={zone} supportEmail={await supportEmail()} />;
}
