'use client';

import { Badge, Button, Card } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstantInZone } from '../../shared/format.ts';
import { listText, partsText } from '../../shared/intl.ts';
import type { SliderVersion, SliderView } from './slider-types.ts';

/** The published versions, newest first; a restore copies one into the draft. */
export function SliderHistory({
  view,
  zone,
  canRestore,
  blocked,
  onRestore,
}: {
  readonly view: SliderView;
  readonly zone: string;
  readonly canRestore: boolean;
  /** The draft has changes that are not saved: a restore would lose them. */
  readonly blocked: boolean;
  readonly onRestore: (version: SliderVersion) => void;
}) {
  const t = useTranslations('content.sliders.versions');
  const locale = useLocale();
  const changesOf = ({ changes }: SliderVersion) =>
    listText(
      [
        ...(['added', 'removed', 'changed'] as const)
          .filter((kind) => changes[kind] > 0)
          .map((kind) => t(kind, { count: changes[kind] })),
        ...(['reordered', 'display'] as const)
          .filter((kind) => changes[kind])
          .map((kind) => t(kind)),
      ],
      locale,
    );
  return (
    <Card title={t('title')}>
      {view.versions.length === 0 ? <p className="m-0 text-fg-muted">{t('empty')}</p> : null}
      {blocked && canRestore && view.versions.length > 0 ? (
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
                      version.publishedBy.displayName ?? '',
                      changesOf(version),
                    ].filter((part) => part !== ''),
                    locale,
                  )}
                </span>
              </span>
              {canRestore ? (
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
    </Card>
  );
}
