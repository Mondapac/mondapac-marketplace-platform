'use client';

import {
  Banner,
  Button,
  Card,
  ConfirmAction,
  DataList,
  EmptyState,
  LoadError,
  Spinner,
  TextField,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { InviteQr, downloadQrPng } from '../customers/invite-qr.tsx';
import { BroughtShops } from './brought-shops.tsx';
import { OwnReferralCard } from './own-referral-card.tsx';
import { useTermsRows } from './referral-words.tsx';
import {
  REFERRALS_PATH,
  REFERRAL_LINK_PATH,
  referralUrl,
  spacedCode,
  type OwnReferrals,
  type ReferralTerms,
} from './types.ts';

function Terms({ terms }: { readonly terms: ReferralTerms }) {
  const t = useTranslations('referrals.terms');
  return (
    <Card title={t('title')}>
      <DataList missing="" rows={useTermsRows(terms)} />
      <p className="text-sm text-fg-muted">{t('from-now')}</p>
      <p className="text-sm text-fg-muted">{t('new-only')}</p>
      <p className="text-sm text-fg-muted">{t('before-rewards')}</p>
    </Card>
  );
}

/**
 * Marketing, Refer a seller: the shop's code, link and QR for a new shop, the terms an admin
 * published, the shops it brought and, when it was brought itself, its own way to the goal. A new
 * code ends the old one; the shops that joined stay.
 */
export function ReferSeller({
  timeZone,
  csrfToken,
}: {
  readonly timeZone: string | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations('referrals');
  const tl = useTranslations('load');
  const [own, setOwn] = useState<OwnReferrals | null>(null);
  const [state, setState] = useState<'ready' | 'failed' | 'off' | 'denied'>('ready');
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [drawProblem, setDrawProblem] = useState<string | null>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  /** The states that replace the page; true when the failure was one of them. */
  const leaves = useCallback((failure: ApiFailure): boolean => {
    if (failure.status === 401) window.location.assign('/session-ended');
    else if (failure.status === 403) setState('denied');
    else if (failure.code === 'marketing.unavailable') setState('off');
    else return false;
    return true;
  }, []);

  const load = useCallback(async () => {
    setState('ready');
    const result = await callApi<OwnReferrals>('GET', REFERRALS_PATH);
    if (result.ok) setOwn(result.body);
    else if (!leaves(result.failure)) setState('failed');
  }, [leaves]);
  useEffect(() => {
    void load();
  }, [load]);

  async function draw() {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setDrawProblem(null);
    const result = await callApi<OwnReferrals>('POST', REFERRAL_LINK_PATH, undefined, csrfToken);
    busy.current = false;
    setWorking(false);
    if (result.ok) {
      setOwn(result.body);
      setConfirming(false);
      toast.success(t('invite.drawn'));
      // Focus moves to the new code, so a keyboard user lands on what changed.
      setTimeout(() => fieldRef.current?.querySelector('input')?.focus(), 0);
      return;
    }
    if (leaves(result.failure)) return;
    const { code } = result.failure;
    // Closed or drawn elsewhere meanwhile: the page shows what holds now.
    if (code === 'marketing.referrals-closed' || code === 'marketing.changed') {
      setConfirming(false);
      toast.error(t(code === 'marketing.changed' ? 'invite.changed' : 'invite.closed-now'));
      void load();
      return;
    }
    setDrawProblem(t('invite.draw-failed'));
  }

  if (state === 'denied' || state === 'off') {
    return (
      <EmptyState size="page" icon="lock" title={t('no-access.title')} body={t('no-access.body')} />
    );
  }
  if (state === 'failed') {
    return (
      <LoadError
        className="w-full"
        message={t('failed')}
        retryLabel={tl('retry')}
        onRetry={() => void load()}
      />
    );
  }
  if (own === null) {
    return (
      <div className="flex items-center gap-2 text-fg-muted" role="status">
        <Spinner />
        {t('loading')}
      </div>
    );
  }

  const { terms, code } = own;
  const url = code === null ? null : referralUrl(window.location.origin, code);

  async function copyLink(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('invite.copied'));
    } catch {
      toast.error(t('invite.copy-failed'));
    }
  }
  async function saveQr(text: string) {
    if (!(await downloadQrPng(text, 'refer-a-seller-qr.png'))) toast.error(t('invite.qr-failed'));
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-fg-muted">{t(terms === null ? 'intro-closed' : 'intro')}</p>
      {terms === null ? (
        <Banner tone="info">{t('invite.closed')}</Banner>
      ) : (
        <>
          <Card title={t('invite.title')}>
            {code === null || url === null ? (
              <>
                <EmptyState
                  size="compact"
                  icon="link"
                  title={t('invite.none.title')}
                  body={t('invite.none.body')}
                  action={
                    <Button disabled={working} onClick={() => void draw()}>
                      {working ? <Spinner /> : null}
                      {t('invite.none.create')}
                    </Button>
                  }
                />
                {drawProblem === null ? null : <Banner tone="critical">{drawProblem}</Banner>}
              </>
            ) : (
              <>
                <div ref={fieldRef} className="flex flex-col gap-3">
                  <div className="sm:max-w-xs">
                    <TextField
                      label={t('invite.code')}
                      value={spacedCode(code)}
                      readOnly
                      dir="ltr"
                    />
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1">
                      <TextField label={t('invite.link')} value={url} readOnly dir="ltr" />
                    </div>
                    <Button
                      variant="secondary"
                      className="max-sm:w-full"
                      onClick={() => void copyLink(url)}
                    >
                      {t('invite.copy')}
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col items-center gap-3 sm:items-start">
                  <InviteQr text={url} label={t('invite.qr-alt')} />
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => void saveQr(url)}>
                      {t('invite.qr-download')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setDrawProblem(null);
                        setConfirming(true);
                      }}
                    >
                      {t('invite.redraw')}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </Card>
          <Terms terms={terms} />
        </>
      )}
      <OwnReferralCard timeZone={timeZone} />
      <BroughtShops own={own} timeZone={timeZone} />
      <ConfirmAction
        open={confirming}
        level={2}
        title={t('confirm.title')}
        body={t('confirm.body')}
        rowName=""
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        pending={working}
        error={drawProblem}
        onConfirm={() => void draw()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
