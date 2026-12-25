import 'server-only';
import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { SETUP_ROOT } from '../setup/steps.ts';
import { readSellerZone } from './seller-zone.ts';
import { SellerShell } from './seller-shell.tsx';
import { requireSession, type SellerSession } from './session.ts';

/**
 * Invite customers and Exclusive perks, the two pages of the Marketing menu group that load their
 * own data in the browser: the session, the approval redirect, the no-access block when none of
 * `viewKeys` is held, and the shell with the page title. `render` gets the session once access is
 * known; the API checks every call again. Both were Settings pages until 2026-12-24
 * (`settingsRedirects` in next.config.ts keeps their old addresses).
 */
export async function marketingPage({
  activeId,
  titleKey,
  noAccessKey,
  viewKeys,
  render,
}: {
  readonly activeId: string;
  readonly titleKey: string;
  readonly noAccessKey: string;
  readonly viewKeys: readonly string[];
  /** `zone` is the zone of the page's times: the member's own, else the store's (ADR-0005). */
  readonly render: (session: SellerSession, zone: string | null) => ReactNode;
}): Promise<ReactNode> {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  // Marketing is for an approved seller; the others finish their file first.
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  const title = t(titleKey);
  const mayView = viewKeys.some((key) => session.permissionKeys.includes(key));
  const zone = session.timezone ?? (mayView ? await readSellerZone() : null);
  return (
    <SellerShell session={session} activeId={activeId} title={title}>
      {mayView ? (
        <>
          <PageHeader title={title} className="mb-4" />
          {render(session, zone)}
        </>
      ) : (
        <NoAccess
          title={t(`${noAccessKey}.title`)}
          body={t(`${noAccessKey}.body`)}
          pageTitle={title}
          backHref="/"
          backLabel={t('settings.back-home')}
        />
      )}
    </SellerShell>
  );
}
