'use client';

import { ListColumnsPanel } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { cleanColumns, columnsOfScope, type OptionalColumn } from './shipments-columns.ts';
import type { Scope } from './shipments-types.ts';
import { useListWords } from './shipments-t.ts';

/** The column picker: Order and Stage are always shown, the rest can be hidden, shown and moved. */
export function ShipmentsColumnsPanel({
  scope = 'courier',
  columns,
  onSave,
  close,
}: {
  readonly scope?: Scope;
  readonly columns: readonly OptionalColumn[];
  readonly onSave: (columns: readonly OptionalColumn[]) => void;
  readonly close: () => void;
}) {
  const t = useListWords(scope);
  const ts = useTranslations('sales-lists.columns');
  const { optional, defaults } = columnsOfScope(scope);
  return (
    <ListColumnsPanel
      columns={columns}
      optional={optional}
      defaults={defaults}
      fixed={(['order', 'stage'] as const).map((id) => ({ id, label: t(`col.${id}`) }))}
      optionalLabel={(column) => t(`col.${column as OptionalColumn}`)}
      labels={{
        title: ts('title'),
        help: ts('help'),
        always: ts('always'),
        up: (column) => ts('up', { column }),
        down: (column) => ts('down', { column }),
        reset: ts('reset'),
        save: ts('save'),
      }}
      onSave={(next) => onSave(cleanColumns(next, scope))}
      close={close}
    />
  );
}
