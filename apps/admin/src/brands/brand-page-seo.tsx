'use client';

import { useTranslations } from 'next-intl';
import { GooglePreview } from '../seo/previews.tsx';
import type { BrandFormState } from './brand-form.ts';

/** The site's host and the brand's address, as a search result shows them. */
function addressOf(storefrontOrigin: string | null, slug: string): string {
  const path = `/brands/${slug === '' ? '…' : slug}`;
  if (storefrontOrigin === null) return path;
  try {
    return `${new URL(storefrontOrigin).host}${path}`;
  } catch {
    return path;
  }
}

/**
 * The Search (SEO) tab of the brand page. Today the site makes a brand's search title and
 * description itself, from the brand's name and short description; the tab shows roughly how that
 * looks in a search result. The brand's own search title, description and «Hide from search
 * engines» come with PR 3.2 of the upgrade.
 */
export function BrandSeoTab({
  form,
  storefrontOrigin,
}: {
  readonly form: BrandFormState;
  readonly storefrontOrigin: string | null;
}) {
  const t = useTranslations('brands.page.seo');
  const name = form.name.trim();
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <p className="m-0 text-sm text-fg-muted">{t('automatic')}</p>
      <GooglePreview
        address={addressOf(storefrontOrigin, form.slug.trim())}
        title={name === '' ? t('no-name') : name}
        description={form.summary.trim() === '' ? t('no-description') : form.summary.trim()}
      />
    </div>
  );
}
