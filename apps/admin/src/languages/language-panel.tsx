'use client';

import {
  Banner,
  Button,
  CheckboxRow,
  ConfirmAction,
  Dialog,
  Menu,
  SettingsPage,
  SettingsSection,
  toast,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { languageProblemOf } from './errors.ts';
import { FixedTextsSection } from './fixed-texts-section.tsx';
import { GateChecklist } from './gate-checklist.tsx';
import { HistoryList } from './history-list.tsx';
import { LegalSignOffDialog } from './legal-sign-off-dialog.tsx';
import { openPreview } from './open-preview.ts';
import { LanguageStateBadge } from './state-badge.tsx';
import { SurfaceTabs } from './surface-tabs.tsx';
import {
  canPreview,
  gatePath,
  hasPanels,
  LANGUAGES_HREF,
  nativeReviewPath,
  turnOffImpactPath,
  type FixedTextFlags,
  type LanguageGate,
  languagePath,
  languageTitle,
  type LanguageChange,
  type LanguageHistoryEntry,
  type MarketLanguage,
} from './types.ts';

/**
 * Settings › Languages › one language on the site and in its emails: its state, the publish checklist
 * and its history. The panels have pages of their own (`PanelLanguagePanel`).
 */
export function LanguagePanel({
  initial,
  initialGate = null,
  fixedTexts,
  history,
  csrfToken,
  canManage,
  canSignNative = false,
}: {
  readonly initial: MarketLanguage;
  /** Null for the default language, or when the gate could not be read (Publish stays off). */
  readonly initialGate?: LanguageGate | null;
  /** The fixed-list names that need human review; null when unreadable, absent for no section. */
  readonly fixedTexts?: FixedTextFlags | null;
  readonly history: readonly LanguageHistoryEntry[];
  readonly csrfToken: string;
  readonly canManage: boolean;
  /** `languages.translation.approve`: may sign the native reviewer's check. */
  readonly canSignNative?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('languages');
  const errors = useTranslations('languages.error');
  const router = useRouter();
  const guarded = useGuardedCall();
  const [language] = useState(initial);
  const [gate, setGate] = useState(initialGate);
  const [readingGate, setReadingGate] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [withoutReview, setWithoutReview] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  // The Turn off impact: undefined while it is read, null when it could not be counted.
  const [impact, setImpact] = useState<number | null | undefined>(undefined);
  const [signingNative, setSigningNative] = useState(false);
  // The English of the legal pages a sign-off is being added for; null: the dialog is closed.
  const [signing, setSigning] = useState<string | null>(null);
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const title = languageTitle(language, locale);
  const checksLeft = language.isDefault ? 0 : (gate?.checksLeft ?? 5);
  const canRemove = canManage && language.state === 'draft' && !language.everPublished;
  const canTurnOff = canManage && language.state === 'published';
  const publishable = language.state === 'draft' || language.state === 'turned-off';
  // Nobody who speaks the language signed it: the admin may publish, and says that they know.
  const unsigned = gate !== null && gate.nativeReview === null;
  // The native reviewer may not publish the language they signed (four eyes; the server refuses).
  const signedByYou = gate?.nativeReview?.byYou === true;
  const canPublish = canManage && publishable && gate?.ready === true && !signedByYou;
  const publishNote =
    !publishable || !canManage
      ? null
      : signedByYou
        ? t('publish.by-reviewer')
        : t('page.checks-left', { count: checksLeft });

  /** Reads the gate again (after a sign-off, or Try again); a failed read keeps what is shown. */
  async function refreshGate() {
    const result = await callApi<LanguageGate>('GET', gatePath(language.code));
    if (result.ok) setGate(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
  }

  /** A failed write: back to sign-in on 401, otherwise the message for the dialog. */
  function failureMessage(failure: ApiFailure): string | null {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return null;
    }
    return errors(languageProblemOf(failure));
  }

  /**
   * Publish (design 5.3): a summary, then the two-step code the server asks for (the shared
   * step-up dialog, no sign-out). The server checks the gate again and spends no code when it is
   * not ready.
   */
  async function publish() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setDialogProblem(null);
    try {
      const result = await guarded<LanguageChange>(
        'POST',
        `${languagePath(language.code)}/publish`,
        {
          expectedVersion: language.version,
          ...(unsigned ? { withoutNativeReview: withoutReview } : {}),
        },
        csrfToken,
      );
      if (result.ok) {
        setPublishing(false);
        toast.success(t('publish.done'));
        router.refresh();
        return;
      }
      if (isStepUpCancelled(result)) return;
      setDialogProblem(failureMessage(result.failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  /** How many buyers keep the language (design 5.3 impact line); never blocks Turn off. */
  async function readImpact() {
    const result = await callApi<{ buyers: number | null }>(
      'GET',
      turnOffImpactPath(language.code),
    );
    setImpact(result.ok ? result.body.buyers : null);
  }

  /** Turn off (design 5.3): a reason, then confirm; no code. Its buyers see the default language. */
  async function turnOff(reason: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setDialogProblem(null);
    try {
      const result = await callApi<LanguageChange>(
        'POST',
        `${languagePath(language.code)}/turn-off`,
        { expectedVersion: language.version, reason: reason.trim() },
        csrfToken,
      );
      if (result.ok) {
        setTurningOff(false);
        toast.success(t('turn-off.done'));
        router.refresh();
        return;
      }
      setDialogProblem(failureMessage(result.failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  /** The native reviewer's one-time sign-off (before or after the language is published). */
  async function signNative() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setDialogProblem(null);
    try {
      const result = await callApi<{ signedAt: string }>(
        'POST',
        nativeReviewPath(language.code),
        {},
        csrfToken,
      );
      if (result.ok) {
        setSigningNative(false);
        toast.success(t('native.done'));
        await refreshGate();
        return;
      }
      setDialogProblem(failureMessage(result.failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  /** "Preview on site": the buyer site in this language, in a new tab. */
  async function preview() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const opened = await openPreview(language.code, csrfToken);
      if (opened.ok) return;
      if (opened.failure?.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(errors(opened.failure === null ? 'unknown' : languageProblemOf(opened.failure)));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  async function remove() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await callApi<LanguageChange>(
        'POST',
        `${languagePath(language.code)}/remove`,
        { expectedVersion: language.version },
        csrfToken,
      );
      if (result.ok) {
        toast.success(t('remove.done'));
        router.push(LANGUAGES_HREF);
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      // Shown on a panel, now or before: a reload would not help, so the general text does not fit.
      setProblem(
        errors(
          result.failure.code === 'languages.state-invalid'
            ? 'remove-refused'
            : languageProblemOf(result.failure),
        ),
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <SettingsPage
      title={title}
      statusBadge={<LanguageStateBadge state={language.state} />}
      actions={
        language.isDefault ? null : (
          <>
            {canPreview(language) ? (
              <Button variant="secondary" disabled={pending} onClick={() => void preview()}>
                {t('page.preview')}
              </Button>
            ) : null}
            {publishable ? (
              <Button
                softDisabled={!canPublish}
                aria-describedby="language-checks-left"
                onClick={() => {
                  if (!canPublish) return;
                  setDialogProblem(null);
                  setWithoutReview(false);
                  setPublishing(true);
                }}
              >
                {t('page.publish')}
              </Button>
            ) : null}
            {canRemove || canTurnOff ? (
              <Menu
                label={t('page.more')}
                items={[
                  ...(canTurnOff
                    ? [
                        {
                          id: 'turn-off',
                          label: t('turn-off.item'),
                          tone: 'critical' as const,
                          onSelect: () => {
                            setDialogProblem(null);
                            setImpact(undefined);
                            setTurningOff(true);
                            void readImpact();
                          },
                        },
                      ]
                    : []),
                  ...(canRemove
                    ? [
                        {
                          id: 'remove',
                          label: t('remove.item'),
                          tone: 'critical' as const,
                          onSelect: () => setRemoving(true),
                        },
                      ]
                    : []),
                ]}
              />
            ) : null}
          </>
        )
      }
    >
      {hasPanels(language) ? <SurfaceTabs code={language.code} active="site" /> : null}
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      {language.isDefault ? (
        <SettingsSection title={t('page.default-title')}>
          <p className="p-5 text-sm text-fg-secondary">{t('page.default-body')}</p>
        </SettingsSection>
      ) : (
        <SettingsSection title={t('page.ready')}>
          <div className="p-5">
            <p id="language-checks-left" className="mb-3 text-sm text-fg-secondary">
              {publishNote ?? t('page.checks-left', { count: checksLeft })}
            </p>
            {gate === null ? (
              <div className="flex flex-col items-start gap-3">
                <Banner tone="attention">{t('gate.unavailable')}</Banner>
                <Button
                  variant="secondary"
                  loading={readingGate}
                  onClick={() => {
                    setReadingGate(true);
                    void refreshGate().finally(() => setReadingGate(false));
                  }}
                >
                  {t('gate.retry')}
                </Button>
              </div>
            ) : (
              <GateChecklist
                gate={gate}
                canManage={canManage}
                canSignNative={canSignNative}
                onAddSignOff={setSigning}
                onSignNative={() => {
                  setDialogProblem(null);
                  setSigningNative(true);
                }}
              />
            )}
          </div>
        </SettingsSection>
      )}
      {language.isDefault || fixedTexts === undefined ? null : (
        <FixedTextsSection
          language={language.code}
          initial={fixedTexts}
          csrfToken={csrfToken}
          canReview={canSignNative}
        />
      )}
      <SettingsSection title={t('history.title')}>
        <div className="p-5">
          <HistoryList entries={history} names={{}} showLanguage={false} />
        </div>
      </SettingsSection>
      <ConfirmAction
        open={removing}
        level={2}
        title={t('remove.title', { name: languageLabel(language, locale) })}
        body={t('remove.body')}
        rowName={language.code}
        confirmLabel={t('remove.confirm')}
        cancelLabel={t('remove.cancel')}
        pending={pending}
        error={problem}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(false)}
      />
      <Dialog
        open={publishing}
        title={t('publish.title', { name: title })}
        onClose={() => {
          if (!pending) setPublishing(false);
        }}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => setPublishing(false)}>
              {t('publish.cancel')}
            </Button>
            <Button
              loading={pending}
              disabled={unsigned && !withoutReview}
              onClick={() => void publish()}
            >
              {t('publish.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm text-fg">
          {dialogProblem === null ? null : <Banner tone="critical">{dialogProblem}</Banner>}
          <p>{t('publish.body')}</p>
          {unsigned ? (
            <>
              <Banner tone="attention">{t('publish.unsigned')}</Banner>
              <CheckboxRow
                label={t('publish.unsigned-confirm')}
                checked={withoutReview}
                disabled={pending}
                onChange={(event) => setWithoutReview(event.target.checked)}
              />
            </>
          ) : null}
          <p className="text-fg-muted">{t('publish.step-up')}</p>
        </div>
      </Dialog>
      <ConfirmAction
        open={turningOff}
        level={2}
        title={t('turn-off.title', { name: title })}
        body={
          <>
            <span className="block">{t('turn-off.body')}</span>
            <span className="mt-2 block font-medium" role="status">
              {impact === undefined
                ? t('turn-off.impact-loading')
                : impact === null
                  ? t('turn-off.impact-unknown')
                  : t('turn-off.impact', { count: impact })}
            </span>
          </>
        }
        rowName={language.code}
        reason={{
          label: t('turn-off.reason'),
          help: t('turn-off.reason-help'),
          required: true,
          maxLength: 500,
        }}
        confirmLabel={t('turn-off.confirm')}
        cancelLabel={t('turn-off.cancel')}
        pending={pending}
        error={dialogProblem}
        onConfirm={(reason) => void turnOff(reason)}
        onCancel={() => setTurningOff(false)}
      />
      <ConfirmAction
        open={signingNative}
        level={2}
        title={t('native.title', { name: title })}
        body={t('native.body')}
        rowName={language.code}
        confirmLabel={t('native.confirm')}
        cancelLabel={t('native.cancel')}
        pending={pending}
        error={dialogProblem}
        onConfirm={() => void signNative()}
        onCancel={() => setSigningNative(false)}
      />
      <LegalSignOffDialog
        legalVersion={signing}
        csrfToken={csrfToken}
        onClose={(outdated) => {
          setSigning(null);
          if (outdated) void refreshGate();
        }}
        onSigned={() => {
          setSigning(null);
          toast.success(t('sign-off.done'));
          void refreshGate();
        }}
      />
    </SettingsPage>
  );
}
