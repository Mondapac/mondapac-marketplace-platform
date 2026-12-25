'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * The Terms and Privacy links inside an account sentence (`t.rich`). `newTab`: beside a form in the
 * middle of a page, where leaving would lose what the buyer typed; the link says so.
 */
export function useLegalLinks(newTab: boolean) {
  const t = useTranslations('rail');
  const link = (href: string) =>
    function LegalLink(chunks: ReactNode) {
      return newTab ? (
        <Link href={href} target="_blank" rel="noopener">
          {chunks}
          <span className="sr-only"> {t('new-tab')}</span>
        </Link>
      ) : (
        <Link href={href}>{chunks}</Link>
      );
    };
  return { terms: link('/terms'), privacy: link('/privacy') };
}
