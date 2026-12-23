'use client';

import { COUNTRY_OPTIONS, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ShowcaseBrandField as BrandPickerField } from '../content/showcases/showcase-brand-field.tsx';
import { BulkDecideDialog } from '../shared/paged-list/bulk-decide-dialog.tsx';
import { API_BULK, type BrandListRow } from './types.ts';

export type BulkKind = 'approve' | 'turn-down' | 'archive' | 'merge' | 'set-origin';

const CLEAR = '__clear';

/** The reason codes the bulk route gives for a row it left alone, and the message of each. */
const REASONS: Readonly<Record<string, string>> = {
  'brand.not-draft': 'not-draft',
  'brand.already-archived': 'archived',
  'brand.archived': 'archived',
  'brand.merge-into-itself': 'itself',
  'brand.merge-source-archived': 'archived',
  'brand.alias-taken': 'alias-taken',
};

/**
 * One bulk decision on the ticked brands of the list (at most 50): Approve, Turn down, Archive,
 * Merge into one live brand, or Set origin country. It is a level 2 dialog of the shared bulk
 * kit: the server runs each row through the single use case as the caller, skips a row that
 * changed meanwhile and tells the counts. The same dialog serves a row's «Merge into…» (one row)
 * and the brand page's (`fromPage`: no line about ticked rows). Merge picks the brand to keep with
 * the panel's shared brand picker (live brands, found by name or another spelling).
 */
export function BrandBulkDialog({
  kind,
  rows,
  fromPage = false,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly kind: BulkKind;
  readonly rows: readonly BrandListRow[];
  /** Opened from the brand's own page, not from ticked rows of the list. */
  readonly fromPage?: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations(`brands.bulk.${kind}`);
  const tb = useTranslations('brands.bulk');
  const [reason, setReason] = useState('');
  const [targetId, setTargetId] = useState('');
  // '' is no choice yet; CLEAR is the explicit choice to remove the origin.
  const [country, setCountry] = useState('');

  const first = rows[0];
  const count = rows.length;
  const nameOf = first?.name ?? '';
  const pickedTarget = targetId;

  const fields =
    kind === 'archive' || kind === 'turn-down' ? (
      <TextField
        label={tb('reason.label')}
        optionalLabel={tb('reason.optional')}
        help={tb('reason.help')}
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value.replace(/[\r\n]+/g, ' '))}
      />
    ) : kind === 'merge' ? (
      <BrandPickerField
        label={tb('merge.target')}
        help={tb('merge.help')}
        ids={pickedTarget === '' ? [] : [pickedTarget]}
        max={1}
        ordered={false}
        disabled={false}
        excludeIds={rows.map((row) => row.id)}
        onChange={(ids) => setTargetId(ids[0] ?? '')}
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
    kind === 'archive' || kind === 'turn-down'
      ? // Until the question about the products comes (brands upgrade 2.5), as the text says.
        { products: 'unlink', ...(reason.trim() === '' ? {} : { reason: reason.trim() }) }
      : kind === 'merge'
        ? { targetBrandId: pickedTarget }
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
      confirmVariant={kind === 'approve' || kind === 'set-origin' ? 'primary' : 'destructive-solid'}
      showNote={!fromPage}
      ready={kind === 'merge' ? pickedTarget !== '' : kind === 'set-origin' ? country !== '' : true}
      {...(fields === undefined ? {} : { fields })}
      extraBody={extraBody}
      reasonText={(code, n) => {
        const key = REASONS[code];
        return key === undefined ? null : tb(`reason-text.${key}`, { count: n });
      }}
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
