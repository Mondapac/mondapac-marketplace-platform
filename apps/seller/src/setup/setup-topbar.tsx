import { Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SETUP_ROOT } from './steps.ts';

/** The bar of the setup pages, in place of the panel's menu: what this is and the way back. */
export function SetupTopbar({
  back = true,
  actions,
}: {
  /** The way to the account page. A phone has it in "All steps" or in the bar at the bottom. */
  readonly back?: boolean;
  readonly actions?: ReactNode;
}) {
  const t = useTranslations();
  const name = t('panel.name');
  return (
    <header className="sticky top-0 z-30 flex h-(--mp-size-topbar-phone) items-center gap-3 border-b border-line bg-surface px-4 md:h-(--mp-size-topbar) md:px-6">
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent font-semibold text-on-accent"
      >
        {name.charAt(0)}
      </span>
      <p className="min-w-0 truncate font-semibold text-fg">{t('sellers.step.setup')}</p>
      {!back ? null : (
        <Link
          href={SETUP_ROOT}
          className="hidden min-h-11 min-w-0 items-center gap-1 border-s border-line ps-3 text-sm font-medium text-link hover:underline md:inline-flex"
        >
          <Icon name="chevron-left" />
          <span className="truncate">{t('sellers.step.back')}</span>
        </Link>
      )}
      <div className="ms-auto flex shrink-0 items-center gap-1">{actions}</div>
    </header>
  );
}
