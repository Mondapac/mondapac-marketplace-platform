'use client';

import {
  Banner,
  Button,
  Dialog,
  SearchSelect,
  SwitchRow,
  TextAreaField,
  TextField,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { COUNTRY_CODES } from './country-codes.ts';

/** One brand the seller proposed (`GET catalog/seller/brands`, brands v2 phase 4). */
export interface OwnProposal {
  readonly id: string;
  readonly name: string;
  readonly status: 'waiting' | 'approved' | 'turned-down' | 'merged' | 'archived';
  readonly reason: string | null;
  readonly proposedAt: string;
  readonly updatedAt: string;
}

export interface OwnProposals {
  readonly items: readonly OwnProposal[];
  readonly openCount: number;
  readonly maxOpen: number;
  readonly hasOwnBrandProduct: boolean;
}

const NAME_MAX = 120;
const SUMMARY_MAX = 1000;

/** A message key under `catalog.edit.own-brand.error` for a refused proposal or toggle. */
const ERRORS: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'brand.slug-invalid': 'invalid',
  'brand.near-duplicate': 'near-duplicate',
  'brand.slug-taken': 'near-duplicate',
  'brand.proposal-limit': 'limit',
  'brand.own-brand-required': 'own-brand-required',
  'seller.not-eligible': 'not-eligible',
  'access.seller-not-approved': 'not-eligible',
  'product.not-editable': 'not-editable',
  'conflict.stale': 'stale',
};
const errorKey = (code: string): string => ERRORS[code] ?? 'other';

const tidy = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const sameName = (a: string, b: string): boolean => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/**
 * Under the seller's Brand field (brands v2 phase 4): the "This is my own brand" switch (a product
 * setting that saves at once, outside the draft and review) and, while it is on, "Propose this
 * brand…" with where the seller's proposals stand. A proposal is a draft brand an admin approves
 * or turns down; until then the product's text stays as typed.
 */
