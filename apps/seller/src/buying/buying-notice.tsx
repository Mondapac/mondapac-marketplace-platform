import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { supportEmail } from '../server/support-email.ts';
import { BuyingNoticeBanner } from './buying-notice-banner.tsx';
import { BUYING_STATUS_PATH, buyingNoticeOf } from './types.ts';

interface NoticeProps {
  readonly zone: string | null;
  /** The person may open the store's GST status page (Seller Owner). */
  readonly canReport: boolean;
}

/**
 * The notice on Home about a store that its GST status closes for buying, or whose status the
 * business register contradicts (ADR-0073 decisions 3.7 and 3.8), streamed in so the page never waits
 * for it. Nothing shows for any other store or when the read fails.
 */
export function BuyingNotice(props: NoticeProps) {
  return (
    <Suspense fallback={null}>
      <Notice {...props} />
    </Suspense>
  );
}

async function Notice({ zone, canReport }: NoticeProps) {
  const answer = await serverGet<unknown>(BUYING_STATUS_PATH);
  const notice = answer.kind === 'ok' ? buyingNoticeOf(answer.body) : null;
  if (notice === null) return null;
  return (
    <BuyingNoticeBanner
      notice={notice}
      zone={zone}
      supportEmail={await supportEmail()}
      canReport={canReport}
    />
  );
}
