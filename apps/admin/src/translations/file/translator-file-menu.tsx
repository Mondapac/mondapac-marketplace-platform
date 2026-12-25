'use client';

import { DESKTOP_QUERY, Menu, PAGE_ACTIONS_ID, useMediaQuery } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TranslationLanguage } from '../types.ts';
import { DownloadFileDialog } from './download-file-dialog.tsx';
import { FILE_UPLOAD_HREF } from './file-model.ts';

/**
 * The "Translator file" menu of the Translations title row: download a file for the translator and
 * upload the one that comes back. It sits in the page header's slot; under 1024 px it is the
 * three-dot button. Where there is no header it stands in a row of its own.
 */
export function TranslatorFileMenu({ language }: { readonly language: TranslationLanguage }) {
  const t = useTranslations('translations.file');
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<HTMLElement | null | 'none'>(null);
  useLayoutEffect(() => {
    setTarget(document.getElementById(PAGE_ACTIONS_ID) ?? 'none');
  }, []);
  if (target === null) return null;
  const menu = (
    <Menu
      label={t('menu')}
      title={t('menu')}
      {...(desktop ? { text: t('menu') } : {})}
      items={[
        { id: 'download', label: t('download'), onSelect: () => setOpen(true) },
        {
          id: 'upload',
          label: t('upload'),
          onSelect: () => window.location.assign(`${FILE_UPLOAD_HREF}?language=${language.code}`),
        },
      ]}
    />
  );
  return (
    <>
      {target === 'none' ? (
        <div className="flex items-center justify-end">{menu}</div>
      ) : (
        createPortal(menu, target)
      )}
      {open ? <DownloadFileDialog language={language} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
