'use client';

import { absoluteTime, Banner, Button, Dialog, relativeTime } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { ImpactLine, useImpactCount } from './impact-count.tsx';
import { OnlyApproverNote } from './only-approver-note.tsx';
import { SelfApproveDialog } from './self-approve-dialog.tsx';
import { API_TYPES, typeIssuersPath, type TypeContent, type TypeProposal } from './types.ts';
import { useTypeCall } from './use-type-call.ts';

type Answer = 'approve' | 'reject' | 'withdraw';

/** The server's code for "approve is closed because nobody else could": shown as its own message. */
const NO_OTHER_ADMIN = 'review.no-other-admin';

/**
 * A proposed new type: who proposed it and why, the count of texts its claim terms will match, and
 * what this admin may do. The proposer may withdraw and change it but not approve or reject; any
 * other admin with the edit permission may approve or reject. While the Market's rule lets one admin
 * decide (`selfApproval`), the proposer activates it in a dialog of its own. The server decides again
 * on each call.
 */
export function TypeCreationCard({
  typeId,
  proposal,
  content,
  code,
  name,
  accountId,
  canEdit,
  noActiveIssuer,
  canViewIssuers,
  onlyApprover,
  canOpenRule,
  csrfToken,
}: {
  readonly typeId: string;
  readonly proposal: TypeProposal;
  readonly content: TypeContent;
  readonly code: string;
  readonly name: string;
  readonly accountId: string;
  readonly canEdit: boolean;
  /** The type needs an issuer from the registry and none of its issuers is active. */
  readonly noActiveIssuer: boolean;
  /** The admin may open the issuers page. */
  readonly canViewIssuers: boolean;
  /** No other admin may approve certificate types. */
  readonly onlyApprover: boolean;
  /** The admin may open Settings, Approval rules. */
  readonly canOpenRule: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('certificates.types.creation');
  const td = useTranslations('certificates.types.dialog');
  const tr = useTranslations();
  const locale = useLocale();
  const call = useTypeCall(csrfToken);
  const cancel = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<Answer | null>(null);
  const [activating, setActivating] = useState(false);
  const { approve, reject, withdraw } = proposal.actions;
  const alone = approve.allowed && (proposal.selfApproval ?? null) !== null;
  const proposer =
    alone ||
    proposal.proposer?.accountId === accountId ||
    approve.code === 'review.second-admin-required';
  const termsByLocale = Object.fromEntries(
    Object.entries(content.locales ?? {}).map(([name, text]) => [name, text.claimTerms ?? []]),
  );
  const impact = useImpactCount(csrfToken, code, termsByLocale);

  async function answer(which: Answer) {
    const path =
      which === 'approve'
        ? `creations/${proposal.id}/approve`
        : `proposals/${proposal.id}/${which}`;
    const result = await call.run<unknown>(`${API_TYPES}/${typeId}/${path}`, {
      version: proposal.version,
    });
    if (result.ok) {
      const what =
        which === 'approve'
          ? 'type-approved'
          : which === 'reject'
            ? 'type-rejected'
            : 'type-withdrawn';
      window.location.assign(`/certificates/types/${typeId}?done=${what}`);
    }
  }

  const reason =
    proposal.reason?.state === 'given' && proposal.reason.text !== undefined
      ? proposal.reason.text
      : null;
  const mayWithdraw = canEdit && (withdraw.allowed || proposer);
  const mayAnswer = canEdit && !proposer;
  const stuck = proposer && !approve.allowed && (onlyApprover || approve.code === NO_OTHER_ADMIN);
  return (
    <section
      aria-labelledby="creation-title"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <h3 id="creation-title" className="text-base font-semibold">
        {t(alone ? 'waiting-self' : 'waiting')}
      </h3>
      <p className="text-sm">{t('hidden')}</p>
      <p className="text-sm wrap-anywhere">
        {proposer ? t('proposed-by-you') : t('proposed-by-other')} {t('on')}{' '}
        {/* UTC, as every other time on the type pages. */}
        <time
          // Rendered on the server and again in the browser: the text uses a fixed clock so both agree;
          // "how long ago" depends on the moment it is worked out, so the hint may differ.
          suppressHydrationWarning
          dateTime={proposal.proposedAt}
          title={relativeTime(proposal.proposedAt, locale)}
          className="whitespace-nowrap"
        >
          {t('utc', { time: absoluteTime(proposal.proposedAt, locale, 'UTC') || '-' })}
        </time>
        {reason === null ? null : (
          <>
            {' · '}
            {t('reason')}: &ldquo;<span dir="auto">{reason}</span>&rdquo;
          </>
        )}
      </p>
      <ImpactLine state={impact} context="view" />
      {noActiveIssuer ? (
        <Banner tone="attention">
          {t('no-issuer')}{' '}
          {canViewIssuers ? (
            <a className="font-medium underline" href={typeIssuersPath(typeId)}>
              {t('add-issuer')}
            </a>
          ) : null}
        </Banner>
      ) : null}
      {stuck ? <OnlyApproverNote canOpenRule={canOpenRule} /> : null}
      {canEdit ? (
        <>
          {proposer ? (
            <p id="creation-own" className="text-sm text-fg-muted">
              {t(alone ? 'own-self' : 'own')}
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              className="max-sm:w-full"
              disabled={!alone && (!mayAnswer || !approve.allowed)}
              aria-describedby={proposer ? 'creation-own' : undefined}
              onClick={() => (alone ? setActivating(true) : setAsking('approve'))}
            >
              {t(alone ? 'activate' : 'approve')}
            </Button>
            {alone ? null : (
              <Button
                variant="destructive"
                className="max-sm:w-full"
                disabled={!mayAnswer || !reject.allowed}
                aria-describedby={proposer ? 'creation-own' : undefined}
                onClick={() => setAsking('reject')}
              >
                {t('reject')}
              </Button>
            )}
            {mayWithdraw ? (
              <Button
                variant="destructive"
                className="max-sm:w-full"
                onClick={() => setAsking('withdraw')}
              >
                {t('withdraw')}
              </Button>
            ) : null}
            {proposer ? (
              <a
                className="inline-flex min-h-(--mp-size-control) items-center justify-center font-medium text-link underline"
                href={`/certificates/types/${typeId}/edit`}
              >
                {t('change')}
              </a>
            ) : null}
          </div>
        </>
      ) : null}
      {activating ? (
        <SelfApproveDialog
          typeId={typeId}
          kind="creation"
          proposal={proposal}
          name={name}
          words={{ terms: [...new Set(Object.values(termsByLocale).flat())], impact }}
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
            <p>{t(`confirm.${asking}.body`)}</p>
            {asking === 'approve' && noActiveIssuer ? (
              <Banner tone="attention">{td('no-issuer')}</Banner>
            ) : null}
          </div>
        </Dialog>
      )}
    </section>
  );
}
