import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import type { SellerSession } from '../server/session.ts';
import { TeamAccessCard } from './team-access-card.tsx';
import {
  TEAM_ACCESS_PATH,
  TEAM_ACCESS_PERMISSION,
  type TeamAccessUpdateView,
} from './team-access-types.ts';

/**
 * "Update team access" for the store owner (seller panel upgrade 0.3), streamed in so the page
 * never waits for it. Nothing shows to a member, when nothing waits, or when the read fails: the
 * team then simply keeps its access, and the card is there on a later visit.
 */
export function TeamAccessUpdate({
  session,
  className,
}: {
  readonly session: SellerSession;
  /** The space the card needs on its page; nothing is drawn without a card. */
  readonly className?: string;
}) {
  if (!session.permissionKeys.includes(TEAM_ACCESS_PERMISSION)) return null;
  return (
    <Suspense fallback={null}>
      <Pending csrfToken={session.csrfToken} className={className} />
    </Suspense>
  );
}

async function Pending({
  csrfToken,
  className,
}: {
  readonly csrfToken: string;
  readonly className: string | undefined;
}) {
  const result = await serverGet<TeamAccessUpdateView>(TEAM_ACCESS_PATH);
  if (result.kind !== 'ok' || result.body.pending === null) return null;
  return (
    <div className={className}>
      <TeamAccessCard pending={result.body.pending} csrfToken={csrfToken} />
    </div>
  );
}
