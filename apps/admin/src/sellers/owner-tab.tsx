'use client';

import { Badge, Button, Card } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { formatInstantInZone } from '../shared/format.ts';
import { InviteOwnerDialog, type InviteWait } from './invite-owner-dialog.tsx';
import { OwnerResetDialog } from './owner-second-factor-card.tsx';
import type { SellerOwnerRead } from './owner-types.ts';

const link =
  'inline-flex min-h-11 items-center font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus';

/** One labelled fact of the owner card. */
function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[12rem_1fr] sm:items-baseline sm:gap-4">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words text-fg">{children}</dd>
    </div>
  );
}

/**
 * The Owner & security tab of the admin seller page (seller page v2, phase 7): the owner (name,
 * address masked until "Show email", address confirmed, last sign-in, two-step sign-in), the reset
 * of the owner's two-step sign-in, the owner invitation while there is no owner, the suspension
 * history, and the extra applications an admin allowed (with the note for admins). "Show email" and "Hide email" are plain links to this page, so a reveal is
 * one explicit request, audited by the API, and gone on the next visit.
 */
export function OwnerTab({
  sellerId,
  read,
  zone,
  csrfToken,
  canResetOwner,
  canInvite,
  reveal,
}: {
  readonly sellerId: string;
  /** Null when the owner read failed: the tab says so in one line. */
  readonly read: SellerOwnerRead | null;
  readonly zone: string;
  readonly csrfToken: string;
  readonly canResetOwner: boolean;
  readonly canInvite: boolean;
  readonly reveal: { readonly showHref: string; readonly hideHref: string };
}) {
  const t = useTranslations('sellers.owner-tab');
  const locale = useLocale();
  const router = useRouter();
  const [resetOpen, setResetOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [wait, setWait] = useState<InviteWait | null>(null);
  const when = (iso: string | null) => formatInstantInZone(iso, locale, zone);

  if (read === null) {
    return (
      <Card title={t('owner.title')}>
        <p className="text-fg-muted">{t('unavailable')}</p>
      </Card>
    );
  }
  const { owner, invitation, suspensions, reapplyAllowances: allowances } = read;

  return (
    <div className="flex flex-col gap-6">
      <Card title={t('owner.title')}>
        {owner === null ? (
          <div className="flex flex-col gap-3">
            <p className="font-medium text-fg">{t('owner.none')}</p>
            {invitation === null ? (
              <p className="text-fg-secondary">{t('owner.none-body')}</p>
            ) : (
              <dl className="flex flex-col gap-3">
                <Fact label={t('invitation.email')}>
                  <span dir="ltr">{invitation.email}</span>
                </Fact>
                <Fact label={t('invitation.sent')}>{when(invitation.sentAt)}</Fact>
                <Fact label={t('invitation.expires')}>
                  {invitation.expiresAt === null
                    ? t('invitation.not-sent')
                    : when(invitation.expiresAt)}
                </Fact>
              </dl>
            )}
            {canInvite && invitation === null ? (
              <div>
                <Button variant="primary" onClick={() => setInviteOpen(true)}>
                  {t('owner.invite')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <dl className="flex flex-col gap-3">
            <Fact label={t('owner.name')}>
              <bdi>{owner.displayName ?? t('owner.no-name')}</bdi>
            </Fact>
            <Fact label={t('owner.email')}>
              <span className="flex flex-wrap items-center gap-x-3">
                <span dir="ltr">{owner.email}</span>
                <a href={owner.emailMasked ? reveal.showHref : reveal.hideHref} className={link}>
                  {owner.emailMasked ? t('owner.show-email') : t('owner.hide-email')}
                </a>
              </span>
              {owner.emailMasked ? null : (
                <span className="mt-1 block text-sm text-fg-muted">{t('owner.shown-note')}</span>
              )}
            </Fact>
            <Fact label={t('owner.email-confirmed')}>
              <Badge tone={owner.emailVerified ? 'success' : 'attention'}>
                {owner.emailVerified ? t('owner.confirmed') : t('owner.not-confirmed')}
              </Badge>
            </Fact>
            <Fact label={t('owner.last-sign-in')}>
              {owner.lastSignInAt === null ? t('owner.no-sign-in') : when(owner.lastSignInAt)}
            </Fact>
            <Fact label={t('owner.two-step')}>
              <span className="flex flex-wrap items-center gap-3">
                <Badge tone={owner.secondFactor === 'on' ? 'success' : 'neutral'}>
                  {owner.secondFactor === 'on' ? t('owner.on') : t('owner.off')}
                </Badge>
                {canResetOwner && owner.secondFactor === 'on' ? (
                  <Button variant="secondary" size="sm" onClick={() => setResetOpen(true)}>
                    {t('owner.reset')}
                  </Button>
                ) : null}
              </span>
            </Fact>
          </dl>
        )}
      </Card>

      <Card title={t('suspensions.title')}>
        {suspensions === null ? (
          <p className="text-fg-muted">{t('unavailable')}</p>
        ) : suspensions.entries.length === 0 ? (
          <p className="text-fg-secondary">{t('suspensions.none')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {suspensions.entries.map((entry) => (
              <li
                key={`${entry.kind}-${entry.decidedAt}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="flex items-center gap-3">
                  <Badge tone={entry.kind === 'suspended' ? 'critical' : 'success'}>
                    {t(`suspensions.${entry.kind}`)}
                  </Badge>
                  <span className="text-fg">
                    {entry.decidedBy.kind === 'system'
                      ? t('suspensions.by-system')
                      : t('suspensions.by', {
                          name: entry.decidedBy.displayName ?? t('suspensions.an-admin'),
                        })}
                  </span>
                </span>
                <span className="text-sm text-fg-muted">{when(entry.decidedAt)}</span>
              </li>
            ))}
          </ul>
        )}
        {suspensions?.truncated === true ? (
          <p className="text-sm text-fg-muted">{t('suspensions.truncated')}</p>
        ) : null}
      </Card>

      {allowances === undefined || allowances?.length === 0 ? null : (
        <Card title={t('allowances.title')}>
          {allowances === null ? (
            <p className="text-fg-muted">{t('unavailable')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {allowances.map((entry) => (
                <li key={entry.allowedAt} className="flex flex-col gap-1 py-3">
                  <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="text-fg">
                      {t('allowances.by', {
                        name: entry.allowedBy ?? t('suspensions.an-admin'),
                      })}
                    </span>
                    <span className="text-sm text-fg-muted">{when(entry.allowedAt)}</span>
                  </span>
                  <p className="break-words whitespace-pre-line text-fg-secondary">
                    {entry.reason === null ? t('allowances.erased') : <bdi>{entry.reason}</bdi>}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {canResetOwner ? (
        <OwnerResetDialog
          sellerId={sellerId}
          csrfToken={csrfToken}
          open={resetOpen}
          onClose={() => setResetOpen(false)}
        />
      ) : null}
      {canInvite ? (
        <InviteOwnerDialog
          open={inviteOpen}
          sellerId={inviteOpen ? sellerId : null}
          csrfToken={csrfToken}
          wait={wait}
          onThrottled={setWait}
          onClose={() => setInviteOpen(false)}
          onInvited={() => router.refresh()}
          onStale={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
