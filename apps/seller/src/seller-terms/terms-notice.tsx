import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { TermsNoticeBanner } from './terms-notice-banner.tsx';
import { TERMS_ACCEPT_PERMISSION, TERMS_REQUEST_PATH, termsAskedOf } from './types.ts';

/**
 * The notice on Home about new Seller terms, streamed in so the page never waits for it. Nothing shows
 * when nothing is asked or when the read fails.
 */
export function TermsNotice({ permissionKeys }: { readonly permissionKeys: readonly string[] }) {
  return (
    <Suspense fallback={null}>
      <Notice isOwner={permissionKeys.includes(TERMS_ACCEPT_PERMISSION)} />
    </Suspense>
  );
}

async function Notice({ isOwner }: { readonly isOwner: boolean }) {
  const answer = await serverGet<unknown>(TERMS_REQUEST_PATH);
  const asked = answer.kind === 'ok' ? termsAskedOf(answer.body) : null;
  if (asked === null) return null;
  return <TermsNoticeBanner asked={asked} isOwner={isOwner} now={Date.now()} />;
}
