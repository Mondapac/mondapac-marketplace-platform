'use client';

import { Badge, Banner, Button, ConfirmAction, Dialog, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { blockedText, isOutdated } from './errors.ts';
import { waitsForCount } from './buying-gate-impact.tsx';
import { LawRuleReview, useDayText } from './law-rule-review.tsx';
import { useRuleWords } from './law-rules.ts';
import {
  LAW_RULE_APPROVE_ACTION,
  LAW_RULE_PROPOSALS_PATH,
  LAW_RULES_PREVIEW_PATH,
  type LawRulePreview,
  type LawRuleProposal,
  type LawRules,
} from './law-rules-types.ts';
import { startInMarket } from './rates.ts';
import { useTaxCall } from './use-tax-call.ts';

const WAITING_ID = 'law-rules-that-wait';
const actionPath = (id: string, action: 'approve' | 'withdraw') =>
  `${LAW_RULE_PROPOSALS_PATH}/${encodeURIComponent(id)}/${action}`;

/** What a proposal asks for, in one line, and its values. */
function useProposalWords(page: LawRules) {
  const t = useTranslations('law-rules');
  const locale = useLocale();
  const { lines } = useRuleWords(page.currency);
  const versionOf = ({ versionId }: LawRuleProposal) =>
    page.versions.find(({ id }) => id === versionId);
  return {
    titleOf: (proposal: LawRuleProposal) =>
      t(`waiting.${proposal.kind}`, {
        name: t(`rule.${proposal.rule}.${proposal.kind === 'release' ? 'records' : 'name'}`),
      }),
    /** The values that would apply, or the ones that would never start. */
    linesOf: (proposal: LawRuleProposal): readonly string[] => {
      const values = proposal.values ?? versionOf(proposal)?.values ?? null;
      const fields = page.rules.find(({ rule }) => rule === proposal.rule)?.fields ?? [];
      return values === null ? [] : lines(fields, values);
    },
    cancelledStart: (proposal: LawRuleProposal) => {
      const version = versionOf(proposal);
      return version === undefined ? null : startInMarket(version.startsAt, locale, page.timeZone);
    },
  };
}

/** What waits for a second admin: nothing changes until another one approves it. */
export function LawRuleProposals({
  page,
  canManage,
  onOpen,
}: {
  readonly page: LawRules;
  readonly canManage: boolean;
  readonly onOpen: (kind: 'approve' | 'withdraw', id: string) => void;
}) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const instant = useInstant();
  const dayText = useDayText();
  const { titleOf, linesOf, cancelledStart } = useProposalWords(page);
  if (page.proposals.length === 0) return null;
  const startOf = (proposal: LawRuleProposal): string | null => {
    if (proposal.kind === 'release') return t('waiting.release-start');
    if (proposal.kind === 'cancel') {
      const at = cancelledStart(proposal);
      return at === null ? null : t('waiting.cancel-start', { at });
    }
    if (proposal.values === null) return null;
    return proposal.startsOn === null
      ? t('review.at-approval')
      : t('from', { at: dayText(proposal.startsOn) });
  };
  return (
    <section
      id={WAITING_ID}
      aria-labelledby="law-rule-waiting"
      tabIndex={-1}
      className="flex flex-col gap-3 outline-none"
    >
      <h2 id="law-rule-waiting" className="m-0 text-lg font-semibold">
        {t('waiting.title')}
      </h2>
      <p className="m-0 max-w-prose text-fg-muted">{t('waiting.about')}</p>
      <ul
        aria-labelledby="law-rule-waiting"
        className="m-0 flex list-none flex-col divide-y divide-line rounded-lg border border-line bg-surface p-0"
      >
        {page.proposals.map((proposal) => {
          const title = titleOf(proposal);
          const start = startOf(proposal);
          const blocked = proposal.stale || proposal.blockedBy !== null;
          return (
            <li key={proposal.id} className="flex flex-col gap-3 px-4 py-4">
              <div className="flex flex-col gap-1 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="m-0 text-sm font-medium text-fg">{title}</h3>
                  <Badge tone="attention">{t('waiting.state')}</Badge>
                </div>
                {linesOf(proposal).map((line) => (
                  <p key={line} className="m-0 text-sm">
                    {line}
                  </p>
                ))}
                {start === null ? null : <p className="m-0 text-sm">{start}</p>}
                <p className="m-0 text-sm text-fg-muted">
                  {t('waiting.by')} <bdi>{proposal.proposedBy ?? t('unknown-admin')}</bdi>,{' '}
                  {instant(proposal.proposedAt)}
                </p>
                <p className="m-0 text-sm">
                  {t('waiting.reason')} <bdi className="whitespace-pre-line">{proposal.reason}</bdi>
                </p>
                {!proposal.stale && (!canManage || proposal.blockedBy === null) ? null : (
                  <p className="m-0 text-sm text-fg-muted">
                    {proposal.stale || proposal.blockedBy === null
                      ? t('waiting.stale')
                      : errors(blockedText(proposal.blockedBy))}
                  </p>
                )}
              </div>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  {blocked ? null : (
                    <Button
                      aria-label={t('waiting.approve-label', { title })}
                      onClick={() => onOpen('approve', proposal.id)}
                    >
                      {t('waiting.approve')}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    aria-label={t('waiting.withdraw-label', { title })}
                    onClick={() => onOpen('withdraw', proposal.id)}
                  >
                    {t('waiting.withdraw')}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The row that was decided is gone, and with it the focus: it goes to the section or the page's title. */
export function focusSection(): void {
  // The list is drawn from the new answer first.
  setTimeout(() => {
    const place = document.getElementById(WAITING_ID) ?? document.querySelector<HTMLElement>('h1');
    place?.setAttribute('tabindex', '-1');
    place?.focus();
  });
}

interface DecideProps {
  readonly page: LawRules;
  readonly proposal: LawRuleProposal;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}

/**
 * Approves what another admin asked for: what it does as the server works it out now, the reason, then
 * a two-step code given for this proposal only.
 */
export function LawRuleApproveDialog({
  page,
  proposal,
  csrfToken,
  onClose,
  onReload,
}: DecideProps) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const { titleOf, linesOf, cancelledStart } = useProposalWords(page);
  const { send, pending, problem } = useTaxCall(csrfToken);
  const [preview, setPreview] = useState<LawRulePreview | null>(null);
  const [counted, setCounted] = useState<string | null>(null);
  const asked = useRef(false);
  const rule = page.rules.find((row) => row.rule === proposal.rule);
  const isChange = proposal.kind === 'schedule';

  async function load() {
    const { values, startsOn, followsId } = proposal;
    const change = {
      ...{ rule: proposal.rule, values, followsId },
      ...(startsOn === null ? { startsNow: true } : { startsNow: false, startsOn }),
    };
    setPreview(await send<LawRulePreview>('POST', LAW_RULES_PREVIEW_PATH, change));
  }
  useEffect(() => {
    if (!isChange || asked.current) return;
    asked.current = true;
    void load();
  });

  async function approve() {
    const proof = { actionKey: LAW_RULE_APPROVE_ACTION, subject: proposal.id };
    if ((await send('POST', actionPath(proposal.id, 'approve'), {}, proof)) === null) return;
    onClose();
    toast.success(t('waiting.approved', { title: titleOf(proposal) }));
    await onReload();
    focusSection();
  }

  /** Reads the page again; the row may be gone, and with it the focus. */
  const reload = () =>
    void onReload().then((read) => {
      if (!read) return;
      onClose();
      focusSection();
    });
  const tooEarly = preview?.tooEarly === true;
  const start = cancelledStart(proposal);
  const failed = isChange && preview === null && problem !== null;
  return (
    <Dialog
      open
      size="form"
      title={t('waiting.approve-title')}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('review.back')}
          </Button>
          {isOutdated(problem) || tooEarly ? (
            <Button onClick={reload}>{t('reload')}</Button>
          ) : failed ? (
            <Button onClick={() => void load()}>{t('waiting.again')}</Button>
          ) : (
            <Button
              loading={pending}
              disabled={isChange && (preview === null || waitsForCount(preview, counted))}
              onClick={() => void approve()}
            >
              {t('waiting.approve')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 wrap-anywhere">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        <p className="m-0 font-medium">{titleOf(proposal)}</p>
        {!isChange || rule === undefined ? null : preview !== null ? (
          <LawRuleReview
            page={page}
            rule={rule}
            preview={preview}
            by="approver"
            onCounted={setCounted}
          />
        ) : failed ? null : (
          <p role="status" className="m-0 text-fg-muted">
            {t('waiting.loading')}
          </p>
        )}
        {proposal.kind === 'release' ? (
          <Banner tone="attention">{t('hold.end-body')}</Banner>
        ) : null}
        {proposal.kind === 'cancel' ? (
          <div>
            {start === null ? null : (
              <p className="m-0">{t('waiting.cancel-start', { at: start })}</p>
            )}
            <ul className="m-0 mt-2 flex list-disc flex-col gap-1 ps-5">
              {linesOf(proposal).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="m-0 mt-2 text-sm text-fg-muted">{t('cancel.effect')}</p>
          </div>
        ) : null}
        <p className="m-0">
          {t('waiting.reason')} <bdi className="whitespace-pre-line">{proposal.reason}</bdi>
        </p>
        <p className="m-0 text-sm text-fg-muted">
          {t(tooEarly ? 'waiting.too-late' : 'hold.code-note')}
        </p>
      </div>
    </Dialog>
  );
}

/** Takes a proposal back: the rule stays as it is, so one admin is enough. */
export function LawRuleWithdrawDialog({
  page,
  proposal,
  csrfToken,
  onClose,
  onReload,
}: DecideProps) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const { titleOf } = useProposalWords(page);
  const { send, pending, problem } = useTaxCall(csrfToken);
  const title = titleOf(proposal);

  async function withdraw() {
    if ((await send('POST', actionPath(proposal.id, 'withdraw'), {})) === null) return;
    onClose();
    toast.success(t('waiting.withdrawn'));
    await onReload();
    focusSection();
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('waiting.withdraw-title')}
      body={t('waiting.withdraw-body', { title })}
      rowName={title}
      confirmLabel={t('waiting.withdraw')}
      cancelLabel={t('waiting.keep')}
      pending={pending}
      error={problem === null ? undefined : errors(problem)}
      onConfirm={() => void withdraw()}
      onCancel={() => {
        onClose();
        if (isOutdated(problem)) void onReload().then((read) => read && focusSection());
      }}
    />
  );
}
