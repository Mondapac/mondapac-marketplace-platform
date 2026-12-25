'use client';

import { Badge, Banner, Button, Card, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { certificateRequirementsPath } from '../certificates/types.ts';
import { badgeErrorOf, type BadgeChoice, type BadgeToEarn } from './offer-badges-logic.ts';
import type { OfferTag } from './types.ts';

type Notice = 'added' | 'held' | 'removed' | 'sold-without';

/**
 * The certificate badges of one offer (the Halal badge and its kin): the ones it carries and their
 * state, and one button per certificate the seller holds that the offer does not carry yet. The
 * API decides every add (certification's check); a refusal is shown in words. A live offer's new
 * badge may wait for our check (`held`), which the card says.
 */
export function OfferBadges({
  offerId,
  csrfToken,
  tags,
  choices,
  toEarn = [],
  names,
  unavailable = false,
  waitingTypes = null,
  canEdit,
}: {
  readonly offerId: string;
  readonly csrfToken: string;
  readonly tags: readonly OfferTag[];
  readonly choices: readonly BadgeChoice[];
  /** The badges that need a certificate first; each links to what its type asks for. */
  readonly toEarn?: readonly BadgeToEarn[];
  /** Type code to its name in the panel's language, for the badges the offer carries. */
  readonly names: Readonly<Record<string, string>>;
  /** The seller's certificates could not be read; say so instead of "you need a certificate". */
  readonly unavailable?: boolean;
  /**
   * Set while a change of the offer waits for our check: the badge types it asks for (maybe none).
   * The card then shows them as waiting and holds the add and remove buttons, which the API would refuse.
   */
  readonly waitingTypes?: readonly string[] | null;
  readonly canEdit: boolean;
}) {
  const t = useTranslations('catalog.badges');
  const tr = useTranslations();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const busy = useRef(false);
  const base = `catalog/seller/offers/${offerId}/tags`;

  async function run(key: string, call: () => ReturnType<typeof callApi<unknown>>, done: Notice) {
    if (busy.current) return;
    busy.current = true;
    setPending(key);
    setError(null);
    setNotice(null);
    const result = await call();
    busy.current = false;
    setPending(null);
    if (result.ok) {
      const body = result.body as { applied?: boolean } | null;
      setNotice(done === 'added' && body?.applied === false ? 'held' : done);
      // The page shows the new state after a reload; the card says so below.
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setError(badgeErrorOf(result.failure));
  }

  const waiting = waitingTypes !== null;
  const requested = (waitingTypes ?? []).filter(
    (code) => !tags.some((tag) => tag.typeCode === code),
  );
  if (tags.length === 0 && choices.length === 0 && !canEdit && !waiting) return null;
  const nameOf = (code: string) => names[code] ?? `${code.charAt(0).toUpperCase()}${code.slice(1)}`;
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {error === null ? null : <Banner tone="critical">{tr(error)}</Banner>}
        {notice === null ? null : (
          <Banner tone={notice === 'held' ? 'info' : 'success'}>
            <span>{t(`notice.${notice}`)} </span>
            <a className="font-medium text-link underline" href={`/offers/${offerId}`}>
              {t('reload')}
            </a>
          </Banner>
        )}
        {confirm.dialog}
        {waiting ? <Banner tone="info">{t('waiting')}</Banner> : null}
        {tags.length === 0 && requested.length === 0 ? (
          <p>{t('none')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {requested.map((code) => (
              <li key={`requested-${code}`} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{nameOf(code)}</span>
                <Badge tone="info">{t('status.requested')}</Badge>
              </li>
            ))}
            {tags.map((tag) => (
              <li key={tag.typeCode} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{nameOf(tag.typeCode)}</span>
                <Badge
                  tone={
                    tag.status === 'active'
                      ? 'success'
                      : tag.status === 'suspended'
                        ? 'critical'
                        : 'info'
                  }
                >
                  {t(
                    `status.${
                      tag.status === 'active' || tag.status === 'suspended'
                        ? tag.status
                        : 'pending-publish'
                    }`,
                  )}
                </Badge>
                {canEdit && !waiting && tag.status === 'suspended' ? (
                  <Button
                    variant="secondary"
                    aria-label={t('sell-without-named', { name: nameOf(tag.typeCode) })}
                    loading={pending === `sell-${tag.typeCode}`}
                    disabled={pending !== null}
                    onClick={() =>
                      void run(
                        `sell-${tag.typeCode}`,
                        () =>
                          callApi(
                            'POST',
                            `${base}/${encodeURIComponent(tag.typeCode)}/sell-without-badge`,
                            { confirmSellWithoutBadge: true },
                            csrfToken,
                          ),
                        'sold-without',
                      )
                    }
                  >
                    {t('sell-without')}
                  </Button>
                ) : null}
                {canEdit && !waiting && tag.status !== 'suspended' ? (
                  <Button
                    variant="secondary"
                    aria-label={t('remove-named', { name: nameOf(tag.typeCode) })}
                    loading={pending === `remove-${tag.typeCode}`}
                    disabled={pending !== null}
                    onClick={() =>
                      confirm.ask({
                        title: t('remove-title', { name: nameOf(tag.typeCode) }),
                        body: t('remove-body'),
                        confirmLabel: t('remove'),
                        cancelLabel: t('cancel'),
                        onConfirm: () =>
                          void run(
                            `remove-${tag.typeCode}`,
                            () =>
                              callApi(
                                'DELETE',
                                `${base}/${encodeURIComponent(tag.typeCode)}`,
                                undefined,
                                csrfToken,
                              ),
                            'removed',
                          ),
                      })
                    }
                  >
                    {t('remove')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit && !waiting && choices.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {choices.map((choice) => (
              <Button
                key={choice.typeCode}
                loading={pending === `add-${choice.typeCode}`}
                disabled={pending !== null}
                onClick={() =>
                  void run(
                    `add-${choice.typeCode}`,
                    () => callApi('POST', base, { typeCode: choice.typeCode }, csrfToken),
                    'added',
                  )
                }
              >
                {t('add', { name: choice.name })}
              </Button>
            ))}
          </div>
        ) : null}
        {canEdit && unavailable ? (
          <p className="text-sm text-fg-muted">
            {t('unavailable')}{' '}
            <a className="font-medium text-link underline" href={`/offers/${offerId}`}>
              {t('try-again')}
            </a>
          </p>
        ) : null}
        {canEdit && !waiting && !unavailable ? (
          <>
            <BadgesToEarn
              intro={t('need-certificate-for')}
              badges={toEarn.filter((badge) => !badge.selfDeclared)}
            />
            <BadgesToEarn
              intro={t('can-declare')}
              badges={toEarn.filter((badge) => badge.selfDeclared)}
            />
          </>
        ) : null}
        {canEdit &&
        !waiting &&
        !unavailable &&
        toEarn.length === 0 &&
        choices.length === 0 &&
        tags.length === 0 ? (
          <p className="text-sm text-fg-muted">
            {t('need-certificate')}{' '}
            <a className="font-medium text-link underline" href="/settings/certificates">
              {t('certificates-link')}
            </a>
          </p>
        ) : null}
      </div>
    </Card>
  );
}

/** Badges the offer can't carry yet, each a link to what its type asks for. */
function BadgesToEarn({
  intro,
  badges,
}: {
  readonly intro: string;
  readonly badges: readonly BadgeToEarn[];
}) {
  const t = useTranslations('catalog.badges');
  if (badges.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-fg-muted">{intro}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {badges.map((badge) => (
          <li key={badge.typeCode} className="min-w-0 wrap-anywhere">
            <a
              className="font-medium text-link underline"
              href={certificateRequirementsPath(badge.typeCode)}
              aria-label={t('requirements-named', { name: badge.name })}
            >
              {badge.name}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
