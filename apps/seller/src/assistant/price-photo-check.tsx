'use client';

import { Banner, Button, Card, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { pageCount, pageOf, type PhotoTable } from './price-list-logic.ts';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';

// The table the model copied from a seller's picture or PDF (seller assistant phase 4), for the
// seller to check and correct before anything is matched. Every cell is a plain text field: the
// model's words are shown as text, never as markup (R9). "Match these rows" sends the checked table
// to the price list reader as pasted text, so the same limits, matching and suggestions apply.

export interface CheckedTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

const CELL =
  'w-full min-w-24 rounded border border-line bg-transparent px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-focus';

export function PricePhotoCheck({
  table,
  busy,
  onMatch,
  onCancel,
}: {
  readonly table: PhotoTable;
  readonly busy: boolean;
  readonly onMatch: (checked: CheckedTable) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('price-list');
  const removal = useConfirmRemove();
  const [header, setHeader] = useState<readonly string[]>(table.header);
  const [rows, setRows] = useState<readonly { line: number; cells: readonly string[] }[]>(
    table.rows,
  );
  const [page, setPage] = useState(1);
  const pages = pageCount(rows.length);
  const shown = pageOf(rows, page);

  const edit = (line: number, column: number, value: string) =>
    setRows((current) =>
      current.map((row) =>
        row.line === line
          ? { ...row, cells: row.cells.map((cell, index) => (index === column ? value : cell)) }
          : row,
      ),
    );

  return (
    <div className="flex flex-col gap-6">
      {removal.dialog}
      <PageHeader
        title={t('photo.check-title')}
        actions={
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {t('photo.start-again')}
          </Button>
        }
      />
      <Banner tone="attention" title={t('photo.read-by-ai-title')}>
        {t('photo.read-by-ai', { rows: rows.length })}
      </Banner>
      {table.hasHeader ? null : <Banner tone="info">{t('photo.no-header')}</Banner>}
      <Card>
        <div className="flex flex-col gap-4">
          <div className="md:overflow-x-auto">
            <table className="block w-full text-start text-sm md:table">
              <thead className="sr-only md:not-sr-only md:table-header-group">
                <tr className="border-b border-line text-start md:table-row">
                  <th scope="col" className="py-2 pe-3 text-start">
                    {t('column.line')}
                  </th>
                  {header.map((cell, column) => (
                    <th key={column} scope="col" className="py-2 pe-2 text-start">
                      <input
                        className={`${CELL} font-medium`}
                        value={cell}
                        aria-label={t('photo.header-cell', { column: column + 1 })}
                        onChange={(event) =>
                          setHeader((current) =>
                            current.map((value, index) =>
                              index === column ? event.target.value : value,
                            ),
                          )
                        }
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="block md:table-row-group">
                {shown.map((row) => (
                  <tr
                    key={row.line}
                    className="mb-3 block rounded border border-line p-3 align-top md:mb-0 md:table-row md:rounded-none md:border-0 md:border-b md:p-0"
                  >
                    <th
                      scope="row"
                      className="flex items-center justify-between gap-3 pb-2 text-start font-normal text-fg-muted md:table-cell md:py-2 md:pe-3"
                    >
                      <span className="block">{row.line}</span>
                      <button
                        type="button"
                        className="text-sm text-fg underline md:mt-1 md:block"
                        aria-label={t('photo.remove-row-line', { line: row.line })}
                        onClick={() =>
                          removal.ask({
                            what: { name: t('photo.row-name', { line: row.line }) },
                            effect: 'list',
                            onConfirm: () =>
                              setRows((current) =>
                                current.filter((item) => item.line !== row.line),
                              ),
                          })
                        }
                      >
                        {t('photo.remove-row')}
                      </button>
                    </th>
                    {row.cells.map((cell, column) => (
                      <td key={column} className="block py-1 md:table-cell md:pe-2">
                        <span className="block text-xs text-fg-muted md:hidden">
                          {header[column] || t('photo.cell-column', { column: column + 1 })}
                        </span>
                        <input
                          className={CELL}
                          value={cell}
                          aria-label={t('photo.cell', { line: row.line, column: column + 1 })}
                          onChange={(event) => edit(row.line, column, event.target.value)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <nav className="flex items-center gap-3" aria-label={t('result.pages')}>
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('result.previous')}
              </Button>
              <span className="text-sm">
                {t('result.page', { page: Math.min(page, pages), pages })}
              </span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t('result.next')}
              </Button>
            </nav>
          )}
          <div>
            <Button
              onClick={() => onMatch({ header, rows: rows.map((row) => row.cells) })}
              disabled={busy || rows.length === 0}
            >
              {busy ? t('reading') : t('photo.match')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
