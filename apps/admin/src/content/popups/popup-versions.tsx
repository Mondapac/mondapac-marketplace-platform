'use client';

import { useLocale, useTranslations } from 'next-intl';
import { shortInstantInZone } from '../../shared/format.ts';
import { EditorCard } from './popup-fields.tsx';
import type { PopupDetail } from './popup-types.ts';

/** The saved versions of a popup, newest first as the API answers them. */
export function PopupVersions({
  versions,
  zone,
}: {
  readonly versions: PopupDetail['versions'];
  readonly zone: string;
}) {
  const t = useTranslations('content.popups.editor');
  const locale = useLocale();
  return (
    <EditorCard section="versions" title={t('versions-title')}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {versions.map((version) => (
          <li key={version.id} className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="font-medium">{t('version-no', { version: version.versionNo })}</span>
            <span className="text-fg-muted">
              {t('version-saved', { when: shortInstantInZone(version.createdAt, locale, zone) })}
            </span>
            <span className="text-fg-muted">
              {version.approvedAt === null
                ? t('version-not-approved')
                : t('version-approved', {
                    when: shortInstantInZone(version.approvedAt, locale, zone),
                  })}
            </span>
          </li>
        ))}
      </ul>
    </EditorCard>
  );
}
