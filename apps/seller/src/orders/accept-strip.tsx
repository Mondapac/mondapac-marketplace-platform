'use client';

import { Banner, Button } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { AcceptCountdown, useNow } from './accept-countdown.tsx';
import { deadlineShare, type DeadlineBand } from './acceptance.ts';
import { shortInstant } from '../catalog/format.ts';

const TEXT: Record<DeadlineBand, string> = {
  green: 'text-fg',
  orange: 'text-attention-fg',
  red: 'text-critical-fg',
};

// Overdue is not "the bar drained": it is a different picture, a full red bar with diagonal stripes.
const OVERDUE_FILL =
  'bg-critical-solid bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_srgb,var(--color-surface)_40%,transparent)_6px_12px)]';

const FILL: Record<DeadlineBand, string> = {
  green: 'bg-success-fg',
  orange: 'bg-attention-solid',
  red: 'bg-critical-solid',
};

/**
 * The order page's answer strip while an order waits for the shop: "Answer within N min", the
 * time, a bar that drains with the share of this order's own window that is left (green, then
 * orange, then red; full red once overdue) and Accept and Reject. The words always say the same
 * thing as the bar, so the colour is never the only signal. On a phone the buttons live in the
 * sticky bar instead (`AcceptBar`).
 */
export function AcceptStrip({
  acceptBy,
  windowStart,
  problem,
  pending,
  canAccept,
  canReject,
  showButtons,
  onAccept,
  onReject,
}: {
  readonly acceptBy: string;
  readonly windowStart: string;
  readonly problem: string | null;
  readonly pending: boolean;
  readonly canAccept: boolean;
  readonly canReject: boolean;
  /** Desktop: the buttons sit in the strip; a phone has them in the sticky bar instead. */
  readonly showButtons: boolean;
  readonly onAccept: () => void;
  readonly onReject: () => void;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const zone = useTimeZone();
  const now = useNow();
  const share = deadlineShare(acceptBy, windowStart, now);
  const overdue = Date.parse(acceptBy) <= now;
  return (
    <section
      aria-label={t('accept.strip.label')}
      data-testid="accept-strip"
      data-band={share?.band ?? 'red'}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p
            className={`text-base font-semibold ${overdue ? TEXT.red : TEXT[share?.band ?? 'red']}`}
            data-testid="accept-deadline"
          >
            <AcceptCountdown acceptBy={acceptBy} form="within" />
          </p>
          <p className="text-sm text-fg-muted">
            {overdue
              ? t('accept.strip.overdue-note')
              : t('accept.strip.by', { by: shortInstant(acceptBy, locale, zone) })}
          </p>
        </div>
        {!(canAccept || canReject) ? (
          <p className="text-sm text-fg-muted">{t('accept.not-allowed')}</p>
        ) : showButtons ? (
          <div className="flex gap-2">
            {canAccept ? (
              <Button loading={pending} onClick={onAccept}>
                {t('accept.submit')}
              </Button>
            ) : null}
            {canReject ? (
              <Button variant="destructive" disabled={pending} onClick={onReject}>
                {t('reject.open')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {share === null ? null : (
        <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            data-testid="accept-bar"
            data-overdue={overdue ? 'true' : undefined}
            className={`h-full rounded-full ${overdue ? OVERDUE_FILL : FILL[share.band]}`}
            style={{ width: `${Math.round(share.fraction * 100)}%` }}
          />
        </div>
      )}
    </section>
  );
}

/** The phone's sticky bottom bar with Accept and Reject, above the panel's tab bar. */
export function AcceptBar({
  pending,
  canAccept,
  canReject,
  onAccept,
  onReject,
}: {
  readonly pending: boolean;
  readonly canAccept: boolean;
  readonly canReject: boolean;
  readonly onAccept: () => void;
  readonly onReject: () => void;
}) {
  const t = useTranslations('orders');
  if (!canAccept && !canReject) return null;
  return (
    <div
      data-testid="accept-bar-sticky"
      className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 flex gap-2 border-t border-line bg-surface p-3 md:bottom-0 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      {canReject ? (
        <Button variant="destructive" className="flex-1" disabled={pending} onClick={onReject}>
          {t('reject.open')}
        </Button>
      ) : null}
      {canAccept ? (
        <Button className="flex-1" loading={pending} onClick={onAccept}>
          {t('accept.submit')}
        </Button>
      ) : null}
    </div>
  );
}
