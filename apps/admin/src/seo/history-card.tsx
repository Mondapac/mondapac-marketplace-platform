'use client';

import {
  Badge,
  Banner,
  Button,
  Dialog,
  relativeTime,
  SettingsSection,
  whoKind,
  type LastChangedValue,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { humanField } from '../settings/last-changed.tsx';
import { seoProblemOf } from './errors.ts';
import { SEO_HISTORY_PATH, SEO_RESTORE_PATH, seoAnswerOf, type SeoAnswer } from './types.ts';

const P = 'seo-settings.history';
const PAGE = 20;

interface Row extends LastChangedValue {
  readonly id: string;
  readonly version: number;
  readonly fields: readonly string[];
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
 * The History card: the last 20 versions of the SEO settings (who, when, which fields), each with
 * a Restore that brings the version back as a new one. Restore is its own action, so it waits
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
  const [target, setTarget] = useState<Row | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    const result = await callApi<{ items?: unknown }>('GET', `${SEO_HISTORY_PATH}?limit=${PAGE}`);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      setFailed(true);
      return;
    }
    const items = result.body.items;
    if (!Array.isArray(items) || !items.every(isRow)) {
      setFailed(true);
      return;
    }
    setRows(items);
  }, []);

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

  const whoOf = (row: Row): string => {
    const kind = whoKind(row);
    if (kind === 'named') return row.byDisplayName ?? '';
    return kind === 'platform' ? ts('history.who-platform') : ts('history.who-unnamed');
  };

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
          <ul className="flex flex-col divide-y divide-line px-5">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">
                    {t('row-title', { version: row.version })}
                    {row.version === version ? (
                      <span className="ms-2 inline-block">
                        <Badge tone="info">{t('current')}</Badge>
                      </span>
                    ) : null}
                  </span>
                  <span className="text-sm text-fg-secondary">
                    {t('row-who', { who: whoOf(row), when: relativeTime(row.at, locale) })}
                  </span>
                  <span className="text-sm text-fg-muted">
                    {row.fields.length === 0
                      ? ts('history.saved')
                      : ts('history.changed', { fields: row.fields.map(humanField).join(', ') })}
                  </span>
                </div>
                {canEdit && row.version !== version ? (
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
                ) : null}
              </li>
            ))}
          </ul>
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
