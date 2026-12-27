import {
  Badge,
  Banner,
  Button,
  Dialog,
  SettingsHistoryDrawer,
  type BadgeProps,
  type SettingsHistoryItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { dateFormat } from '../shared/intl.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { startInMarket } from '../tax/rates.ts';
import type { CommissionState } from './types.ts';

const TONES: Readonly<Record<CommissionState, BadgeProps['tone']>> = {
  scheduled: 'info',
  'in-force': 'success',
  ended: 'neutral',
  cancelled: 'neutral',
};

/** A day `YYYY-MM-DD` in words. */
export const dayInWords = (day: string, locale: string): string =>
  dateFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** One line of a dialog's list: what it is, and its value. */
export function Line({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  );
}

/** Why the server refused. It takes the focus, so it is seen from the bottom of a long dialog on a phone. */
export function RefusalBanner({ children }: { readonly children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.focus(), []);
  return (
    <div ref={top} tabIndex={-1} className="outline-none">
      <Banner tone="critical">{children}</Banner>
    </div>
  );
}

/** Moves to the first field each time the admin comes back to the first step. */
export function useFirstField(form: RefObject<HTMLElement | null>, backs: number): void {
  useEffect(() => {
    if (backs > 0) form.current?.querySelector<HTMLElement>('input, select, button')?.focus();
  }, [form, backs]);
}

/** One decision about a setting, its value and name in words. */
export interface Decision {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly startsAt: string;
  readonly state: CommissionState;
  readonly reason: string;
  readonly scheduledAt: string;
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: string;
    readonly by: string | null;
    readonly reason: string;
  } | null;
}

/** Every decision, newest first, with its reasons. */
export function DecisionHistory({
  decisions,
  timeZone,
  title,
  empty,
  open,
  onClose,
}: {
  readonly decisions: readonly Decision[];
  readonly timeZone: string;
  /** What the history is of, and what it says without a decision; by default the whole Market. */
  readonly title?: string;
  readonly empty?: string;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const instant = useInstant();
  const who = (name: string | null) => name ?? t('unknown-admin');
  const items = decisions.map((decision): SettingsHistoryItem => {
    const { cancelled } = decision;
    const said = t('history.what', {
      value: decision.value,
      at: startInMarket(decision.startsAt, locale, timeZone),
      reason: decision.reason,
    });
    return {
      id: decision.id,
      title: decision.name,
      badges: <Badge tone={TONES[decision.state]}>{t(`state.${decision.state}`)}</Badge>,
      who: who(decision.scheduledBy),
      when: instant(decision.scheduledAt),
      dateTime: decision.scheduledAt,
      what:
        cancelled === null
          ? said
          : `${said} ${t('history.cancelled', {
              name: who(cancelled.by),
              at: instant(cancelled.at),
              reason: cancelled.reason,
            })}`,
    };
  });
  return (
    <SettingsHistoryDrawer
      open={open}
      onClose={onClose}
      state={{ kind: 'ready', items, hasMore: false, loadingMore: false, moreFailed: false }}
      onLoadMore={() => undefined}
      onRetry={() => undefined}
      labels={{
        title: title ?? t('history.title'),
        close: t('close'),
        emptyTitle: t('history.empty'),
        emptyBody: empty ?? t('history.empty-body'),
        // The page holds its history: these states never show.
        loading: '',
        error: '',
        retry: '',
        loadMore: '',
        moreFailed: '',
      }}
    />
  );
}

/** The change that comes next, its reason included. */
export function NextChangeDialog({
  decision,
  title,
  value,
  starts,
  onClose,
  onCancel,
}: {
  readonly decision: Pick<Decision, 'scheduledAt' | 'scheduledBy' | 'reason'> | undefined;
  readonly title: string;
  readonly value: string;
  readonly starts: string;
  readonly onClose: () => void;
  /** Null: this admin cannot cancel it, or its start is too near. */
  readonly onCancel: (() => void) | null;
}) {
  const t = useTranslations('commission-settings');
  const instant = useInstant();
  const lines: readonly (readonly [string, string])[] = [
    [t('review.new'), value],
    [t('col.starts'), starts],
    ...(decision === undefined
      ? []
      : ([
          [
            t('view.scheduled'),
            t('view.by-at', {
              name: decision.scheduledBy ?? t('unknown-admin'),
              at: instant(decision.scheduledAt),
            }),
          ],
          [t('view.reason'), decision.reason],
        ] as const)),
  ];
  return (
    <Dialog
      open
      size="form"
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          {onCancel === null ? null : (
            <Button variant="destructive" onClick={onCancel}>
              {t('view.cancel')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-y-2">
          {lines.map(([label, text]) => (
            <div key={label} className="contents">
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className="m-0 mb-2 break-words whitespace-pre-line sm:mb-0">
                <bdi>{text}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        <p className="m-0 text-sm text-fg-muted">{t('view.one')}</p>
      </div>
    </Dialog>
  );
}
