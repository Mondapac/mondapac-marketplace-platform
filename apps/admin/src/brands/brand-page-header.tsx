'use client';

import {
  Button,
  LinkButton,
  Menu,
  WIDE_QUERY,
  toast,
  useMediaQuery,
  type MenuItem,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import type { ConfirmKind } from './brand-confirm-dialog.tsx';
import { brandPath, type BrandDetail } from './types.ts';

/** What a header button asks the page to open. */
export type HeaderAction =
  | { readonly kind: 'confirm'; readonly action: ConfirmKind }
  | {
      readonly kind: 'merge';
    };

/**
 * The buttons of the brand page's one-row header (brands upgrade 1.1). From 640 px: View on site
 * (a live brand), the status's main button (Merge into… for a live brand; Turn down… and Approve…
 * for a proposal) and More with the rest (Archive…, Merge into… of a proposal, Copy link). On a
 * phone: View on site (Approve… for a proposal) and ⋯ with everything else. While the page has
 * unsaved changes a decision waits: its button is off and says why.
 */
export function BrandHeaderActions({
  brand,
  canEdit,
  dirty,
  storefrontOrigin,
  onAction,
}: {
  readonly brand: BrandDetail;
  readonly canEdit: boolean;
  readonly dirty: boolean;
  readonly storefrontOrigin: string | null;
  readonly onAction: (action: HeaderAction) => void;
}) {
  const t = useTranslations('brands.page.header');
  const tb = useTranslations('brands');
  const wide = useMediaQuery(WIDE_QUERY);
  const live = brand.status === 'active';
  const proposal = brand.status === 'draft';
  const siteHref =
    live && storefrontOrigin !== null ? `${storefrontOrigin}/brands/${brand.slug}` : null;
  const waits = dirty ? { disabled: true, reason: t('save-first') } : {};
  const reasonId = useId();
  // A decision button that waits for a save says why, on show and to a screen reader.
  const decides = canEdit && (live || proposal);
  const waitProps = dirty ? { softDisabled: true, 'aria-describedby': reasonId } : {};
  const withReason = (buttons: ReactNode) => (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      {buttons}
      {dirty && decides ? (
        <p id={reasonId} className="m-0 text-sm text-fg-muted">
          {t('save-first')}
        </p>
      ) : null}
    </div>
  );

  const copyLink = () => {
    const href = `${window.location.origin}${brandPath(brand.id)}`;
    void navigator.clipboard?.writeText(href).then(
      () => toast.success(t('copied')),
      () => toast.error(t('copy-failed')),
    );
  };

  const merge: MenuItem = {
    id: 'merge',
    label: tb('list.actions.merge'),
    ...waits,
    onSelect: () => onAction({ kind: 'merge' }),
  };
  const archive: MenuItem = {
    id: 'archive',
    label: tb('list.actions.archive'),
    tone: 'critical',
    ...waits,
    onSelect: () => onAction({ kind: 'confirm', action: 'archive' }),
  };
  const turnDown: MenuItem = {
    id: 'reject',
    label: tb('list.actions.reject'),
    tone: 'critical',
    ...waits,
    onSelect: () => onAction({ kind: 'confirm', action: 'reject' }),
  };
  const copy: MenuItem = { id: 'copy', label: t('copy-link'), onSelect: copyLink };
  const site: MenuItem | null =
    siteHref === null
      ? null
      : {
          id: 'site',
          label: tb('list.actions.site'),
          onSelect: () => window.open(siteHref, '_blank', 'noopener,noreferrer'),
        };

  const siteButton =
    siteHref === null ? null : (
      <LinkButton variant="secondary" href={siteHref} target="_blank" rel="noopener noreferrer">
        {tb('list.actions.site')}
      </LinkButton>
    );
  const approve =
    canEdit && proposal ? (
      <Button {...waitProps} onClick={() => onAction({ kind: 'confirm', action: 'approve' })}>
        {tb('list.actions.approve')}
      </Button>
    ) : null;

  if (!wide) {
    const items: MenuItem[] = [
      ...(proposal && site !== null ? [site] : []),
      ...(canEdit && (live || proposal) ? [merge] : []),
      ...(canEdit && live ? [archive] : []),
      ...(canEdit && proposal ? [turnDown] : []),
      copy,
    ];
    return withReason(
      <div className="flex flex-wrap items-center gap-2">
        {approve ?? siteButton}
        <Menu label={t('more-label', { name: brand.name })} items={items} />
      </div>,
    );
  }

  const more: MenuItem[] = [
    ...(canEdit && proposal ? [merge] : []),
    ...(canEdit && live ? [archive] : []),
    copy,
  ];
  return withReason(
    <div className="flex flex-wrap items-center gap-2">
      {siteButton}
      {canEdit && proposal ? (
        <Button
          variant="secondary"
          {...waitProps}
          onClick={() => onAction({ kind: 'confirm', action: 'reject' })}
        >
          {tb('list.actions.reject')}
        </Button>
      ) : null}
      {approve}
      {canEdit && live ? (
        <Button variant="secondary" {...waitProps} onClick={() => onAction({ kind: 'merge' })}>
          {tb('list.actions.merge')}
        </Button>
      ) : null}
      <Menu label={t('more-label', { name: brand.name })} text={t('more')} items={more} />
    </div>,
  );
}
