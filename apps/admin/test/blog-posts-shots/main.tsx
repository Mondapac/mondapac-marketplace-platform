import { AppShell, NavBadgeProvider, Sidebar, Topbar } from '@mondapac/ui';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BlogNavBadge } from '../../src/blog/nav-badge.tsx';
import { PostsList } from '../../src/blog/posts-list.tsx';
import { adminNav } from '../../src/nav.ts';

const params = new URLSearchParams(window.location.search);

/** `?shell` renders the list inside the panel shell with the Blog menu count (PR 1.3 review). */
function Shell({ children }: { readonly children: React.ReactNode }) {
  const t = useTranslations();
  if (!params.has('shell')) return <>{children}</>;
  return (
    <NavBadgeProvider>
      <BlogNavBadge enabled />
      <AppShell
        labels={{
          menu: t('nav.menu'),
          close: t('nav.close'),
          more: t('nav.more'),
          main: t('nav.main'),
          collapse: t('nav.collapse'),
          expand: t('nav.expand'),
          toasts: { region: t('toast.region'), close: t('toast.close') },
        }}
        collapsed={params.has('collapsed')}
        sidebar={
          <Sidebar
            panelName={t('panel.name')}
            items={adminNav.items}
            groups={adminNav.groups}
            activeId="blog"
            label={(key) => t(key)}
            openGroups={params.has('closed') ? [] : ['cms']}
          />
        }
        topbar={
          <Topbar pageTitle={t('blog.title')} trailLabel={t('nav.breadcrumb')} hidePhoneTitle />
        }
      >
        {children}
      </AppShell>
    </NavBadgeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <Shell>
      <main className="mx-auto max-w-7xl p-4 md:p-6">
        <h1 className="mb-2 text-2xl font-semibold">{messages.blog.title}</h1>
        <PostsList
          paging="pages"
          accountId="0190a000-0000-7000-8000-0000000000a1"
          marketId="AU"
          zone="Australia/Brisbane"
          canEdit
          canReview
          csrfToken="csrf-1"
          initialView="all"
        />
      </main>
    </Shell>
  </NextIntlClientProvider>,
);
