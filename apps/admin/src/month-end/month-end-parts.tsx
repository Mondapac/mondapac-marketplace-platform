'use client';

import { Badge, Button, saveFile, toast, type BadgeTone } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { kpiMinor } from '../dashboard/kpi-format.ts';
import { monthEndFilePath, type MonthEndStatus } from './types.ts';

const TONE: Readonly<Record<MonthEndStatus, BadgeTone>> = {
  waiting: 'info',
  failed: 'critical',
  purged: 'neutral',
  incomplete: 'attention',
  ready: 'success',
  none: 'neutral',
};

export function StatusBadge({ status }: { readonly status: MonthEndStatus }) {
  const t = useTranslations('month-end.status');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

/** "November 2026" for `2026-11`: a month of the Market, in no zone. */
export function monthTitle(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** An amount or a count of a package; what is not known says so. */
export function useFigure() {
  const t = useTranslations('month-end');
  const locale = useLocale();
  return (
    { unit, currency }: { readonly unit: string; readonly currency: string },
    value: string | null,
  ): string => {
    if (value === null) return t('not-known');
    if (unit === 'count') return new Intl.NumberFormat(locale).format(Number(value));
    return kpiMinor(value, currency, locale);
  };
}

/** The panel's words for a line; a kind added later shows its own name. */
export function useLineName() {
  const t = useTranslations('month-end.line');
  return (line: string): string => {
    const key = line as 'sales.goods';
    return t.has(key) ? t(key) : line.replace(/^[^.]*\./, '');
  };
}

/** How often a page looks again while a package is being made, and when it gives up. */
const LOOK_AGAIN_MS = 10_000;
const LOOKS = 30;

/** Reads the page again while a package is being made and the tab is seen; five minutes at most. */
export function useLookAgain(waiting: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (!waiting) return;
    let looks = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      looks += 1;
      router.refresh();
      if (looks >= LOOKS) window.clearInterval(timer);
    }, LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [waiting, router]);
}

/** Asks for a package of the month. The worker makes it: the page shows it when it is there. */
export function CreateButton({
  month,
  again,
  csrfToken,
  waiting,
  named = false,
}: {
  readonly month: string;
  /** There is a version already. */
  readonly again: boolean;
  readonly csrfToken: string;
  /** One is being made: the button stays, so that the focus does, and does nothing. */
  readonly waiting: boolean;
  /** Says the month to a screen reader, where several stand under one another. */
  readonly named?: boolean;
}) {
  const t = useTranslations('month-end.create');
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function create() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const result = await callApi<{ readonly created: boolean }>(
      'POST',
      `reporting/admin/month-ends/${month}/packages`,
      {},
      csrfToken,
    );
    running.current = false;
    setBusy(false);
    if (result.ok) {
      toast.success(t(result.body.created ? 'done' : 'already'));
      router.refresh();
      return;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (status === 403) toast.error(t('denied'));
    else if (code === 'month-end.not-open') toast.error(t('not-open'));
    else if (code === 'month-end.just-made') toast.error(t('just-made'));
    else toast.error(t('failed'));
  }

  return (
    <Button
      variant="secondary"
      loading={busy}
      softDisabled={waiting}
      aria-label={
        named ? t(again ? 'of-again' : 'of', { month: monthTitle(month, locale) }) : undefined
      }
      onClick={() => void create()}
    >
      {t(again ? 'again' : 'button')}
    </Button>
  );
}

type FileProblem = 'denied' | 'purged' | 'damaged' | 'unavailable';

function problemOf(status: number): FileProblem {
  if (status === 403) return 'denied';
  if (status === 410) return 'purged';
  if (status === 409) return 'damaged';
  return 'unavailable';
}

/** Saves the files of one version, through the panel's own relay. */
export function DownloadButton({
  month,
  version,
  primary = false,
  label,
}: {
  readonly month: string;
  readonly version: number;
  readonly primary?: boolean;
  /** Its name for a screen reader, where several stand under one another. */
  readonly label?: string;
}) {
  const t = useTranslations('month-end.download');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function download() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    let problem: FileProblem | null = null;
    try {
      const response = await fetch(`/api/${monthEndFilePath(month, version)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const type = response.headers.get('content-type')?.split(';')[0]?.trim();
      if (response.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      if (!response.ok) problem = problemOf(response.status);
      // An answer that is not the file (a proxy's error page) is never saved.
      else if (type !== 'application/zip') problem = 'unavailable';
      else {
        const named = /filename="([^"/\\]+)"/.exec(
          response.headers.get('content-disposition') ?? '',
        )?.[1];
        saveFile(
          new Blob([await response.arrayBuffer()], { type }),
          named ?? `mondapac-month-end-${month}-v${version}.zip`,
        );
      }
    } catch {
      problem = 'unavailable';
    }
    running.current = false;
    setBusy(false);
    if (problem === null) toast.success(t('done'));
    else toast.error(t(problem));
  }

  return (
    <Button
      variant={primary ? 'primary' : 'secondary'}
      loading={busy}
      aria-label={label}
      onClick={() => void download()}
    >
      {t('button')}
    </Button>
  );
}
