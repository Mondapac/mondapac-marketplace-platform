import { EmptyState, LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { AgentShell } from '../../src/server/agent-shell.tsx';
import { requireSession } from '../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('home');
  return { title: t('page-title') };
}

/**
 * The portal's home: who is signed in and a page that says the portal is coming. Phase E builds
 * the portal (the agent's shops, monthly net sales, statements and the conversation).
 */
export default async function HomePage() {
  const t = await getTranslations();
  const read = await requireSession();
  if (read.kind === 'unavailable') {
    return (
      <main className="mx-auto w-full max-w-(--mp-size-form-max) p-4">
        <LoadError
          title={t('route.unavailable.title')}
          message={t('route.unavailable.message')}
          retryLabel={t('route.error.retry')}
        />
      </main>
    );
  }
  const { session } = read;
  return (
    <AgentShell session={session}>
      <EmptyState
        size="page"
        icon="clock"
        title={t('home.title', { name: session.displayName })}
        body={t('home.body')}
      />
    </AgentShell>
  );
}
