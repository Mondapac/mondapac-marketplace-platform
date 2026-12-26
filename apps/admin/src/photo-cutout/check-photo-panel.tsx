'use client';

import { Banner, FileButton, SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  CHECK_PHOTO_ACCEPT,
  CHECK_PHOTO_MAX_BYTES,
  PHOTO_MARK_CHECK_PATH,
  base64Of,
  photoMarkCheckOf,
  type PhotoMarkCheck,
} from './check-photo.ts';

type Problem = 'too-large' | 'unsupported' | 'unreadable' | 'busy' | 'denied' | 'unknown';

const PROBLEM_OF: Readonly<Record<string, Problem>> = {
  'file.too-large': 'too-large',
  'file.unsupported-type': 'unsupported',
  'file.too-many-pixels': 'unreadable',
  'file.unreadable': 'unreadable',
  'access.unavailable': 'busy',
  'access.denied': 'denied',
};

/**
 * Settings › Catalogue › Photo studio › Check a photo (photo studio 3g): an admin picks a picture
 * found elsewhere (a copy of a product photo on another site); it is sent as it is, never shrunk,
 * and the answer says whether it carries the studio's invisible mark and, if so, which product,
 * seller and photo it belongs to, with links. Nothing is stored. A resized or cropped copy has no
 * readable mark: the answer says so, it does not say the picture is not ours.
 */
export function CheckPhotoPanel({
  csrfToken,
  zone,
}: {
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('photo-cutout.check');
  const format = usePanelFormat();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ name: string; check: PhotoMarkCheck } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function check(files: FileList | null) {
    const file = files?.[0];
    if (input.current !== null) input.current.value = '';
    if (file === undefined) return;
    setAnswer(null);
    setProblem(null);
    if (file.size > CHECK_PHOTO_MAX_BYTES) {
      setProblem('too-large');
      return;
    }
    setBusy(true);
    const data = await base64Of(file).catch(() => null);
    if (data === null) {
      setBusy(false);
      setProblem('unreadable');
      return;
    }
    const result = await callApi<unknown>('POST', PHOTO_MARK_CHECK_PATH, { data }, csrfToken);
    setBusy(false);
    if (result.ok) {
      const read = photoMarkCheckOf(result.body);
      if (read === null) setProblem('unknown');
      else setAnswer({ name: file.name, check: read });
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(PROBLEM_OF[result.failure.code] ?? 'unknown');
  }

  return (
    <SettingsSection title={t('section')} description={t('intro')}>
      <div className="flex flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <FileButton
            accept={CHECK_PHOTO_ACCEPT}
            inputRef={input}
            disabled={busy}
            aria-busy={busy}
            onFiles={(files) => void check(files)}
          >
            {busy ? t('checking') : t('choose')}
          </FileButton>
          <p className="m-0 text-sm text-fg-muted">{t('choose-help')}</p>
        </div>
        <div aria-live="polite" className="flex flex-col gap-3">
          {problem !== null ? (
            <Banner tone="critical">
              <p>{t(`problem.${problem}`)}</p>
            </Banner>
          ) : null}
          {answer !== null ? <CheckAnswer {...answer} zone={zone} format={format} /> : null}
        </div>
        <p className="m-0 text-sm text-fg-muted">{t('note')}</p>
      </div>
    </SettingsSection>
  );
}

function CheckAnswer({
  name,
  check,
  zone,
  format,
}: {
  readonly name: string;
  readonly check: PhotoMarkCheck;
  readonly zone: string;
  readonly format: ReturnType<typeof usePanelFormat>;
}) {
  const t = useTranslations('photo-cutout.check');
  if (check.result === 'none') {
    return (
      <Banner tone="info" title={t('none-title')}>
        <p>{t('none-body', { name })}</p>
      </Banner>
    );
  }
  if (check.result === 'unknown') {
    return (
      <Banner tone="attention" title={t('unknown-title')}>
        <p>{t('unknown-body', { name, mark: String(check.mark) })}</p>
      </Banner>
    );
  }
  const { owner } = check;
  const when = format.dateTime(new Date(owner.markedAt), { dateStyle: 'medium', timeZone: zone });
  return (
    <Banner tone="success" title={t('found-title')}>
      <p>{t('found-body', { name })}</p>
      <dl className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="font-medium">{t('product')}</dt>
        <dd className="m-0 break-words">
          {owner.productCode === null ? (
            t('product-gone')
          ) : (
            <a className="underline" href={`/catalog/products/${owner.productId}`}>
              <bdi>{owner.productCode}</bdi>
            </a>
          )}
        </dd>
        <dt className="font-medium">{t('seller')}</dt>
        <dd className="m-0 break-words">
          {owner.sellerId === null ? (
            t(owner.productScope === 'PLATFORM' ? 'seller-platform' : 'seller-unknown')
          ) : (
            <a className="underline" href={`/sellers/${owner.sellerId}`}>
              {t('seller-open')}
            </a>
          )}
        </dd>
        <dt className="font-medium">{t('photo')}</dt>
        <dd className="m-0">{t(`photo-state.${owner.photoState}`)}</dd>
        <dt className="font-medium">{t('marked')}</dt>
        <dd className="m-0">{when}</dd>
        <dt className="font-medium">{t('mark')}</dt>
        <dd className="m-0 tabular-nums">{String(check.mark)}</dd>
      </dl>
    </Banner>
  );
}
