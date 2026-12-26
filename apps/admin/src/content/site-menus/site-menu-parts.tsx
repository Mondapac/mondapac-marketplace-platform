'use client';

import { Badge, Banner, Button, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, type RefObject } from 'react';
import { formatInstantInZone } from '../../shared/format.ts';
import { listText, partsText } from '../../shared/intl.ts';
import type { DocumentProblem } from '../document-command.ts';
import type {
  SiteMenuDocument,
  SiteMenuStatus,
  SiteMenuVersion,
  SiteMenuView,
} from './site-menu-types.ts';

// The parts both site menu editors share (CMS › Menus): the status, the refusals, the command
// dialogs and the version history.

/** The codes that mean the menu changed under the admin: the page is read again. */
export const STALE_CODES: ReadonlySet<string> = new Set([
  'storefront.conflict',
  'storefront.version-not-found',
]);

export function SiteMenuStatusBadges({ status }: { readonly status: SiteMenuStatus }) {
  const t = useTranslations('content.site-menus.state');
  return (
    <>
      <Badge tone={status === 'published' || status === 'changed' ? 'success' : 'neutral'}>
        {t(status === 'changed' ? 'published' : status)}
      </Badge>
      {status === 'changed' ? <Badge tone="attention">{t('changed')}</Badge> : null}
    </>
  );
}

export type SiteMenusTranslate = ReturnType<typeof useTranslations<'content.site-menus'>>;

export function problemText(problem: DocumentProblem, t: SiteMenusTranslate): string {
  if (problem.status === 403) return t('refused.denied');
  if (problem.status === 413) return t('refused.too-large');
  switch (problem.code) {
    case 'storefront.conflict':
      return t('refused.conflict');
    case 'storefront.version-not-found':
      return t('refused.version-gone');
    case 'storefront.nothing-to-publish':
      return t('publish.nothing');
    case 'storefront.site-menu-not-open':
      return t('not-open');
    case 'network':
      return t('refused.network');
    default:
      return t('refused.other');
  }
}

/** A row the site draws itself, around the admin's items. */
export function FixedRow({ label }: { readonly label: string }) {
  const t = useTranslations('content.site-menus.items');
  return (
    <p className="m-0 flex items-center justify-between gap-2 rounded-md border border-dashed border-line px-3 py-2 text-sm">
      <span>{label}</span>
      <Badge tone="neutral">{t('fixed')}</Badge>
    </p>
  );
}

/**
 * On a narrow screen the open entry's form is below the whole list: this goes back to the list
 * (Reza, PR 2149 review). Wider, the list stands beside the form and the button is not drawn.
 */
export function BackToList({ target }: { readonly target: RefObject<HTMLElement | null> }) {
  const t = useTranslations('content.site-menus.item');
  return (
    <Button
      variant="link"
      size="sm"
      className="mb-2 min-[900px]:hidden"
      onClick={() => {
        target.current?.scrollIntoView({ block: 'start' });
        target.current?.focus({ preventScroll: true });
      }}
    >
      {t('back')}
    </Button>
  );
}

/** One command in a dialog: the refusal, and Reload in place of the verb when the menu moved on. */
export function CommandDialog({
  title,
  confirm,
  pending,
  problem,
  onConfirm,
  onClose,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly pending: boolean;
  readonly problem: DocumentProblem | null;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations('content.site-menus');
  const router = useRouter();
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem !== null && STALE_CODES.has(problem.code);
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {t('reload')}
            </Button>
          ) : (
            <Button loading={pending} onClick={onConfirm}>
              {confirm}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null || problem.code === 'validation.failed' ? null : (
          <Banner tone="critical">{problemText(problem, t)}</Banner>
        )}
        {children}
      </div>
    </Dialog>
  );
}

export function Versions({
  view,
  settingText,
  zone,
  canRestore,
  blocked,
  onRestore,
}: {
  readonly view: Pick<SiteMenuView<SiteMenuDocument>, 'versions' | 'published'>;
  /** How a change of the menu's own setting reads (the Show more line, All top categories). */
  readonly settingText: string;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly blocked: boolean;
  readonly onRestore: (version: SiteMenuVersion) => void;
}) {
  const t = useTranslations('content.site-menus.versions');
  const locale = useLocale();
  if (view.versions.length === 0) return <p className="m-0 text-fg-muted">{t('empty')}</p>;
  const changesOfVersion = ({ changes }: SiteMenuVersion) =>
    listText(
      [
        ...(['added', 'removed', 'changed'] as const)
          .filter((kind) => changes[kind] > 0)
          .map((kind) => t(kind, { count: changes[kind] })),
        ...(changes.reordered ? [t('reordered')] : []),
        ...(changes.settings ? [settingText] : []),
      ],
      locale,
    );
  return (
    <div className="flex flex-col gap-3">
      {blocked && canRestore ? (
        <p className="m-0 text-sm text-fg-muted">{t('save-first')}</p>
      ) : null}
      <ol aria-label={t('title')} className="m-0 flex list-none flex-col gap-3 p-0">
        {view.versions.map((version) => {
          const live = view.published?.version === version.version;
          return (
            <li key={version.version} className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t('version', { n: version.version })}</span>
                  {live ? <Badge tone="success">{t('live')}</Badge> : null}
                  {version.restoredFrom === null ? null : (
                    <Badge tone="neutral">{t('restored-from', { n: version.restoredFrom })}</Badge>
                  )}
                </span>
                <span className="text-sm text-fg-muted">
                  {partsText(
                    [
                      formatInstantInZone(version.publishedAt, locale, zone),
                      version.publishedBy?.displayName ?? '',
                      changesOfVersion(version),
                    ].filter((part) => part !== ''),
                    locale,
                  )}
                </span>
              </span>
              {canRestore && !live ? (
                <Button
                  variant="secondary"
                  disabled={blocked}
                  aria-label={t('restore-version', { n: version.version })}
                  onClick={() => onRestore(version)}
                >
                  {t('restore')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
