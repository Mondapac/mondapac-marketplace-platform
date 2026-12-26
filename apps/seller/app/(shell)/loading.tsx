import { RouteLoading, SIDEBAR_COOKIE, sidebarCollapsed } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { ShellLoading } from '../../src/setup/shell-loading.tsx';

/** Shown while a page renders on the server; the frame matches the shell, so nothing jumps. */
export default async function Loading() {
  const t = await getTranslations('route');
  const collapsed = sidebarCollapsed((await cookies()).get(SIDEBAR_COOKIE)?.value);
  return (
    <ShellLoading label={t('loading')}>
      <RouteLoading label={t('loading')} collapsed={collapsed} />
    </ShellLoading>
  );
}
