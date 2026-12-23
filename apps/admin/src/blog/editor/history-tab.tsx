'use client';

import { Badge, RevisionCard } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatInstantInZone } from '../../shared/format.ts';
import type { VersionHistoryItem } from './types.ts';

const STATE_TONE: Readonly<Record<string, 'success' | 'info' | 'attention' | 'neutral'>> = {
  live: 'success',
  approved: 'success',
  in_review: 'info',
  returned: 'attention',
};

/**
 * The History tab (spec section 6): every version of the post, newest first, as the shared
 * revision cards: who wrote it and when, a reviewer's edit, when it was sent, the reviewer's
 * decision with their note, and when it went live. The newest card is open.
 */
export function HistoryTab({
  versions,
  accountId,
  zone,
}: {
  readonly versions: readonly VersionHistoryItem[];
  readonly accountId: string;
  readonly zone: string;
}) {
  const t = useTranslations('blog.editor.history');
  const locale = useLocale();
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(versions[0] === undefined ? [] : [versions[0].id]),
  );
  const when = (iso: string | null) => formatInstantInZone(iso, locale, zone);
  if (versions.length === 0) return <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-fg-muted">{t('intro')}</p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {versions.map((version) => {
          const by =
            version.createdBy === undefined
              ? ''
              : ` ${version.createdBy === accountId ? t('by-you') : t('by-other')}`;
          const stateLabel = t.has(`state.${version.state}`)
            ? t(`state.${version.state}`)
            : version.state;
          return (
            <RevisionCard
              key={version.id}
              title={t('version', { n: version.versionNo })}
              badges={<Badge tone={STATE_TONE[version.state] ?? 'neutral'}>{stateLabel}</Badge>}
              summary={`${t('created', { at: when(version.createdAt) })}${by}`}
              open={open.has(version.id)}
              onToggle={() =>
                setOpen((current) => {
                  const next = new Set(current);
                  if (next.has(version.id)) next.delete(version.id);
                  else next.add(version.id);
                  return next;
                })
              }
            >
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                {version.submittedAt === null && !version.editedByReviewer ? (
                  <li className="text-fg-muted">{t('not-sent')}</li>
                ) : null}
                {version.editedByReviewer ? <li>{t('reviewer-edit')}</li> : null}
                {version.submittedAt === null ? null : (
                  <li>{t('submitted', { at: when(version.submittedAt) })}</li>
                )}
                {version.decision === null || version.decidedAt === null ? null : (
                  <li>
                    {t(version.decision === 'approved' ? 'approved' : 'changes', {
                      at: when(version.decidedAt),
                    })}
                  </li>
                )}
                {version.publishedAt === null ? null : (
                  <li>{t('published', { at: when(version.publishedAt) })}</li>
                )}
              </ul>
              {version.decisionNote ? (
                <div className="mt-3 rounded-md bg-muted p-3 text-sm">
                  <p className="m-0 font-medium">{t('note')}</p>
                  <p className="m-0 whitespace-pre-line wrap-anywhere">{version.decisionNote}</p>
                </div>
              ) : null}
            </RevisionCard>
          );
        })}
      </ol>
    </div>
  );
}
