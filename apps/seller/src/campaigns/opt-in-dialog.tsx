'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useCampaignWords } from './campaign-terms.tsx';
import { optInPath, type SellerCampaign } from './types.ts';

type Problem = 'network' | 'denied' | 'disabled' | 'changed' | 'generic';

const BY_CODE: Readonly<Record<string, Problem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
};
const problemOf = (failure: ApiFailure): Problem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');

/**
 * Join or leave, after saying what it means: who pays, for how long, and that a running campaign
 * cannot be left. A join names the version of the terms on the page, so terms an admin changed
 * meanwhile are read again first.
 */
export function OptInDialog({
  campaign,
  timeZone,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly campaign: SellerCampaign;
  readonly timeZone: string | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns.dialog');
  const words = useCampaignWords(campaign, timeZone);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const joining = !campaign.optedIn;
  const kind = joining ? 'join' : 'leave';
  const stale = problem === 'changed';

  const close = () => {
    if (pending) return;
    onClose();
    if (stale) onStale();
  };
  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const answer = await callApi(
      'PUT',
      optInPath(campaign.id),
      joining ? { optIn: true, expectedUpdatedAt: campaign.updatedAt } : { optIn: false },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (answer.ok) {
      onDone();
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(answer.failure));
  }

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t(`${kind}.title`, { name: campaign.name })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              variant={joining ? 'primary' : 'destructive-solid'}
              loading={pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {joining ? (
          <ul className="list-disc space-y-2 ps-5">
            <li>{t('join.pays', { amount: words.youPay })}</li>
            <li>
              {campaign.started
                ? t('join.started')
                : t('join.not-started', { start: words.starts })}
            </li>
            <li>
              {campaign.endsAt === null ? t('join.no-end') : t('join.ends', { end: words.ends })}
            </li>
            {words.hours === null ? null : <li>{t('join.hours', { hours: words.hours })}</li>}
            <li>{t('join.terms-change')}</li>
          </ul>
        ) : (
          <p>{t('leave.body', { start: words.starts })}</p>
        )}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}
