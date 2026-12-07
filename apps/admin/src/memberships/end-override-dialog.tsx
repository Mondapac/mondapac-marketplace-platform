'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { endOverridePath, type Override } from './types.ts';
import { useMembershipWrite } from './use-write.ts';

/**
 * Ends an open override now. It takes access away, so it asks no two-step code; the seller falls
 * back to its plan on its next request. A stale or already-ended override is read again by the
 * caller through `onStale`.
 */
export function EndOverrideDialog({
  override,
  csrfToken,
  onClose,
  onEnded,
  onStale,
}: {
  /** The override to end; null keeps the dialog closed. */
  readonly override: Override | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onEnded: (ended: Override) => void;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const { write, pending } = useMembershipWrite(csrfToken);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => setProblem(null), [override?.id]);

  async function end() {
    if (override === null) return;
    setProblem(null);
    const outcome = await write<{ override: Override }>(endOverridePath(override.id), {
      expectedVersion: override.version,
    });
    if (outcome.kind === 'ok') {
      onEnded(outcome.body.override);
      return;
    }
    if (outcome.kind === 'cancelled') return;
    setProblem(outcome.problem);
    if (['stale', 'override-ended', 'not-found'].includes(outcome.problem)) await onStale();
  }

  return (
    <Dialog
      open={override !== null}
      title={t('override.end-title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" className="min-h-12" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            className="min-h-12"
            onClick={() => void end()}
            loading={pending}
          >
            {t('override.end-yes')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
        <p>
          {t('override.end-body', {
            seller: override?.storeName ?? t('unnamed-seller'),
          })}
        </p>
      </div>
    </Dialog>
  );
}
