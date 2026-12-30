'use client';

import {
  Badge,
  Banner,
  Button,
  ConfirmAction,
  Dialog,
  Menu,
  SettingsPage,
  SettingsSection,
  toast,
} from '@mondapac/ui';
import { formatNumber } from '@mondapac/ui/format';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { languageProblemOf } from './errors.ts';
import { HistoryList } from './history-list.tsx';
import { openPreview } from './open-preview.ts';
import { LanguageStateBadge } from './state-badge.tsx';
import { SurfaceTabs } from './surface-tabs.tsx';
import {
  languageTitle,
  PANEL_PREVIEW_READY,
  panelGatePath,
  panelPath,
  translationsHref,
  type LanguageHistoryEntry,
  type MarketLanguage,
  type PanelLanguageGate,
  type PanelSurface,
} from './types.ts';

type Open = 'publish' | 'turn-off' | 'seen' | null;

/**
 * Settings › Languages › one language on one panel (ADR-0068 decision 4): its state there, the three
 * checks before it can be published, Publish, Turn off and the history of that panel. The site has
 * its own page (`LanguagePanel`): a language is published on each surface on its own.
 */
export function PanelLanguagePanel({
  language,
  surface,
  initialGate,
  history,
  csrfToken,
  canManage,
  previewReady = PANEL_PREVIEW_READY[surface],
}: {
  readonly language: MarketLanguage;
  readonly surface: PanelSurface;
  /** Null when the checks could not be read (Publish stays off). */
  readonly initialGate: PanelLanguageGate | null;
  /** Null when the history could not be read. */
  readonly history: readonly LanguageHistoryEntry[] | null;
  readonly csrfToken: string;
  readonly canManage: boolean;
  /** Whether staff can open this panel in a language that is not published on it. */
  readonly previewReady?: boolean;
}) {
  const t = useTranslations('languages');
  const p = useTranslations('languages.panel');
  const errors = useTranslations('languages.error');
  const locale = useLocale();
  // In the admin's zone on the server and in the browser alike.
  const instant = useInstant();
  const router = useRouter();
  const guarded = useGuardedCall();
  const [gate, setGate] = useState(initialGate);
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const checksRef = useRef<HTMLDivElement>(null);
  const [changes, setChanges] = useState(0);
  const name = languageLabel(language, locale);
  const panel = t(`surface.${surface}`);
  const published = gate?.state === 'published';
  const canPublish = canManage && previewReady && gate?.ready === true && !published;

  // A change can take away the button that made it (Publish, Turn off, Take back): the focus then
  // moves to the checks instead of being lost.
  useEffect(() => {
    if (changes > 0 && document.activeElement === document.body) checksRef.current?.focus();
  }, [changes]);

  function show(which: Open) {
    setProblem(null);
    setOpen(which);
  }

  /** Answers whether the read worked, so that Try again can say when it did not. */
  async function readGate(): Promise<boolean> {
    const result = await callApi<PanelLanguageGate>('GET', panelGatePath(language.code, surface));
    if (result.ok) setGate(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    return result.ok;
  }

  /** One change of this panel, with the version the admin saw; the page then reads itself again. */
  async function change(send: (version: number) => Promise<ApiResult<unknown>>, done: string) {
    if (inFlight.current || gate === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await send(gate.version);
      if (result.ok) {
        setOpen(null);
        toast.success(done);
        await readGate();
        setChanges((count) => count + 1);
        router.refresh();
        return;
      }
      if (isStepUpCancelled(result)) return;
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(errors(languageProblemOf(result.failure)));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  /** The panel in this language as staff see it before it is published, in a new tab. */
  async function preview() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const opened = await openPreview(language.code, csrfToken, surface);
      if (opened.ok) return;
      if (opened.failure?.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(
        opened.failure?.code === 'languages.preview-unavailable'
          ? p('preview-unavailable', { panel })
          : errors(opened.failure === null ? 'unknown' : languageProblemOf(opened.failure)),
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const write = (action: string, body: object) => (expectedVersion: number) =>
    callApi<unknown>(
      'POST',
      `${panelPath(language.code, surface)}/${action}`,
      { ...body, expectedVersion },
      csrfToken,
    );
  const seen = gate?.pagesSeen ?? null;

  return (
    <SettingsPage
      title={languageTitle(language, locale)}
      statusBadge={gate === null ? undefined : <LanguageStateBadge state={gate.state} />}
      actions={
        <>
          {previewReady && !published ? (
            <Button variant="secondary" disabled={pending} onClick={() => void preview()}>
              {p('preview')}
            </Button>
          ) : null}
          {published || !canManage ? null : (
            <Button
              softDisabled={!canPublish}
              aria-describedby="panel-language-note"
              onClick={() => {
                if (canPublish) show('publish');
              }}
            >
              {t('page.publish')}
            </Button>
          )}
          {published && canManage ? (
            <Menu
              label={t('page.more')}
              items={[
                {
                  id: 'turn-off',
                  label: t('turn-off.item'),
                  tone: 'critical',
                  onSelect: () => show('turn-off'),
                },
              ]}
            />
          ) : null}
        </>
      }
    >
      <SurfaceTabs code={language.code} active={surface} />
      <SettingsSection title={t('page.ready')}>
        <div className="flex flex-col gap-3 p-5 text-sm">
          <div
            id="panel-language-note"
            ref={checksRef}
            tabIndex={-1}
            className="flex flex-col gap-3 outline-none"
          >
            {previewReady || published ? null : (
              <Banner tone="attention" title={p('no-preview-title')}>
                {p('no-preview', { panel, name })}
              </Banner>
            )}
            {previewReady && !published ? (
              <p className="text-fg-secondary">{p('preview-help', { panel, name })}</p>
            ) : null}
            {gate === null ? null : (
              <p className="text-fg-secondary">
                {t('page.checks-left', { count: gate.checksLeft })}
              </p>
            )}
          </div>
          {gate === null ? (
            <div className="flex flex-col items-start gap-3">
              <Banner tone="attention">{t('gate.unavailable')}</Banner>
              <Button
                variant="secondary"
                loading={reading}
                onClick={() => {
                  setReading(true);
                  void readGate()
                    .then((done) => {
                      if (!done) toast.error(errors('unavailable'));
                    })
                    .finally(() => setReading(false));
                }}
              >
                {t('gate.retry')}
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-start max-sm:block">
                <caption className="sr-only">{t('page.ready')}</caption>
                <thead className="bg-muted text-fg-muted max-sm:hidden">
                  <tr>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.check')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.progress')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('page.status')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      <span className="sr-only">{t('gate.action')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row max-sm:block">
                  {gate.checks.map((check) => (
                    <tr key={check.id} className="max-sm:block max-sm:space-y-1 max-sm:p-4">
                      <td className="px-3 py-3 align-top text-fg max-sm:block max-sm:p-0">
                        {p(`checks.${check.id}`)}
                        <p className="text-fg-muted">{p(`help.${check.id}`, { panel })}</p>
                      </td>
                      <td className="px-3 py-3 align-top text-fg-muted max-sm:block max-sm:p-0">
                        {check.progress === null
                          ? '—'
                          : check.progress.done < check.progress.total
                            ? t('gate.of-left', {
                                done: formatNumber(check.progress.done, locale),
                                total: formatNumber(check.progress.total, locale),
                                left: formatNumber(
                                  check.progress.total - check.progress.done,
                                  locale,
                                ),
                              })
                            : t('gate.of', {
                                done: formatNumber(check.progress.done, locale),
                                total: formatNumber(check.progress.total, locale),
                              })}
                      </td>
                      <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">
                        <Badge tone={check.done ? 'success' : 'neutral'}>
                          {t(check.done ? 'page.done' : 'page.not-done')}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">
                        {check.id !== 'pages-seen' ? (
                          check.done ? null : (
                            <Link
                              href={translationsHref(language.code)}
                              className="font-medium text-link hover:underline"
                            >
                              {t('gate.open-translations')}
                            </Link>
                          )
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            {seen === null ? null : (
                              <span className="text-fg-muted">
                                {p(
                                  seen.byReleaseCheck == null ? 'seen-on' : 'checked-for-release',
                                  {
                                    date: instant(seen.at),
                                  },
                                )}
                              </span>
                            )}
                            {!canManage || published ? null : seen !== null ? (
                              <Button
                                variant="secondary"
                                disabled={pending}
                                onClick={() =>
                                  void change(write('pages-seen', { seen: false }), p('taken-back'))
                                }
                              >
                                {p('take-back')}
                              </Button>
                            ) : previewReady ? (
                              <Button variant="secondary" onClick={() => show('seen')}>
                                {p('confirm-seen')}
                              </Button>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {problem !== null && open === null ? <Banner tone="critical">{problem}</Banner> : null}
        </div>
      </SettingsSection>
      <SettingsSection title={t('history.title')}>
        <div className="p-5">
          {history === null ? (
            <p className="text-sm text-fg-muted">{t('history.failed')}</p>
          ) : (
            <HistoryList entries={history} names={{}} showLanguage={false} />
          )}
        </div>
      </SettingsSection>
      <Dialog
        open={open === 'publish'}
        title={p('publish-title', { name, panel })}
        onClose={() => {
          if (!pending) setOpen(null);
        }}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => setOpen(null)}>
              {t('publish.cancel')}
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                void change(
                  (expectedVersion) =>
                    guarded<unknown>(
                      'POST',
                      `${panelPath(language.code, surface)}/publish`,
                      { expectedVersion },
                      csrfToken,
                    ),
                  t('publish.done'),
                )
              }
            >
              {t('publish.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-fg">
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
          <p>{p('publish-body', { panel })}</p>
          <p className="text-fg-muted">{t('publish.step-up')}</p>
        </div>
      </Dialog>
      <ConfirmAction
        open={open === 'turn-off'}
        level={2}
        title={p('turn-off-title', { name, panel })}
        body={p('turn-off-body', { panel })}
        rowName={language.code}
        reason={{
          label: t('turn-off.reason'),
          help: p('turn-off-reason-help'),
          required: true,
          maxLength: 500,
        }}
        confirmLabel={t('turn-off.confirm')}
        cancelLabel={t('turn-off.cancel')}
        pending={pending}
        error={problem}
        onConfirm={(reason) =>
          void change(write('turn-off', { reason: reason.trim() }), t('turn-off.done'))
        }
        onCancel={() => setOpen(null)}
      />
      <Dialog
        open={open === 'seen'}
        title={p('seen-title', { name, panel })}
        onClose={() => {
          if (!pending) setOpen(null);
        }}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => setOpen(null)}>
              {t('native.cancel')}
            </Button>
            <Button
              loading={pending}
              onClick={() => void change(write('pages-seen', { seen: true }), p('seen-done'))}
            >
              {p('confirm-seen')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-fg">
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
          <p>{p('seen-body', { panel, name })}</p>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
