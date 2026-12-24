'use client';

import { COUNTRY_OPTIONS, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { BulkDecideDialog } from '../shared/paged-list/bulk-decide-dialog.tsx';
import { useBulkReason } from './brand-bulk-reasons.ts';
import { API_BULK, type BrandListRow } from './types.ts';

export type BulkKind = 'approve' | 'turn-down' | 'set-origin';

const CLEAR = '__clear';

/**
 * One bulk decision on the ticked brands of the list (at most 50): Approve, Turn down or Set origin
 * country. It is a level 2 dialog of the shared bulk kit: the server runs each row through the
 * single use case as the caller, skips a row that changed meanwhile and tells the counts. Archive
 * and Merge into… have dialogs of their own (`BrandArchiveDialog`, `BrandMergeDialog`).
 */
export function BrandBulkDialog({
  kind,
  rows,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly kind: BulkKind;
  readonly rows: readonly BrandListRow[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations(`brands.bulk.${kind}`);
  const tb = useTranslations('brands.bulk');
  const reasonText = useBulkReason();
  const [reason, setReason] = useState('');
  // '' is no choice yet; CLEAR is the explicit choice to remove the origin.
  const [country, setCountry] = useState('');

  const first = rows[0];
  const count = rows.length;
  const nameOf = first?.name ?? '';

  const fields =
    kind === 'turn-down' ? (
      <TextField
        label={tb('reason.label')}
        optionalLabel={tb('reason.optional')}
        help={tb('reason.help')}
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value.replace(/[\r\n]+/g, ' '))}
      />
    ) : kind === 'set-origin' ? (
      <Select
        label={tb('set-origin.country')}
        placeholder={tb('set-origin.pick')}
        value={country}
        options={[{ value: CLEAR, label: tb('set-origin.none') }, ...COUNTRY_OPTIONS]}
        onChange={(event) => setCountry(event.target.value)}
      />
    ) : undefined;

  const extraBody: Record<string, unknown> =
    kind === 'turn-down'
      ? // A turned-down proposal leaves its products without a brand, as the text says.
        { products: 'unlink', ...(reason.trim() === '' ? {} : { reason: reason.trim() }) }
      : kind === 'set-origin'
        ? { originCountry: country === CLEAR ? null : country }
        : {};

  return (
    <BulkDecideDialog
      endpoint={API_BULK}
      action={kind}
      rows={rows}
      title={t('title', { count, name: nameOf })}
      body={t('body', { count, name: nameOf })}
      confirm={t('confirm', { count })}
      confirmVariant={kind === 'turn-down' ? 'destructive-solid' : 'primary'}
      ready={kind === 'set-origin' ? country !== '' : true}
      {...(fields === undefined ? {} : { fields })}
      extraBody={extraBody}
      reasonText={reasonText}
      describeSkipped={(entry) => {
        const row = rows.find((each) => each.id === entry.id);
        return row === undefined ? null : row.name;
      }}
      csrfToken={csrfToken}
      onClose={onClose}
      onFinished={onFinished}
    />
  );
}
