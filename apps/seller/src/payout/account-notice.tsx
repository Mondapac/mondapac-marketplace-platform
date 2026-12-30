import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { PayoutAccountNoticeBanner } from './account-notice-banner.tsx';
import { PAYOUT_ACCOUNT_CASE_PATH, payoutAccountAskedOf } from './account-notice-types.ts';
import { PAYOUT_MANAGE_PERMISSION } from './types.ts';

/**
 * The notice about a missing payout account, on Home and on the account's own page, streamed in so the
 * page never waits for it. Nothing shows when nothing is asked or when the read fails.
 */
export function PayoutAccountNotice({
  permissionKeys,
  onAccountPage = false,
  accountReady = false,
}: {
  readonly permissionKeys: readonly string[];
  readonly onAccountPage?: boolean;
  /** As the page has just read it. */
  readonly accountReady?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <Notice
        isOwner={permissionKeys.includes(PAYOUT_MANAGE_PERMISSION)}
        onAccountPage={onAccountPage}
        accountReady={accountReady}
      />
    </Suspense>
  );
}

async function Notice(props: {
  readonly isOwner: boolean;
  readonly onAccountPage: boolean;
  readonly accountReady: boolean;
}) {
  const answer = await serverGet<unknown>(PAYOUT_ACCOUNT_CASE_PATH);
  const asked = answer.kind === 'ok' ? payoutAccountAskedOf(answer.body) : null;
  return asked === null ? null : <PayoutAccountNoticeBanner asked={asked} {...props} />;
}
