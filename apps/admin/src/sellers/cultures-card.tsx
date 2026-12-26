'use client';

import { ActionRow, Badge, Banner, Button, Card, TextField, toast } from '@mondapac/ui';
import { localizedEntry } from '../shared/localized.ts';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { cultureDecisionPath, type SellerCulture } from './cultures-types.ts';

const REASON_MAX = 300;
const STATUSES = ['requested', 'approved', 'rejected'] as const;
const TONE = { requested: 'attention', approved: 'success', rejected: 'critical' } as const;
const ERRORS: Readonly<Record<string, string>> = {
  'access.denied': 'denied',
  'request.csrf': 'csrf',
  'validation.failed': 'invalid',
  'file.not-found': 'not-found',
  'culture.membership-not-found': 'membership-not-found',
  'culture.not-requested': 'not-requested',
  'culture.changed': 'changed',
  'culture.certificate-required': 'certificate-required',
  'culture.certificate-unavailable': 'certificate-unavailable',
};

function nameOf(culture: SellerCulture, locale: string): string {
  return localizedEntry(culture.names, locale)?.text ?? culture.cultureCode;
}

/**
 * The cultures a seller asked to sell under (seller page v2, phase 8), in Business details. A
 * reviewer approves or rejects a waiting request; rejecting needs a reason. Approving a culture
 * that needs a certificate is refused by the API while the seller holds none, and the card says so
 * beforehand. Every answer re-reads the page.
 */
export function CulturesCard({
  sellerId,
  cultures,
  canDecide,
  csrfToken,
}: {
  readonly sellerId: string;
  /** Null when the list could not be read. */
  readonly cultures: readonly SellerCulture[] | null;
  readonly canDecide: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.cultures');
  const locale = useLocale();
  const instant = useInstant();
  const router = useRouter();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<{ readonly id: string; readonly key: string } | null>(null);
  const busy = useRef(false);

  async function decide(culture: SellerCulture, decision: 'approve' | 'reject') {
    if (busy.current) return;
    busy.current = true;
    setRunning(`${decision}:${culture.cultureId}`);
    setError(null);
    const result = await callApi<unknown>(
      'POST',
      cultureDecisionPath(sellerId, culture.cultureId),
      decision === 'reject' ? { decision, reason: reason.trim() } : { decision },
      csrfToken,
    );
    busy.current = false;
    setRunning(null);
    if (result.ok) {
      toast.success(t(decision === 'approve' ? 'approved' : 'rejected'));
      setRejecting(null);
      setReason('');
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const code = result.failure.code;
    setError({
      id: culture.cultureId,
      key:
        ERRORS[code] ??
        (result.failure.status === 503 || result.failure.status === 0 ? 'unavailable' : 'unknown'),
    });
    if (code === 'culture.changed' || code === 'culture.not-requested') router.refresh();
  }

  if (cultures === null) {
    return (
      <Card title={t('title')}>
        <Banner tone="attention">{t('unreadable')}</Banner>
      </Card>
    );
  }
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-fg-muted">{t('help')}</p>
        {cultures.length === 0 ? (
          <p className="text-fg-muted">{t('none')}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line-row p-0">
            {cultures.map((culture) => {
              const status = (STATUSES as readonly string[]).includes(culture.status)
                ? (culture.status as (typeof STATUSES)[number])
                : 'requested';
              const missing =
                culture.certificate === 'missing' || culture.cultureStatus !== 'active';
              const waiting = status === 'requested';
              return (
                <li key={culture.cultureId} className="flex flex-col gap-2 py-3 first:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      <bdi>{nameOf(culture, locale)}</bdi>
                    </span>
                    <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>
                    {culture.cultureStatus !== 'active' ? (
                      <Badge tone="neutral">{t('culture-not-active')}</Badge>
                    ) : null}
                  </div>
                  <p className="m-0 text-sm text-fg-muted">
                    {t('requested-at', { when: instant(culture.requestedAt) })}
                    {culture.decidedAt === null
                      ? ''
                      : ` · ${t('decided-at', { when: instant(culture.decidedAt) })}`}
                  </p>
                  {culture.requiredCertificationType === null ? null : (
                    <p className="m-0 text-sm">
                      {t(`certificate.${culture.certificate ?? 'unavailable'}`, {
                        type: culture.requiredCertificationType,
                      })}
                    </p>
                  )}
                  {culture.reason === null ? null : (
                    <p className="m-0 text-sm text-fg-muted">
                      {t('reason', { reason: culture.reason })}
                    </p>
                  )}
                  {error?.id === culture.cultureId ? (
                    <div role="alert">
                      <Banner tone="critical">{t(`error.${error.key}`)}</Banner>
                    </div>
                  ) : null}
                  {canDecide && waiting ? (
                    rejecting === culture.cultureId ? (
                      <form
                        className="flex max-w-(--mp-size-form-max) flex-col gap-3"
                        noValidate
                        onSubmit={(event: FormEvent) => {
                          event.preventDefault();
                          void decide(culture, 'reject');
                        }}
                      >
                        <TextField
                          name="reason"
                          autoFocus
                          label={t('reason-label')}
                          help={t('reason-help')}
                          value={reason}
                          maxLength={REASON_MAX}
                          onChange={(event) => setReason(event.target.value)}
                        />
                        <ActionRow>
                          <Button
                            type="submit"
                            variant="destructive"
                            loading={running === `reject:${culture.cultureId}`}
                            disabled={running !== null || reason.trim() === ''}
                          >
                            {t('reject-yes')}
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={running !== null}
                            onClick={() => setRejecting(null)}
                          >
                            {t('cancel')}
                          </Button>
                        </ActionRow>
                      </form>
                    ) : (
                      <ActionRow>
                        <Button
                          loading={running === `approve:${culture.cultureId}`}
                          disabled={running !== null || missing}
                          onClick={() => void decide(culture, 'approve')}
                        >
                          {t('approve')}
                        </Button>
                        <Button
                          variant="destructive"
                          disabled={running !== null}
                          onClick={() => {
                            setError(null);
                            setReason('');
                            setRejecting(culture.cultureId);
                          }}
                        >
                          {t('reject')}
                        </Button>
                      </ActionRow>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
