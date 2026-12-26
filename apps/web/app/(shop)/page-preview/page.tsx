import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { HomeSections } from '../../../src/home/home-sections.tsx';
import { InfoPage } from '../../../src/info/info-page.tsx';
import { INFO_PAGE_NAMES } from '../../../src/info/info-route.tsx';
import { ForgetPreviewToken } from '../../../src/page-preview/forget-token.tsx';
import { PreviewBar } from '../../../src/page-preview/preview-bar.tsx';
import { previewToken, readPagePreview } from '../../../src/page-preview/preview-source.ts';
import { apiGet } from '../../../src/storefront/api.ts';
import {
  loadLayoutContent,
  placedModules,
  type HomeReader,
} from '../../../src/storefront/home-source.ts';
import { planNotesOf } from '../../../src/storefront/plan-source.ts';
import {
  infoPageOf,
  LEGAL_INFO_PAGES,
  type InfoPageKey,
} from '../../../src/storefront/info-page-source.ts';
import { landingFrom } from '../../../src/storefront/landing-source.ts';

export const dynamic = 'force-dynamic';

/** Never indexed, whatever the Market's indexing switch says (the proxy also sends the header). */
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The page preview (page editor design v5 section 6, PR 1.1): one version of one page, opened by
 * an admin's Preview window with a one-time token. The token is spent by the read, then the page
 * is drawn with the same components and parsers as its public route, so what the admin sees is
 * what buyers would see. Showcases come from the preview answer (a never-published draft built
 * from its draft); every other read (categories, shelves, slides) is the public one.
 */
export default async function PagePreviewRoute({ searchParams }: Props = {}) {
  const raw = (await searchParams)?.['token'];
  const token = previewToken(Array.isArray(raw) ? undefined : raw);
  const t = await getTranslations('page-preview');
  if (token === null) return <PreviewEnded title={t('ended-title')} body={t('ended-body')} />;
  const read = await readPagePreview(token);
  if (read.kind === 'ended') {
    return <PreviewEnded title={t('ended-title')} body={t('ended-body')} />;
  }
  if (read.kind === 'failed') return <PreviewEnded title={t('label')} body={t('failed')} />;
  const bar = (
    <>
      <ForgetPreviewToken />
      <PreviewBar
        version={read.version}
        notes={read.notes}
        sliderNotes={read.sliderNotes}
        planNotes={planNotesOf(read.page.body, placedModules(read.page.body) ?? [])}
      />
    </>
  );
  if (read.draw === 'info') {
    const content = infoPageOf(read.page.body);
    const key = read.key as InfoPageKey | null;
    const names = await getTranslations('coming-soon');
    const name =
      key === null
        ? ''
        : key === 'review-policy'
          ? (await getTranslations('review-policy'))('title')
          : names(`pages.${INFO_PAGE_NAMES[key]}`);
    return (
      <>
        {bar}
        {content === null ? null : (
          <InfoPage
            name={name}
            content={content}
            legal={key !== null && LEGAL_INFO_PAGES.has(key)}
            showHelp={key !== 'help' && key !== 'help-contact'}
          />
        )}
      </>
    );
  }
  // The preview's own showcases stand in for the public showcases read; nothing else changes.
  const reader: HomeReader = (path) =>
    path.startsWith('search/showcases?')
      ? Promise.resolve({ kind: 'ok', body: read.showcases })
      : apiGet<unknown>(path);
  const content = await loadLayoutContent(
    read.page,
    reader,
    undefined,
    undefined,
    undefined,
    await getLocale(),
  );
  if (read.draw === 'home') {
    return (
      <>
        {bar}
        <HomeSections
          sections={content.sections}
          categories={content.categories}
          sellers={content.sellers}
        />
      </>
    );
  }
  // A landing page is drawn as its public route draws it: every module in the layout's order.
  const home = await getTranslations('home');
  const facts = landingFrom(read.page.body);
  const plans = await getTranslations('plans');
  const title = 'title' in facts ? facts.title : '';
  const ownName =
    read.key === 'club' || read.key === 'sell-plans' ? plans(`pages.${read.key}`) : home('title');
  return (
    <>
      {bar}
      <HomeSections
        sections={content.sections}
        categories={content.categories}
        sellers={content.sellers}
        heading={title === '' ? ownName : title}
      />
    </>
  );
}

function PreviewEnded({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <article className="state">
      <ForgetPreviewToken />
      <h1>{title}</h1>
      <p>{body}</p>
    </article>
  );
}
