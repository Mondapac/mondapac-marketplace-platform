import { EmptyState, LinkButton } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../src/server/admin-shell.tsx';
import { requireSession } from '../../src/server/session.ts';

/** A panel page whose record or address does not exist: said inside the panel, menu included. */
export default async function NotFoundPage() {
  const gate = await requireSession();
  const t = await getTranslations('route.not-found');
  const said = (
    <EmptyState
      size="page"
      icon="search"
      title={t('title')}
      body={t('message')}
      action={<LinkButton href="/">{t('home')}</LinkButton>}
    />
  );
  return gate.kind === 'ok' ? (
    <AdminShell session={gate.session} activeId="" title={t('title')}>
      {said}
    </AdminShell>
  ) : (
    said
  );
}
