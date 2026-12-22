'use client';

import { Button, Menu, PAGE_ACTIONS_ID, useMediaQuery, DESKTOP_QUERY } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IMPORT_PAGE_PATH } from './import/import-model.ts';
import { useTreeExport } from './import/use-tree-export.ts';

/**
 * The buttons of the Categories title row: one "Import and export" menu (Export CSV, Export XLSX,
 * Import) for a holder of the import key, and Add category as the main button. Under 1024 px the
 * menu is the three-dot button. They are placed in the page header's slot, so title and buttons
 * share one row; where there is no header, they stand in a row of their own.
 */
export function TreeHeaderActions({
  canImport,
  canAdd,
  onAdd,
}: {
  readonly canImport: boolean;
  readonly canAdd: boolean;
  readonly onAdd: () => void;
}) {
  const t = useTranslations('categories');
  const te = useTranslations('categories.export');
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const { exporting, run } = useTreeExport(te('failed'));
  const [target, setTarget] = useState<HTMLElement | null | 'none'>(null);
  useLayoutEffect(() => {
    setTarget(document.getElementById(PAGE_ACTIONS_ID) ?? 'none');
  }, []);
  if (target === null || (!canImport && !canAdd)) return null;
  const busy = exporting !== null;
  const content = (
    <>
      {canImport ? (
        <Menu
          label={te('menu')}
          title={te('menu')}
          {...(desktop ? { text: te('menu') } : {})}
          items={[
            {
              id: 'csv',
              label: te('csv'),
              disabled: busy,
              onSelect: () => void run('csv'),
            },
            {
              id: 'xlsx',
              label: te('xlsx'),
              disabled: busy,
              onSelect: () => void run('xlsx'),
            },
            {
              id: 'import',
              label: te('import'),
              onSelect: () => window.location.assign(IMPORT_PAGE_PATH),
            },
          ]}
        />
      ) : null}
      {canAdd ? (
        <Button variant="primary" onClick={onAdd}>
          {t('add-category')}
        </Button>
      ) : null}
    </>
  );
  if (target === 'none') {
    return <div className="flex flex-wrap items-center justify-end gap-2">{content}</div>;
  }
  return createPortal(content, target);
}
