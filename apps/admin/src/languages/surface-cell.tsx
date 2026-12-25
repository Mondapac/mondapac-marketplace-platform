'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LanguageStateBadge } from './state-badge.tsx';
import {
  PANEL_PREVIEW_READY,
  surfaceHref,
  type LanguageSurface,
  type SurfaceState,
} from './types.ts';

/**
 * One language on one surface in the Languages table: its state, and for a language that is not
 * published there what is left to do. The whole cell opens the language on that surface.
 */
export function SurfaceCell({
  code,
  name,
  surface,
  state,
  isDefault,
}: {
  readonly code: string;
  /** The English name of the language, for the link's name. */
  readonly name: string;
  readonly surface: LanguageSurface;
  /** Null when the surfaces could not be read. */
  readonly state: SurfaceState | null;
  /** The language this surface always shows. */
  readonly isDefault: boolean;
}) {
  const t = useTranslations('languages');
  // Below the table's width each cell is a line of its own, so it says which surface it is.
  const label = <span className="text-fg-muted sm:sr-only">{t(`surface.${surface}`)}</span>;
  if (isDefault) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        {label}
        <LanguageStateBadge state="published" />
        <span className="text-fg-muted">{t('default')}</span>
      </span>
    );
  }
  if (state === null) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2 text-fg-muted">
        {label}
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t('surfaces-unknown')}</span>
      </span>
    );
  }
  const note =
    state.state === 'published'
      ? null
      : state.ready
        ? // A panel nobody can preview yet is not offered, whatever its checks say.
          t(surface === 'site' || PANEL_PREVIEW_READY[surface] ? 'ready' : 'waiting-preview')
        : t('checks-left', { count: state.checksLeft });
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {label}
      <LanguageStateBadge state={state.state} />
      <Link
        href={surfaceHref(code, surface)}
        className="inline-flex items-center text-link hover:underline max-lg:min-h-11"
      >
        {note ?? t('open')}
        <span className="sr-only">
          {t('cell-context', { name, surface: t(`surface.${surface}`) })}
        </span>
      </Link>
    </span>
  );
}
