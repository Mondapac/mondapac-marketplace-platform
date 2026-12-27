'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { PageDetail } from './page-types.ts';

/** The modules the seller panel can draw as text (apps/seller `src/setup/seller-terms.ts`). */
const TEXT_MODULES = ['text-block', 'image-text', 'faq'];

/**
 * The warning of the Seller terms when they hold a picture or another part the seller panel cannot
 * draw: a seller must read the whole text to agree, so with such a part nobody can send an
 * application. The draft is saved all the same. Both Terms pages also say that a published version
 * counts as new.
 */
export function SellerTermsWarning({
  page,
  moduleName,
}: {
  readonly page: Pick<PageDetail, 'systemKey' | 'draft'>;
  readonly moduleName: (key: string) => string;
}) {
  const t = useTranslations('content.pages.editor.seller-terms');
  const buyers = useTranslations('content.pages.editor.buyer-terms');
  // Every published version counts as new for the rule `buyer-terms-notice` (ADR-0076).
  if (page.systemKey === 'terms') {
    return (
      <Banner tone="info" title={buyers('title')}>
        <p>{buyers('body')}</p>
      </Banner>
    );
  }
  if (page.systemKey !== 'seller-terms') return null;
  // The buyer site and the seller panel do not get the modules of a section that is switched off.
  const hidden = new Set(
    Object.values(page.draft.layout ?? {})
      .flat()
      .filter((section) => !section.shown)
      .flatMap((section) => section.columns.flatMap((column) => column.modules)),
  );
  const blocking = Object.values(page.draft.placements)
    .flat()
    .filter(
      ({ id, enabled, module, config }) =>
        enabled &&
        !hidden.has(id) &&
        (!TEXT_MODULES.includes(module) ||
          (module === 'image-text' && (config['image'] ?? null) !== null)),
    );
  // Every published version counts as new for the rule `seller-terms-acceptance` (ADR-0076).
  const note = (
    <Banner tone="info" title={t('new-version')}>
      <p>{t('new-version-body')}</p>
    </Banner>
  );
  if (blocking.length === 0) return note;
  return (
    <>
      <Banner tone="critical" title={t('title')}>
        <p>{t('body')}</p>
        <ul className="mt-1 list-disc ps-5">
          {blocking.map(({ id, module }) => (
            <li key={id}>{moduleName(module)}</li>
          ))}
        </ul>
      </Banner>
      {note}
    </>
  );
}
