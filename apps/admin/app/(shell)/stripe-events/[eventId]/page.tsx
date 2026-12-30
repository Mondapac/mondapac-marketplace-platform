import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { EventDetailView } from '../../../../src/stripe-events/event-detail.tsx';
import {
  EVENT_ID,
  VIEW_PERMISSION,
  type EventDetail,
} from '../../../../src/stripe-events/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('stripe-events.detail.page-title') };
}

export default async function StripeEventPage({
  params,
}: {
  readonly params: Promise<{ readonly eventId: string }>;
}) {
  const { eventId } = await params;
  if (!EVENT_ID.test(eventId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={t('stripe-events.detail.page-title')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const title = t('stripe-events.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="stripe-events" title={title}>
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'not-found') =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/stripe-events" label={title} />
        <PageHeader title={t(`stripe-events.${key}-title`)} />
        <p className="text-fg-muted">{t(`stripe-events.${key}`)}</p>
      </div>,
    );
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) return message('no-access');
  const result = await serverGet<EventDetail>(`payments/admin/stripe-events/${eventId}`);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  if (result.kind !== 'ok') {
    return shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/stripe-events" label={title} />
        <PageHeader title={t('stripe-events.detail.page-title')} />
        <LoadError message={t('stripe-events.error.unavailable')} retryLabel={t('load.retry')} />
      </div>,
    );
  }
  return shell(
    <EventDetailView
      initial={result.body}
      zone={localZone(session.timezone, session.marketTimezone)}
      accountId={session.accountId}
      csrfToken={session.csrfToken}
    />,
  );
}
