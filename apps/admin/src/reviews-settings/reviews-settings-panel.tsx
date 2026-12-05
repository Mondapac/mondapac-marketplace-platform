'use client';

import {
  Banner,
  Button,
  DataList,
  Dialog,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
} from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { REVIEWS_SETTINGS_PATH, reviewsSettingsOf, type ReviewsSettings } from './types.ts';

type Problem = 'denied' | 'unknown';

/**
 * Settings › Catalogue › Buyer reviews (reviews v2, phase 0): the Market's buyer reviews switch and
 * the review rules of the Market config, read-only. Switching needs the protected key and a fresh
 * two-step code; both directions ask first, because turning on shows reviews to every buyer and
 * turning off hides them all (nothing is deleted). A holder of the view key alone sees the state
 * only. The answer drives the screen, nothing is optimistic.
 */
export function ReviewsSettingsPanel({
  initial,
  canManage,
  csrfToken,
  zone,
}: {
  readonly initial: ReviewsSettings;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('reviews-settings');
  const tSettings = useTranslations('settings');
  const format = useFormatter();
  const guarded = useGuardedCall();
  const [settings, setSettings] = useState(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const on = settings.status === 'active';

  const when =
    settings.updatedAt === null
      ? null
      : format.dateTime(new Date(settings.updatedAt), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: zone,
        });

  async function reload() {
    const fresh = await callApi<unknown>('GET', REVIEWS_SETTINGS_PATH);
    const parsed = fresh.ok ? reviewsSettingsOf(fresh.body) : null;
    if (parsed !== null) setSettings(parsed);
  }

  async function toggle() {
    // The confirm closes first, so the code dialog never opens on top of it.
    setConfirming(false);
    setBusy(true);
    setProblem(null);
    const answer = await guarded<unknown>(
      'PUT',
      REVIEWS_SETTINGS_PATH,
      { status: on ? 'off' : 'active' },
      csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      const parsed = reviewsSettingsOf(answer.body);
      if (parsed !== null) setSettings(parsed);
      else await reload();
      return;
    }
    // A cancelled code leaves the screen as it was, with no message.
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    await reload();
    setProblem(answer.failure.code === 'access.denied' ? 'denied' : 'unknown');
  }

  const rules = settings.rules;
  const days = (n: number) => t('rules.days', { n });
  const chars = (n: number) => t('rules.characters', { n });
  const perDay = (n: number) => t('rules.per-day', { n });

  return (
    <SettingsPage
      title={t('title')}
      banner={
        canManage ? null : (
          <SettingsViewOnlyBanner title={tSettings('view-only.title')}>
            {tSettings('view-only.body')}
          </SettingsViewOnlyBanner>
        )
      }
    >
      <SettingsSection title={t('switch.section')} description={t('switch.intro')}>
        <div className="flex flex-col gap-4 px-5 py-4">
          <Banner
            tone={on ? 'success' : 'info'}
            title={on ? t('switch.state-on') : t('switch.state-off')}
          >
            <p>{on ? t('switch.on-body') : t('switch.off-body')}</p>
            {when !== null ? <p className="mt-1">{t('switch.last-at', { when })}</p> : null}
          </Banner>
          {rules === null ? (
            <Banner tone="attention" title={t('rules.missing-title')}>
              <p>{t('rules.missing-body')}</p>
            </Banner>
          ) : null}
          {problem !== null ? (
            <Banner tone="critical">
              <p>{t(`problem.${problem}`)}</p>
            </Banner>
          ) : null}
          {canManage ? (
            <div>
              <Button
                variant={on ? 'secondary' : 'primary'}
                className="w-full sm:w-auto"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                {on ? t('switch.turn-off') : t('switch.turn-on')}
              </Button>
            </div>
          ) : null}
        </div>
      </SettingsSection>
      {rules !== null ? (
        <SettingsSection title={t('rules.section')} description={t('rules.intro')}>
          <div className="px-5 py-4">
            <DataList
              missing={t('rules.none')}
              rows={[
                { label: t('rules.review-window'), value: days(rules.reviewWindowDays) },
                { label: t('rules.edit-window'), value: days(rules.editWindowDays) },
                {
                  label: t('rules.daily-cap'),
                  value: perDay(rules.maxSubmissionsPerAccountPerDay),
                },
                {
                  label: t('rules.helpful-cap'),
                  value: perDay(rules.maxHelpfulVotesPerAccountPerDay),
                },
                { label: t('rules.title-length'), value: chars(rules.titleMaxLength) },
                { label: t('rules.body-length'), value: chars(rules.bodyMaxLength) },
                { label: t('rules.reply-length'), value: chars(rules.replyMaxLength) },
                { label: t('rules.reply-edit-window'), value: days(rules.replyEditWindowDays) },
                {
                  label: t('rules.seller-rating-min'),
                  value: t('rules.orders', { n: rules.sellerRatingMinCount }),
                },
                {
                  label: t('rules.blocked-words'),
                  value: rules.blockedTerms.length === 0 ? null : rules.blockedTerms.join(', '),
                },
              ]}
            />
          </div>
        </SettingsSection>
      ) : null}
      <Dialog
        open={confirming}
        title={on ? t('confirm.off-title') : t('confirm.on-title')}
        onClose={() => setConfirming(false)}
        initialFocus={cancel}
        actions={
          <>
            <Button ref={cancel} variant="secondary" onClick={() => setConfirming(false)}>
              {t('confirm.cancel')}
            </Button>
            <Button variant={on ? 'destructive-solid' : 'primary'} onClick={() => void toggle()}>
              {on ? t('confirm.turn-off') : t('confirm.turn-on')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{on ? t('confirm.off-body') : t('confirm.on-body')}</p>
      </Dialog>
    </SettingsPage>
  );
}
