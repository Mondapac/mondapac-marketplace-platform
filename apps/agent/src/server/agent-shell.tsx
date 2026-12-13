import 'server-only';
import { THEME_COOKIE, themeChoice } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { UserMenu } from '../auth/user-menu.tsx';
import { panelConfig } from './config.ts';
import type { AgentSession } from './session.ts';

/**
 * The minimal frame of a signed-in page: a top bar with the portal's name and the account menu
 * (name, theme, sign-out), and the page below. No sidebar yet: the portal's pages come in phase E
 * (ADR-0045, module notes).
 */
export async function AgentShell({
  session,
  children,
}: {
  readonly session: AgentSession;
  readonly children: ReactNode;
}) {
  const t = await getTranslations('panel');
  const theme = themeChoice((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <header className="flex h-(--mp-size-topbar-phone) items-center justify-between gap-3 border-b border-line bg-surface px-4 md:h-(--mp-size-topbar) md:px-6">
        <p className="min-w-0 truncate text-base font-semibold text-fg">
          {t('market', { marketName: panelConfig().marketName })}
          <span className="ms-2 font-normal text-fg-muted">{t('name')}</span>
        </p>
        <UserMenu
          name={session.displayName}
          email={session.email}
          theme={theme}
          csrfToken={session.csrfToken}
        />
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-6 md:px-6">
        {children}
      </main>
    </div>
  );
}
