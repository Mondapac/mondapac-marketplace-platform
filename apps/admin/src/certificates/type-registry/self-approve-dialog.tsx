'use client';

import { Banner, Button, Dialog, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { ImpactState } from './impact-count.tsx';
import { API_TYPES, REASON_MAX, type TypeProposal } from './types.ts';
import { useTypeCall } from './use-type-call.ts';
import { listText } from '../../shared/intl.ts';

/** The words of a new type, and how many products and offers use them today. */
export interface NewTypeWords {
  readonly terms: readonly string[];
  readonly impact: ImpactState;
}

function WordsLine({ terms, impact }: NewTypeWords) {
  const pageLocale = useLocale();
  const t = useTranslations('certificates.types.self');
  if (terms.length === 0) return null;
  return (
    <p aria-live="polite" className="wrap-anywhere">
      {t('words')}{' '}
      <span dir="auto">
        {listText(
          terms.map((term) => `“${term}”`),
          pageLocale,
        )}
      </span>
      .{' '}
      {impact.kind === 'loading'
        ? t('impact-loading')
        : impact.kind === 'failed'
          ? t('impact-failed')
          : t(impact.count.complete ? 'impact' : 'impact-at-least', {
              products: impact.count.products,
              offers: impact.count.offers,
            })}
    </p>
  );
}

/**
 * The proposer activates their own new type, or an inactive one, while the Market's rule "New
 * certificate types need a second admin" is off (certificates design, mock 11). It takes a reason;
 * the API then asks for a two-step code for this one proposal, in the shared code dialog, and the
 * reason typed here stays if that dialog is closed.
 */
export function SelfApproveDialog({
  typeId,
  kind,
  proposal,
  name,
  words = null,
  noActiveIssuer,
  csrfToken,
  onClose,
}: {
  readonly typeId: string;
  readonly kind: 'creation' | 'reactivation';
  readonly proposal: TypeProposal;
  readonly name: string;
  /** For a new type only: the words of an inactive type are checked already. */
  readonly words?: NewTypeWords | null;
  /** The type needs an issuer from the registry and none of its issuers is active. */
  readonly noActiveIssuer: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('certificates.types.self');
  const td = useTranslations('certificates.types.dialog');
  const tr = useTranslations();
  const call = useTypeCall(csrfToken);
  const formId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const why = reason.trim();
  const problem =
    why.length > REASON_MAX
      ? t('reason-long', { max: REASON_MAX })
      : tried && why === ''
        ? t('reason-missing')
        : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (why === '' || why.length > REASON_MAX) {
      const field = event.currentTarget.elements.namedItem('reason');
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    const answer = await call.run<unknown>(
      `${API_TYPES}/${typeId}/${kind === 'creation' ? 'creations' : 'reactivations'}/${proposal.id}/approve`,
      { version: proposal.version, reason: why },
      proposal.selfApproval ?? undefined,
    );
    if (answer.ok) window.location.assign(`/certificates/types/${typeId}?done=activated`);
  }

  return (
    <Dialog
      open
      title={t('title', { name })}
      onClose={() => {
        if (!call.pending) onClose();
      }}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={call.pending} onClick={onClose}>
            {td('cancel')}
          </Button>
          {call.problem?.reload === true ? (
            <Button type="button" autoFocus onClick={() => window.location.reload()}>
              {td('reload')}
            </Button>
          ) : (
            <Button type="submit" form={formId} loading={call.pending} disabled={call.pending}>
              {t('activate')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
        noValidate
      >
        <div aria-live="polite">
          {call.problem === null ? null : <Banner tone="critical">{tr(call.problem.key)}</Banner>}
        </div>
        <Banner tone="attention">{t('alone')}</Banner>
        <p>{t(kind === 'creation' ? 'effect-new' : 'effect-again')}</p>
        {noActiveIssuer ? <Banner tone="attention">{td('no-issuer')}</Banner> : null}
        {words === null ? null : <WordsLine {...words} />}
        <TextAreaField
          name="reason"
          label={t('reason')}
          rows={3}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          help={t('reason-help', { max: REASON_MAX })}
          error={problem}
        />
        <p className="text-sm text-fg-muted">{t('code-next')}</p>
      </form>
    </Dialog>
  );
}
