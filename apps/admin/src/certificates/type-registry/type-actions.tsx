'use client';

import { absoluteTime, Banner, Button, Dialog, relativeTime, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useDiffWords } from './diff-words.ts';
import {
  API_POLICIES,
  API_TYPES,
  REASON_MAX,
  type ActivityOption,
  type DiffEntry,
  type ProposalKind,
  type TypeContent,
  type TypeProposal,
} from './types.ts';
import { OnlyApproverNote } from './only-approver-note.tsx';
import { SelfApproveDialog } from './self-approve-dialog.tsx';
import { useTypeCall } from './use-type-call.ts';

/** Where the page goes after a change, with a notice for what happened. */
const done = (typeId: string, what: string) =>
  window.location.assign(`/certificates/types/${typeId}?done=${what}`);

/** A confirm dialog: Cancel first, the refusal in words, a reload when the type moved on. */
function ConfirmDialog({
  title,
  confirmLabel,
  tone,
  pending,
  reload,
  problem,
  onSubmit,
  onClose,
  children,
}: {
  readonly title: string;
  readonly confirmLabel: string;
  readonly tone: 'primary' | 'destructive-solid';
  readonly pending: boolean;
  readonly reload: boolean;
  readonly problem: string | null;
  readonly onSubmit: () => Promise<void>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations('certificates.types.dialog');
  const formId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  function submit(event: FormEvent) {
    event.preventDefault();
    void onSubmit();
  }
  return (
    <Dialog
      open
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {reload ? (
            <Button type="button" autoFocus onClick={() => window.location.reload()}>
              {t('reload')}
            </Button>
          ) : (
            <Button type="submit" form={formId} variant={tone} loading={pending} disabled={pending}>
              {confirmLabel}
            </Button>
          )}
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div aria-live="polite">
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
        {children}
      </form>
    </Dialog>
  );
}

/**
 * What an admin who may edit types can do on the page of one type: stop new certificates of an
 * active type, or ask for an inactive one to be reactivated (a second admin decides).
 */
export function TypeActions({
  typeId,
  version,
  status,
  name,
  reactivationWaiting,
  csrfToken,
}: {
  readonly typeId: string;
  readonly version: number;
  readonly status: 'active' | 'inactive';
  readonly name: string;
  readonly reactivationWaiting: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('certificates.types.actions');
  const [open, setOpen] = useState<'deactivate' | 'reactivate' | null>(null);
  return (
    <>
      {status === 'active' ? (
        <Button
          variant="destructive"
          className="max-sm:w-full"
          onClick={() => setOpen('deactivate')}
        >
          {t('deactivate')}
        </Button>
      ) : reactivationWaiting ? null : (
        <Button variant="secondary" className="max-sm:w-full" onClick={() => setOpen('reactivate')}>
          {t('reactivate')}
        </Button>
      )}
      {open === 'deactivate' ? (
        <DeactivateDialog
          typeId={typeId}
          version={version}
          name={name}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'reactivate' ? (
        <ReactivateDialog
          typeId={typeId}
          version={version}
          name={name}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}

interface DialogProps {
  readonly typeId: string;
  readonly version: number;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
}

function DeactivateDialog({ typeId, version, name, csrfToken, onClose }: DialogProps) {
  const t = useTranslations('certificates.types.deactivate');
  const tr = useTranslations();
  const call = useTypeCall(csrfToken);

  async function submit() {
    const answer = await call.run<unknown>(`${API_TYPES}/${typeId}/deactivate`, { version });
    if (answer.ok) done(typeId, 'deactivated');
  }

  return (
    <ConfirmDialog
      title={t('title')}
      confirmLabel={t('confirm')}
      tone="destructive-solid"
      pending={call.pending}
      reload={call.problem?.reload === true}
      problem={call.problem === null ? null : tr(call.problem.key)}
      onSubmit={submit}
      onClose={onClose}
    >
      <p>{t('body', { name })}</p>
    </ConfirmDialog>
  );
}

function ReactivateDialog({ typeId, version, name, csrfToken, onClose }: DialogProps) {
  const t = useTranslations('certificates.types.reactivate');
  const tr = useTranslations();
  const call = useTypeCall(csrfToken);
  const [reason, setReason] = useState('');
  const why = reason.trim();
  const error = why.length > REASON_MAX ? t('reason-long', { max: REASON_MAX }) : undefined;

  async function submit() {
    if (error !== undefined) return;
    const answer = await call.run<unknown>(`${API_TYPES}/${typeId}/reactivation`, {
      version,
      ...(why === '' ? {} : { reason: why }),
    });
    if (answer.ok) done(typeId, 'reactivation-asked');
  }

  return (
    <ConfirmDialog
      title={t('title')}
      confirmLabel={t('confirm')}
      tone="primary"
      pending={call.pending}
      reload={call.problem?.reload === true}
      problem={call.problem === null ? null : tr(call.problem.key)}
      onSubmit={submit}
      onClose={onClose}
    >
      <Banner tone="attention">{t('note', { name })}</Banner>
      <TextAreaField
        label={t('reason')}
        optionalLabel={t('optional')}
        rows={3}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        help={t('reason-help', { max: REASON_MAX })}
        error={error}
      />
    </ConfirmDialog>
  );
}

type Answer = 'approve' | 'reject' | 'withdraw';

const SETTING_LABELS: Readonly<Record<string, string>> = {
  verificationMode: 'mode',
  requiresIssuerRegistry: 'needs-issuer',
  requiresDocument: 'needs-document',
  requiresExpiry: 'needs-expiry',
  defaultBasis: 'default-basis',
  autoApproveSelfDeclaration: 'auto-approve',
  badgeIconKey: 'icon',
};

/** A value of the diff: a switch in words, a known code in words, anything else as the text it is. */
function Value({
  path,
  value,
}: {
  readonly path: string;
  readonly value: string | boolean | null;
}) {
  const t = useTranslations('certificates.types.proposal');
  const basis = useTranslations('certificates.types.basis');
  const mode = useTranslations('certificates.types.mode');
  if (value === null) return <span className="text-fg-muted">{t('empty')}</span>;
  if (typeof value === 'boolean') return <>{t(value ? 'on' : 'off')}</>;
  const words =
    path === 'defaultBasis' || path.startsWith('row:')
      ? basis
      : path === 'verificationMode'
        ? mode
        : null;
  return (
    <span className="wrap-anywhere">
      {words?.has(value as never) === true ? words(value as never) : value}
    </span>
  );
}

function DiffList({
  diff,
  rowNames,
  content,
  activities,
}: {
  readonly diff: readonly DiffEntry[];
  /** Names for `row:` paths (a category or a handling), when the page knows them. */
  readonly rowNames?: Readonly<Record<string, string>> | undefined;
  readonly content: TypeContent | undefined;
  readonly activities: readonly ActivityOption[] | null;
}) {
  const t = useTranslations('certificates.types.proposal');
  const detail = useTranslations('certificates.types.detail');
  const words = useDiffWords(diff, content, activities);
  const label = (path: string) => {
    const known = Object.hasOwn(SETTING_LABELS, path) ? SETTING_LABELS[path] : undefined;
    if (known !== undefined) return detail(known as never);
    if (!path.startsWith('row:')) return words.label(path) ?? path;
    const name =
      rowNames !== undefined && Object.hasOwn(rowNames, path) ? rowNames[path] : undefined;
    return name ?? t('policy-row');
  };
  if (diff.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {diff.map((entry) => (
        <li key={entry.path} className="rounded-md border border-line p-2">
          <p className="font-medium wrap-anywhere">{label(entry.path)}</p>
          <p>
            <span className="text-fg-muted">{t('before')}: </span>
            <Value path={entry.path} value={words.value(entry.path, entry.before)} />
          </p>
          <p>
            <span className="text-fg-muted">{t('after')}: </span>
            <Value path={entry.path} value={words.value(entry.path, entry.after)} />
          </p>
          {entry.relaxes ? <p className="text-fg-muted">{t('relaxes')}</p> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * A change that waits for a second admin: a type revision that relaxes a setting, or a
 * reactivation. Which answers are open comes from the API (`actions`); each is confirmed in a
 * dialog. A reactivation the proposer may approve alone (`selfApproval`) has a dialog of its own.
 * Text from an admin (the reason) is shown as plain text.
 */
export function TypeProposalCard({
  typeId,
  kind,
  proposal,
  csrfToken,
  rowNames,
  content,
  activities = null,
  name = '',
  noActiveIssuer = false,
  onlyApprover = false,
  canOpenRule = false,
}: {
  readonly typeId: string;
  readonly kind: ProposalKind;
  readonly proposal: TypeProposal;
  readonly csrfToken: string;
  /** For a policy: the names of its rows by `row:` path. */
  readonly rowNames?: Readonly<Record<string, string>> | undefined;
  /** For a type revision: the published content and the activities, to name what the lines are about. */
  readonly content?: TypeContent;
  readonly activities?: readonly ActivityOption[] | null;
  /** The type's name, for the activation dialog of a reactivation. */
  readonly name?: string;
  /** For a reactivation: the type needs an issuer from the registry and none is active. */
  readonly noActiveIssuer?: boolean;
  /** No other admin may approve certificate types. */
  readonly onlyApprover?: boolean;
  /** The admin may open Settings, Approval rules. */
  readonly canOpenRule?: boolean;
}) {
  const t = useTranslations('certificates.types.proposal');
  const td = useTranslations('certificates.types.dialog');
  const tr = useTranslations();
  const locale = useLocale();
  const call = useTypeCall(csrfToken);
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<Answer | null>(null);
  const [activating, setActivating] = useState(false);

  async function answer(which: Answer) {
    const path =
      which === 'approve'
        ? `${kind === 'reactivation' ? 'reactivations' : 'relaxations'}/${proposal.id}/approve`
        : `proposals/${proposal.id}/${which}`;
    const base = kind === 'policy' ? API_POLICIES : API_TYPES;
    const result = await call.run<unknown>(`${base}/${typeId}/${path}`, {
      version: proposal.version,
    });
    if (result.ok) {
      const what = which === 'approve' ? 'approved' : which === 'reject' ? 'rejected' : 'withdrawn';
      if (kind === 'policy')
        window.location.assign(`/certificates/types/${typeId}/policy?done=${what}`);
      else done(typeId, what);
    }
  }

  const { approve, reject, withdraw } = proposal.actions;
  const buttons: readonly [Answer, boolean, 'primary' | 'secondary' | 'destructive'][] = [
    ['approve', approve.allowed, 'primary'],
    ['reject', reject.allowed, 'destructive'],
    ['withdraw', withdraw.allowed, 'destructive'],
  ];
  const open = buttons.filter(([, allowed]) => allowed);
  // Only a new type or a reactivation is ever approved by its proposer; the API says when.
  const alone =
    kind === 'reactivation' && approve.allowed && (proposal.selfApproval ?? null) !== null;
  const stuck =
    kind === 'reactivation' &&
    onlyApprover &&
    approve.code === 'review.second-admin-required' &&
    withdraw.allowed;
  const note = approve.allowed
    ? alone
      ? t('own-self')
      : null
    : withdraw.allowed
      ? t('second-admin')
      : open.length === 0
        ? t('no-actions')
        : null;
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <h3 id={titleId} className="text-base font-semibold">
        {t(alone ? 'title.reactivation-self' : `title.${kind}`)}
      </h3>
      <p>
        <span className="text-fg-muted">{t('sent')}: </span>
        {/* UTC, as every other time on the type pages. */}
        <time
          // Rendered on the server and again in the browser: the text uses a fixed clock so both agree;
          // "how long ago" depends on the moment it is worked out, so the hint may differ.
          suppressHydrationWarning
          dateTime={proposal.proposedAt}
          title={relativeTime(proposal.proposedAt, locale)}
          className="whitespace-nowrap"
        >
          {`${absoluteTime(proposal.proposedAt, locale, 'UTC') || '-'} UTC`}
        </time>
      </p>
      {proposal.reason?.state === 'given' && proposal.reason.text !== undefined ? (
        <p className="wrap-anywhere">
          <span className="text-fg-muted">{t('reason')}: </span>
          {proposal.reason.text}
        </p>
      ) : proposal.reason?.state === 'erased' ? (
        <p className="text-fg-muted">{t('reason-erased')}</p>
      ) : null}
      <DiffList
        diff={proposal.diff}
        rowNames={rowNames}
        content={content}
        activities={activities}
      />
      {stuck ? <OnlyApproverNote canOpenRule={canOpenRule} /> : null}
      {note === null ? null : <p className="text-fg-muted">{note}</p>}
      <div className="flex flex-wrap gap-2">
        {open.map(([which, , variant]) => (
          <Button
            key={which}
            variant={variant}
            className="max-sm:w-full"
            onClick={() => (alone && which === 'approve' ? setActivating(true) : setAsking(which))}
          >
            {t(alone && which === 'approve' ? 'activate' : which)}
          </Button>
        ))}
      </div>
      {activating ? (
        <SelfApproveDialog
          typeId={typeId}
          kind="reactivation"
          proposal={proposal}
          name={name}
          noActiveIssuer={noActiveIssuer}
          csrfToken={csrfToken}
          onClose={() => setActivating(false)}
        />
      ) : null}
      {asking === null ? null : (
        <Dialog
          open
          title={t(`confirm.${asking}.title`)}
          onClose={() => {
            if (!call.pending) setAsking(null);
          }}
          initialFocus={cancel}
          actions={
            <>
              <Button
                ref={cancel}
                variant="secondary"
                disabled={call.pending}
                onClick={() => setAsking(null)}
              >
                {t('cancel')}
              </Button>
              {call.problem?.reload === true ? (
                <Button autoFocus onClick={() => window.location.reload()}>
                  {t('reload')}
                </Button>
              ) : (
                <Button
                  variant={asking === 'approve' ? 'primary' : 'destructive-solid'}
                  loading={call.pending}
                  disabled={call.pending}
                  onClick={() => void answer(asking)}
                >
                  {t(`confirm.${asking}.button`)}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div aria-live="polite">
              {call.problem === null ? null : (
                <Banner tone="critical">{tr(call.problem.key)}</Banner>
              )}
            </div>
            <p>{t(`confirm.${asking}.body.${kind}`)}</p>
            {kind === 'reactivation' && asking === 'approve' && noActiveIssuer ? (
              <Banner tone="attention">{td('no-issuer')}</Banner>
            ) : null}
          </div>
        </Dialog>
      )}
    </section>
  );
}
