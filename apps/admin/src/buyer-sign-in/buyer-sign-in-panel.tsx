'use client';

import {
  Badge,
  Banner,
  SaveBar,
  SettingRow,
  SettingSwitch,
  SettingsPage,
  SettingsSection,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { connectionHref } from '../connections/types.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { signInMethodsProblemOf } from './errors.ts';
import {
  savedSettingsOf,
  SIGN_IN_METHODS,
  SIGN_IN_METHODS_PATH,
  signInMethodsOf,
  type SignInMethod,
  type SignInMethodRow,
} from './types.ts';

const P = 'buyer-sign-in';
type Rows = readonly SignInMethodRow[];
type Draft = Readonly<Record<SignInMethod, boolean>>;

const rowOf = (rows: Rows, method: SignInMethod): SignInMethodRow =>
  rows.find((row) => row.method === method)!;
const toDraft = (rows: Rows): Draft =>
  Object.fromEntries(SIGN_IN_METHODS.map((method) => [method, rowOf(rows, method).on])) as Draft;
/** Changes with each switch's own version; the sum only tells the form that one moved. */
const versionOf = (rows: Rows) => rows.reduce((sum, row) => sum + row.version, 0);

async function reload(): Promise<Rows | null> {
  const fresh = await callApi<unknown>('GET', SIGN_IN_METHODS_PATH);
  return fresh.ok ? signInMethodsOf(fresh.body) : null;
}

/**
 * Settings › Buyer accounts › Buyer sign-in: which sign-in providers the buyer site offers, one
 * switch each, with whether the server is set up for it. Email has no switch: it is every buyer's
 * way in, also of one who joined with a provider that is off now. A save asks for a fresh two-step
 * code (`settings.sign-in-methods.change`) and sends each changed switch with the version seen.
 */
export function BuyerSignInPanel({
  initial,
  canManage,
  canSeeConnections,
  csrfToken,
}: {
  readonly initial: Rows;
  readonly canManage: boolean;
  /** Whether this admin may open the Connections page, where the keys are. */
  readonly canSeeConnections: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<string | null>(null);
  const shown = (on: boolean) => t(`${P}.state.${on ? 'on' : 'off'}`);

  const form = useSettingsForm<Rows, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] =>
      SIGN_IN_METHODS.filter((method) => draft[method] !== rowOf(saved, method).on).map(
        (method) => ({
          key: method,
          label: t(`${P}.${method}.label`),
          saved: shown(rowOf(saved, method).on),
          yours: shown(draft[method]),
        }),
      ),
  });
  const count = form.changes.length;

  function discard() {
    form.discard();
    setProblem(null);
  }

  async function save() {
    setProblem(null);
    const result = await form.run(async (): Promise<SaveResult<Rows>> => {
      const latest = form.theirs ?? form.saved;
      const changes = latest
        .filter((row) => form.draft[row.method] !== row.on)
        .map((row) => ({
          code: row.code,
          value: form.draft[row.method] ? 'on' : 'off',
          expectedVersion: row.version,
        }));
      const answer = await guarded<unknown>('PUT', SIGN_IN_METHODS_PATH, { changes }, csrfToken);
      if (answer.ok) {
        const changed = savedSettingsOf(answer.body);
        return {
          status: 'saved',
          saved: latest.map((row) => ({ ...row, ...changed?.get(row.code) })),
        };
      }
      if (isStepUpCancelled(answer)) return { status: 'failed' };
      const failed = signInMethodsProblemOf(answer.failure);
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (failed === 'conflict') return { status: 'conflict' };
      else setProblem(failed);
      return { status: 'failed' };
    });
    if (result.status === 'saved') toast.success(t(`${P}.saved`));
    else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const methodRow = (row: SignInMethodRow) => {
    const on = form.draft[row.method];
    const setup = row.ready === null ? 'unknown' : row.ready ? 'ready' : 'missing';
    // What buyers see needs both the switch and the server's setup: say when the setup is missing.
    const about = t(`${P}.${row.method}.help`);
    const help =
      setup === 'missing'
        ? `${about} ${t(`${P}.${row.method}.missing`)}`
        : setup === 'unknown'
          ? `${about} ${t(`${P}.setup-unknown`)}`
          : about;
    return (
      <SettingRow
        key={row.method}
        settingId={row.code}
        label={t(`${P}.${row.method}.label`)}
        help={help}
        changed={on !== rowOf(form.saved, row.method).on}
        disabled={!canManage}
      >
        <span className="flex flex-wrap items-center gap-3">
          <SettingSwitch
            name={row.code}
            onText={shown(true)}
            offText={shown(false)}
            checked={on}
            onCheckedChange={(checked) =>
              form.setDraft((current) => ({ ...current, [row.method]: checked }))
            }
          />
          <Badge
            tone={setup === 'ready' ? 'success' : setup === 'missing' ? 'attention' : 'neutral'}
          >
            {t(`${P}.setup.${setup}`)}
          </Badge>
          {canSeeConnections ? (
            <a
              className="text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
              href={connectionHref(`${row.method}-sign-in`)}
              aria-label={`${t(`${P}.open-connection`)}: ${t(`${P}.${row.method}.label`)}`}
            >
              {t(`${P}.open-connection`)}
            </a>
          ) : null}
        </span>
      </SettingRow>
    );
  };

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: versionOf(form.saved) === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canManage ? () => void save() : undefined}
      dirty={canManage && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canManage ? (
          <SaveBar
            {...chrome.saveBar({ count, errorCount: 0, saving: form.saving, onDiscard: discard })}
          />
        ) : null
      }
    >
      <SettingsSection title={t(`${P}.section.email`)} description={t(`${P}.email-intro`)}>
        <SettingRow plain label={t(`${P}.email.label`)} help={t(`${P}.email.help`)}>
          <span className="text-sm">{t(`${P}.email.always`)}</span>
        </SettingRow>
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.providers`)} description={t(`${P}.providers-intro`)}>
        {form.saved.map(methodRow)}
      </SettingsSection>
    </SettingsPage>
  );
}
