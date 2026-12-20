'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { areaArchivePath, type AreaSaved, type AreaSwitchRow } from './types.ts';

/**
 * Archive one service area (ADR-0060 phase 3; design 4.2): its switches go off, its postcodes are
 * freed for another area and its code stays reserved. An area that still holds sellers cannot be
 * archived until sellers are moved automatically, so the dialog says so and offers no confirm.
 * Confirming asks for the admin's two-step code.
 */
export function ArchiveDialog({
  area,
  name,
  csrfToken,
  onClose,
  onArchived,
  onStale,
}: {
  readonly area: AreaSwitchRow;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onArchived: (code: string) => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('serviceAreas.archive');
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const blocked = area.sellerCount > 0;

  async function confirm() {
    if (inFlight.current || blocked) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await guarded<AreaSaved>(
        'POST',
        areaArchivePath(area.code),
        { expectedVersion: area.version, note: null },
        csrfToken,
      );
      if (result.ok) {
        onArchived(area.code);
        onClose();
        toast.success(t('done', { name }));
        return;
      }
      if (isStepUpCancelled(result)) return;
      const { failure } = result;
      if (failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      const key =
        failure.code === 'conflict.stale'
          ? 'stale'
          : failure.code === 'service-area.not-found'
            ? 'not-found'
            : failure.code === 'service-area.sellers-would-move'
              ? 'sellers'
              : failure.code === 'second-factor.enrolment-required'
                ? 'enrol'
                : failure.code === 'request.csrf'
                  ? 'csrf'
                  : failure.status === 403
                    ? 'denied'
                    : failure.status === 503 || failure.status === 0
                      ? 'unavailable'
                      : 'unknown';
      const sellers = failure.details as { readonly sellerCount?: unknown } | undefined;
      setProblem(
        t(`error.${key}`, {
          count: typeof sellers?.sellerCount === 'number' ? sellers.sellerCount : area.sellerCount,
        }),
      );
      if (key === 'stale' || key === 'not-found' || key === 'sellers') onStale();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t('title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {blocked ? t('close') : t('cancel')}
          </Button>
          {blocked ? null : (
            <Button
              variant="destructive-solid"
              onClick={() => void confirm()}
              loading={pending}
              loadingLabel={t('archiving')}
            >
              {t('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {blocked ? (
          <Banner tone="attention">{t('blocked', { count: area.sellerCount })}</Banner>
        ) : (
          <>
            <p>{t('body')}</p>
            <p className="text-sm text-fg-muted">
              {t('counts', { postcodes: area.postcodeCount })}
            </p>
            <p className="text-sm text-fg-muted">{t('code-asked')}</p>
          </>
        )}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
