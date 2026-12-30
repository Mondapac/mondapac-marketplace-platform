import { EmptyState, LinkButton } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';

/** An address outside the panel's own pages that does not exist: no menu, and no session is read. */
export default async function NotFoundPage() {
  const t = await getTranslations('route.not-found');
  return (
    <main>
      <EmptyState
        size="page"
        icon="search"
        title={t('title')}
        body={t('message')}
        action={<LinkButton href="/">{t('home')}</LinkButton>}
      />
    </main>
  );
}
