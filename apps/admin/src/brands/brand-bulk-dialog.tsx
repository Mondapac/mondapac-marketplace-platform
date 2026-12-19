'use client';

import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { BulkDecideDialog } from '../shared/paged-list/bulk-decide-dialog.tsx';
import { COUNTRY_CODES } from './country-codes.ts';
import {
  API_BRANDS,
  API_BULK,
  SOURCE_PAGE_SIZE,
  type BrandListRow,
  type BrandPage,
} from './types.ts';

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
 * changed meanwhile and tells the counts. The same dialog serves a row's «Merge into…» (one row).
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
  const [reason, setReason] = useState('');
  const [targetId, setTargetId] = useState('');
  // '' is no choice yet; CLEAR is the explicit choice to remove the origin.
  const [country, setCountry] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly BrandListRow[]>([]);
  const names = useMemo(() => new Intl.DisplayNames(['en'], { type: 'region' }), []);
  const rowIds = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);

  // The live brands the ticked ones can fold into: found by name after a short pause.
  useEffect(() => {
    if (kind !== 'merge') return;
    let current = true;
    const timer = setTimeout(
      () => {
        const query = new URLSearchParams({ status: 'active', limit: String(SOURCE_PAGE_SIZE) });
        if (search.trim() !== '') query.set('search', search.trim());
        void callApi<BrandPage>('GET', `${API_BRANDS}?${query.toString()}`).then((result) => {
          if (current && result.ok) setFound(result.body.items as readonly BrandListRow[]);
        });
      },
      search === '' ? 0 : 300,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [kind, search]);

  const first = rows[0];
  const count = rows.length;
  const nameOf = first?.name ?? '';
  const options = found.filter((brand) => !rowIds.has(brand.id));
  // A target that the new search no longer lists is not kept: the button must not act on it unseen.
  const pickedTarget = options.some((brand) => brand.id === targetId) ? targetId : '';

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
      <>
        <TextField
          label={tb('merge.search')}
          value={search}
          autoComplete="off"
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          label={tb('merge.target')}
          placeholder={tb('merge.pick')}
          value={pickedTarget}
          options={options.map((brand) => ({ value: brand.id, label: brand.name }))}
          onChange={(event) => setTargetId(event.target.value)}
        />
      </>
    ) : kind === 'set-origin' ? (
      <Select
        label={tb('set-origin.country')}
        placeholder={tb('set-origin.pick')}
        value={country}
        options={[
          { value: CLEAR, label: tb('set-origin.none') },
          ...COUNTRY_CODES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort(
            (a, b) => a.label.localeCompare(b.label, 'en'),
          ),
        ]}
        onChange={(event) => setCountry(event.target.value)}
      />
    ) : undefined;

  const extraBody: Record<string, unknown> =
    kind === 'archive' || kind === 'turn-down'
      ? reason.trim() === ''
        ? {}
        : { reason: reason.trim() }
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
