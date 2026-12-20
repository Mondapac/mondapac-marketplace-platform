'use client';

import { Banner, Button, Dialog, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { SellerMovesList } from './seller-moves.tsx';
import {
  AREA_NOTE_MAX,
  areaArchiveCheckPath,
  areaArchivePath,
  sellerMovesOf,
  type AreaSaved,
  type AreaSellerMoves,
  type AreaSwitchRow,
} from './types.ts';

/** Control, format and private characters and line separators: the API refuses them in a note. */
const CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;

/** What the archive check answered: the sellers that would move, or why it could not say. */
type Plan =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly sellers: AreaSellerMoves }
  | { readonly kind: 'failed'; readonly key: string };

/**
 * Archive one service area (ADR-0060 phases 3 and 4; design 4.2): its switches go off, its
 * postcodes are freed for another area and its code stays reserved. Sellers follow their postcode
 * (ADR-0060 decision 7): on opening, the dialog asks the server which sellers the archive would
 * move and where each goes (another area that holds the postcode, or none), and lists the
 * sellers of the area whose postcode is not known yet (they keep the archived area's code). When
 * sellers move, a Reason is required; it goes to the area's history. Confirming asks for the
 * admin's two-step code.
 */
export function ArchiveDialog({
  area,
  name,
  csrfToken,
  onClose,
  onArchived,
  onStale,
  areaNames = {},
}: {
  readonly area: AreaSwitchRow;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onArchived: (code: string) => void;
  readonly onStale: () => void;
  /** English names of the Market's areas by code, for where the sellers go. */
  readonly areaNames?: Readonly<Record<string, string>>;
}) {
  const t = useTranslations('serviceAreas.archive');
  const guarded = useGuardedCall();
  const [plan, setPlan] = useState<Plan>({ kind: 'loading' });
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const answer = await callApi<unknown>('GET', areaArchiveCheckPath(area.code));
      if (!live) return;
      if (answer.ok) {
        const body = answer.body as Record<string, unknown>;
        // Changed since the list was read: the list is read again and the dialog says so.
        if (typeof body['version'] === 'number' && body['version'] !== area.version) {
          setPlan({ kind: 'failed', key: 'stale' });
          onStale();
          return;
        }
        setPlan({ kind: 'ready', sellers: sellerMovesOf(body['sellers']) });
        return;
      }
      const { failure } = answer;
      if (failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setPlan({
        kind: 'failed',
        key:
          failure.code === 'service-area.not-found'
            ? 'not-found'
            : failure.status === 403
              ? 'denied'
              : failure.status === 503 || failure.status === 0
                ? 'unavailable'
                : 'unknown',
      });
    })();
    return () => {
      live = false;
    };
    // One read per opened dialog, for the area it was opened on.
  }, [area.code]);

  const sellers = plan.kind === 'ready' ? plan.sellers : null;
  const moves = sellers?.moveCount ?? 0;
  const trimmed = reason.trim();
  const reasonRule =
    moves === 0
      ? null
      : trimmed === ''
        ? 'reason-required'
        : [...trimmed].length > AREA_NOTE_MAX || CONTROL.test(trimmed)
          ? 'reason-invalid'
          : null;

  async function confirm() {
    if (inFlight.current || sellers === null) return;
    setReasonTouched(true);
    if (reasonRule !== null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await guarded<AreaSaved>(
        'POST',
        areaArchivePath(area.code),
        { expectedVersion: area.version, note: moves > 0 ? trimmed : null },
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
            : failure.code === 'service-area.reason-required'
              ? 'moved'
              : failure.code === 'second-factor.enrolment-required'
                ? 'enrol'
                : failure.code === 'request.csrf'
                  ? 'csrf'
                  : failure.status === 403
                    ? 'denied'
                    : failure.status === 503 || failure.status === 0
                      ? 'unavailable'
                      : 'unknown';
      const details = failure.details as Record<string, unknown> | undefined;
      setProblem(
        t(`error.${key}`, {
          count: typeof details?.['moveCount'] === 'number' ? details['moveCount'] : moves,
        }),
      );
      if (key === 'stale' || key === 'not-found' || key === 'moved') onStale();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const failed = plan.kind === 'failed';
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
            {failed ? t('close') : t('cancel')}
          </Button>
          {failed ? null : (
            <Button
              variant="destructive-solid"
              onClick={() => void confirm()}
              loading={pending}
              loadingLabel={t('archiving')}
              disabled={sellers === null}
            >
              {t('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t('body')}</p>
        <p className="text-sm text-fg-muted">{t('counts', { postcodes: area.postcodeCount })}</p>
        <div aria-live="polite" className="flex flex-col gap-3">
          {plan.kind === 'loading' ? (
            <p className="m-0 text-sm text-fg-muted">{t('reading')}</p>
          ) : plan.kind === 'failed' ? (
            <Banner tone="critical">{t(`error.${plan.key}`, { count: 0 })}</Banner>
          ) : (
            <SellerMovesList sellers={plan.sellers} action="archive" areaNames={areaNames} />
          )}
        </div>
        {moves === 0 ? null : (
          <TextField
            label={t('reason')}
            name="reason"
            autoComplete="off"
            maxLength={AREA_NOTE_MAX + 20}
            value={reason}
            help={t('reason-help')}
            error={
              reasonTouched && reasonRule !== null
                ? t(`field.${reasonRule}`, { max: AREA_NOTE_MAX })
                : undefined
            }
            onChange={(event) => {
              setReason(event.target.value);
              setProblem(null);
            }}
            onBlur={() => setReasonTouched(true)}
          />
        )}
        {failed ? null : <p className="text-sm text-fg-muted">{t('code-asked')}</p>}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