export function OwnBrandProposal({
  productId,
  csrfToken,
  ownBrand: savedOwnBrand,
  brandText,
}: {
  readonly productId: string;
  readonly csrfToken: string;
  /** The product's saved flag; null when the read did not carry it (no switch then). */
  readonly ownBrand: boolean | null;
  /** The Brand field's text now, offered as the proposed name. */
  readonly brandText: string;
}) {
  const t = useTranslations('catalog.edit.own-brand');
  const locale = useLocale();
  const [ownBrand, setOwnBrand] = useState(savedOwnBrand ?? false);
  const [saving, setSaving] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<OwnProposals | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [country, setCountry] = useState<SearchSelectOption | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<{ key: string; brands: string[] } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sent, setSent] = useState(false);
  const busy = useRef(false);

  const countries = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      names = null;
    }
    return COUNTRY_CODES.map((code) => ({ value: code, label: names?.of(code) ?? code })).sort(
      (a, b) => a.label.localeCompare(b.label, locale),
    );
  }, [locale]);

  const load = useCallback(async () => {
    const result = await callApi<OwnProposals>('GET', 'catalog/seller/brands');
    setLoadFailed(!result.ok);
    if (result.ok) setProposals(result.body);
  }, []);

  useEffect(() => {
    if (ownBrand) void load();
  }, [ownBrand, load]);

  async function toggle(next: boolean) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setSwitchError(null);
    const result = await callApi<{ ownBrand: boolean }>(
      'PUT',
      `catalog/seller/products/${productId}/own-brand`,
      { ownBrand: next },
      csrfToken,
    );
    busy.current = false;
    setSaving(false);
    if (result.ok) setOwnBrand(result.body.ownBrand);
    else setSwitchError(t(`error.${errorKey(result.failure.code)}`));
  }

  function openDialog() {
    setName(tidy(brandText).slice(0, NAME_MAX));
    setSummary('');
    setCountry(null);
    setSendError(null);
    setSent(false);
    setOpen(true);
  }

  async function send() {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setSendError(null);
    const result = await callApi<{ brandId: string }>(
      'POST',
      'catalog/seller/brands',
      {
        name: tidy(name),
        ...(summary.trim() === '' ? {} : { summary: summary.trim() }),
        ...(country === null ? {} : { originCountry: country.value }),
      },
      csrfToken,
    );
    busy.current = false;
    setSending(false);
    if (result.ok) {
      setOpen(false);
      setSent(true);
      await load();
      return;
    }
    const details = result.failure.details as
      { readonly brands?: readonly { readonly name: string }[] } | undefined;
    setSendError({
      key: errorKey(result.failure.code),
      brands: (details?.brands ?? []).map((brand) => brand.name),
    });
  }

  if (savedOwnBrand === null) return null;
  const typed = tidy(brandText);
  const forThisName =
    typed === '' ? undefined : proposals?.items.find((item) => sameName(item.name, typed));
  const others = (proposals?.items ?? []).filter((item) => item !== forThisName).slice(0, 4);
  const atLimit = proposals !== null && proposals.openCount >= proposals.maxOpen;

  const line = (item: OwnProposal) =>
    item.status === 'turned-down' && item.reason !== null
      ? t('status.turned-down-reason', { name: item.name, reason: item.reason })
      : t(`status.${item.status}`, { name: item.name });

  return (
    <div className="flex flex-col gap-3">
      <SwitchRow
        label={t('switch')}
        help={t('switch-help')}
        caption={t('saves-at-once')}
        checked={ownBrand}
        disabled={saving}
        onText={t('yes')}
        offText={t('no')}
        onCheckedChange={(next) => void toggle(next)}
      />
      {switchError === null ? null : <Banner tone="critical">{switchError}</Banner>}
      {ownBrand ? (
        <div className="flex flex-col gap-2">
          {forThisName === undefined ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                disabled={typed === '' || atLimit}
                onClick={openDialog}
              >
                {t('propose')}
              </Button>
              <span className="text-sm text-fg-muted">
                {typed === ''
                  ? t('propose-needs-name')
                  : atLimit
                    ? t('limit', { max: proposals?.maxOpen ?? 5 })
                    : t('propose-help')}
              </span>
            </div>
          ) : (
            <p role="status" className="text-sm text-fg">
              {sent && forThisName.status === 'waiting' ? `${t('sent')} ` : ''}
              {line(forThisName)}
            </p>
          )}
          {loadFailed ? <p className="text-sm text-fg-muted">{t('load-failed')}</p> : null}
          {others.length === 0 ? null : (
            <div className="text-sm text-fg-muted">
              <p>{t('others')}</p>
              <ul className="list-disc ps-5">
                {others.map((item) => (
                  <li key={item.id}>{line(item)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}
      <Dialog
        open={open}
        title={t('dialog.title')}
        size="form"
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('dialog.cancel')}
            </Button>
            <Button
              type="button"
              loading={sending}
              loadingLabel={t('dialog.sending')}
              disabled={tidy(name) === ''}
              onClick={() => void send()}
            >
              {t('dialog.send')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('dialog.intro')}</p>
          {sendError === null ? null : (
            <Banner tone="critical">
              {t(`error.${sendError.key}`, { names: sendError.brands.join(', ') })}
            </Banner>
          )}
          <TextField
            name="brand-name"
            label={t('dialog.name')}
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
          <SearchSelect
            name="brand-origin"
            label={`${t('dialog.origin')} (${t('dialog.optional')})`}
            options={countries}
            value={country}
            clearLabel={t('dialog.origin-none')}
            placeholder={t('dialog.origin-none')}
            onChange={setCountry}
          />
          <TextAreaField
            name="brand-summary"
            label={t('dialog.summary')}
            optionalLabel={t('dialog.optional')}
            rows={3}
            maxLength={SUMMARY_MAX}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </div>
      </Dialog>
    </div>
  );
}
