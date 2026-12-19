'use client';

import {
  Badge,
  Banner,
  Button,
  Dialog,
  absoluteTime,
  relativeTime,
  SettingsHistoryList,
  SettingsSection,
  settingsChangeRows,
  type FieldChangeData,
  type LastChangedValue,
  type SettingsHistoryItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { changesOf, useChangeWords, useWhoOf } from '../settings/last-changed.tsx';
import { seoProblemOf } from './errors.ts';
import { SEO_HISTORY_PATH, SEO_RESTORE_PATH, seoAnswerOf, type SeoAnswer } from './types.ts';

const P = 'seo-settings.history';
const PAGE = 20;

interface Row extends LastChangedValue {
  readonly id: string;
  readonly version: number;
  readonly fields: readonly string[];
  readonly changes?: readonly FieldChangeData[];
}

const isRow = (value: unknown): value is Row => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<Row>;
  return (
    typeof row.id === 'string' &&
    typeof row.version === 'number' &&
    typeof row.at === 'string' &&
    Array.isArray(row.fields) &&
    (row.byKind === 'member' || row.byKind === 'platform' || row.byKind === 'system')
  );
};

/**
 * The History card: the versions of the SEO settings, 20 at a time with "Show older", each a
 * collapsed card (the newest open) with who, when and every changed field before and after
 * (revision history phase 3; an image, the address and the page templates say "Changed"), and a
 * Restore that brings the version back as a new one. Restore is its own action, so it waits
 * while the tab has unsaved edits. A restore of a version that changes protected settings needs
 * the manage permission and is refused with its reason otherwise.
 */
export function useHistory({
  version,
  canEdit,
  dirty,
  csrfToken,
  onRestored,
}: {
  readonly version: number;
  readonly canEdit: boolean;
  readonly dirty: boolean;
  readonly csrfToken: string;
  readonly onRestored: (answer: SeoAnswer) => void;
}): { readonly section: ReactNode; readonly overlay: ReactNode } {
  const t = useTranslations(P);
  const ts = useTranslations('settings');
  const te = useTranslations('seo-settings.error');
  const locale = useLocale();
  const [rows, setRows] = useState<readonly Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // Texts the admin typed (site name, descriptions) stay as typed: no code wording.
  const words = useChangeWords({ humanizeCodes: false });
  const [target, setTarget] = useState<Row | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  /** One page of versions; null when the read failed (a 401 leaves the page). */
  const page = useCallback(async (after: string | null) => {
    const query = new URLSearchParams({ limit: String(PAGE) });
    if (after !== null) query.set('after', after);
    const result = await callApi<{ items?: unknown; next?: unknown }>(
      'GET',
      `${SEO_HISTORY_PATH}?${query.toString()}`,
    );
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      return null;
    }
    const { items, next: cursor } = result.body;
    if (!Array.isArray(items) || !items.every(isRow)) return null;
    return {
      items: items.map((row) => ({ ...row, changes: changesOf(row.changes) })),
      next: typeof cursor === 'string' ? cursor : null,
    };
  }, []);

  // Each first-page read takes a ticket; an older read's answer, or a "Show older" started before
  // it, is dropped, so a save or a restore during a read never mixes two lists.
  const ticket = useRef(0);

  const load = useCallback(async () => {
    const mine = (ticket.current += 1);
    setFailed(false);
    setMoreFailed(false);
    setLoadingMore(false);
    const answer = await page(null);
    if (mine !== ticket.current) return;
    if (answer === null) {
      setFailed(true);
      return;
    }
    setRows(answer.items);
    setNext(answer.next);
  }, [page]);

  async function more() {
    if (next === null || loadingMore) return;
    const mine = ticket.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const answer = await page(next);
    if (mine !== ticket.current) return;
    setLoadingMore(false);
    if (answer === null) {
      setMoreFailed(true);
      return;
    }
    setRows((current) => [...(current ?? []), ...answer.items]);
    setNext(answer.next);
  }

  useEffect(() => {
    void load();
    // Reload when a save or a restore moves the version on.
  }, [load, version]);

  async function restore() {
    if (target === null) return;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'POST',
      SEO_RESTORE_PATH,
      { expectedVersion: version, version: target.version },
      csrfToken,
    );
    setPending(false);
    if (result.ok) {
      const answer = seoAnswerOf(result.body);
      setTarget(null);
      if (answer !== null) onRestored(answer);
      else window.location.reload();
      return;
    }
    if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(seoProblemOf(result.failure));
  }

  const whoOf = useWhoOf();

  const section = (
    <SettingsSection title={t('title')} description={t('intro')}>
      {failed ? (
        <div className="flex flex-col items-start gap-3 px-5 py-4">
          <Banner tone="critical">{t('load-failed')}</Banner>
          <Button variant="secondary" onClick={() => void load()}>
            {ts('history.retry')}
          </Button>
        </div>
      ) : rows === null ? (
        <p className="px-5 py-4 text-fg-muted">{ts('history.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="px-5 py-4 text-fg-muted">{t('empty')}</p>
      ) : (
        <>
          {dirty ? (
            <p id="seo-restore-blocked" className="px-5 pt-3 text-sm text-fg-muted">
              {t('restore-blocked')}
            </p>
          ) : null}
          <SettingsHistoryList
            items={rows.map((row): SettingsHistoryItem => ({
              id: row.id,
              title: t('row-title', { version: row.version }),
              badges:
                row.version === version ? <Badge tone="info">{t('current')}</Badge> : undefined,
              who: whoOf(row),
              when: absoluteTime(row.at, locale),
              whenHint: relativeTime(row.at, locale),
              dateTime: row.at,
              what:
                row.fields.length === 0
                  ? ts('history.saved')
                  : ts('history.summary', { count: row.fields.length }),
              changes: settingsChangeRows(row.fields, row.changes, words),
              actions:
                canEdit && row.version !== version ? (
                  <Button
                    variant="secondary"
                    disabled={dirty}
                    aria-label={t('restore-version', { version: row.version })}
                    aria-describedby={dirty ? 'seo-restore-blocked' : undefined}
                    onClick={() => {
                      setProblem(null);
                      setTarget(row);
                    }}
                  >
                    {t('restore')}
                  </Button>
                ) : undefined,
            }))}
            labels={{
              setting: ts('history.setting'),
              before: ts('history.before'),
              after: ts('history.after'),
            }}
          />
          {next === null ? null : (
            <div className="flex flex-col items-center gap-2 px-5 pb-4">
              {moreFailed ? (
                <p role="alert" className="text-sm text-critical-fg">
                  {ts('history.more-failed')}
                </p>
              ) : null}
              <Button variant="secondary" onClick={() => void more()} disabled={loadingMore}>
                {ts('history.load-more')}
              </Button>
            </div>
          )}
        </>
      )}
    </SettingsSection>
  );
  const overlay = (
    <>
      {target === null ? null : (
        <Dialog
          open
          title={t('confirm-title', { version: target.version })}
          onClose={() => {
            if (!pending) setTarget(null);
          }}
          initialFocus={cancel}
          actions={
            <>
              <Button
                ref={cancel}
                variant="secondary"
                disabled={pending}
                onClick={() => setTarget(null)}
              >
                {t('cancel')}
              </Button>
              <Button disabled={pending} onClick={() => void restore()}>
                {pending ? t('restoring') : t('confirm-restore')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p>{t('confirm-body', { version: target.version })}</p>
            {problem === null ? null : <Banner tone="critical">{te(problem)}</Banner>}
          </div>
        </Dialog>
      )}
    </>
  );
  return { section, overlay };
}
