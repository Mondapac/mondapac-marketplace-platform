'use client';

import { Banner, Button, Dialog, RadioGroup, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { TICKET_PATTERN } from '../account-deletion/types.ts';
import { ACCOUNT_NUMBER } from '../wallet/types.ts';
import type { ReferralProblem } from './referral-commands.ts';
import { REOPEN_REASONS, type RejectReason, type ReopenReason } from './types.ts';

const isTicket = (text: string) => TICKET_PATTERN.test(text) && !ACCOUNT_NUMBER.test(text);

/**
 * Opens a refused referral again, after the buyer asked support for a person to look at it. Nothing
 * is paid here: it goes back to Needs review. The API asks for a two-step code.
 */
export function ReopenDialog({
  refusedFor,
  pending,
  problem,
  onClose,
  onReopen,
}: {
  readonly refusedFor: RejectReason;
  readonly pending: boolean;
  readonly problem: ReferralProblem | null;
  readonly onClose: () => void;
  readonly onReopen: (body: { readonly reason: ReopenReason; readonly ticketRef: string }) => void;
}) {
  const t = useTranslations('buyer-referral');
  const tr = useTranslations('buyer-referral.reopen');
  const [reason, setReason] = useState<ReopenReason | null>(null);
  const [ticket, setTicket] = useState('');
  const [tried, setTried] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const ticketRef = ticket.trim();

  function send() {
    if (reason !== null && isTicket(ticketRef)) return onReopen({ reason, ticketRef });
    setTried(true);
    const wrong = reason === null ? 'input[type=radio]' : 'input[name=ticketRef]';
    fields.current?.querySelector<HTMLInputElement>(wrong)?.focus();
  }

  return (
    <Dialog
      open
      title={tr('title')}
      onClose={() => (pending ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('panel.cancel')}
          </Button>
          <Button loading={pending} onClick={send}>
            {tr('action')}
          </Button>
        </>
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
        <p>{tr('body', { reason: t(`rejected.${refusedFor}`) })}</p>
        <p>{tr('once')}</p>
        <RadioGroup
          legend={tr('why')}
          name="reopen-reason"
          value={reason ?? ''}
          disabled={pending}
          options={REOPEN_REASONS.map((value) => ({ value, label: tr(`reason.${value}`) }))}
          onChange={(value) => setReason(REOPEN_REASONS.find((one) => one === value) ?? null)}
          note={
            tried && reason === null ? (
              <span role="alert" className="text-critical-fg">
                {tr('why-required')}
              </span>
            ) : null
          }
        />
        <TextField
          name="ticketRef"
          label={tr('ticket')}
          help={tr('ticket-help')}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          maxLength={64}
          value={ticket}
          disabled={pending}
          error={tried && !isTicket(ticketRef) ? tr('ticket-wrong') : undefined}
          onChange={(event) => setTicket(event.target.value)}
        />
      </div>
    </Dialog>
  );
}
