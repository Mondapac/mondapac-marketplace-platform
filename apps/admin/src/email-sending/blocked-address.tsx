'use client';

import { Banner, Button, Dialog, SettingsSection, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { emailSendingProblemOf } from './errors.ts';
import { BLOCKED_ADDRESS_PATH, RELEASE_ADDRESS_PATH, type AddressBlock } from './types.ts';

/**
 * Looks one whole address up among those that bounced or complained, and lets mail go to it again.
 * There is no list: the platform keeps a one-way mark only. The address stays in this form.
 */
export function BlockedAddress({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('email-sending.blocked');
  const words = useTranslations('email-sending');
  const instant = useInstant();
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<{
    readonly address: string;
    readonly blocks: readonly AddressBlock[];
  } | null>(null);
  const [pending, setPending] = useState<'look-up' | 'release' | null>(null);
  const [asking, setAsking] = useState(false);
  const field = useRef<HTMLDivElement>(null);

  function failed(failure: ApiFailure): string | null {
    if (failure.status === 401) window.location.assign('/session-ended');
    const code = emailSendingProblemOf(failure);
    if (code === 'invalid') {
      setError(t('invalid'));
      return null;
    }
    return words(`error.${code}`);
  }

  async function lookUp() {
    if (pending === null) await find(address.trim());
  }

  async function find(typed: string) {
    setProblem(null);
    setFound(null);
    if (typed === '') return setError(t('required'));
    setError(null);
    setPending('look-up');
    const answer = await callApi<{ readonly blocks: readonly AddressBlock[] }>(
      'POST',
      BLOCKED_ADDRESS_PATH,
      { address: typed },
      csrfToken,
    );
    setPending(null);
    if (answer.ok) setFound({ address: typed, blocks: answer.body.blocks });
    else setProblem(failed(answer.failure));
  }

  async function release() {
    setPending('release');
    setProblem(null);
    const answer = await callApi<{ readonly released: boolean }>(
      'POST',
      RELEASE_ADDRESS_PATH,
      { address: found!.address },
      csrfToken,
    );
    setPending(null);
    if (!answer.ok) return setProblem(failed(answer.failure));
    setAsking(false);
    // The button that opened the dialog goes away with the block.
    setTimeout(() => field.current?.querySelector('input')?.focus(), 0);
    // Not released: another bounce came in between, so show what stands now.
    if (!answer.body.released) return find(found!.address);
    setFound({ address: found!.address, blocks: [] });
    toast.success(t('released'));
  }

  function close() {
    setAsking(false);
    setProblem(null);
  }

  return (
    <SettingsSection title={t('title')} description={t('about')}>
      <div className="flex flex-col items-start gap-4 px-5 py-4">
        <div ref={field} className="flex w-full flex-col gap-3 md:max-w-md">
          <TextField
            name="blockedAddress"
            type="email"
            dir="ltr"
            autoComplete="off"
            maxLength={254}
            label={t('address')}
            help={t('address-help')}
            value={address}
            error={error ?? undefined}
            announceError
            readOnly={pending !== null}
            onChange={(event) => {
              setAddress(event.target.value);
              setError(null);
              setFound(null);
            }}
            onKeyDown={(event) => {
              // The page around it is the form of the switch.
              if (event.key !== 'Enter') return;
              event.preventDefault();
              void lookUp();
            }}
          />
        </div>
        <Button
          variant="secondary"
          loading={pending === 'look-up'}
          loadingLabel={t('looking-up')}
          onClick={() => void lookUp()}
        >
          {t('look-up')}
        </Button>
        <div role="status" className="flex w-full flex-col items-start gap-3 empty:hidden">
          {problem === null || asking ? null : <Banner tone="critical">{problem}</Banner>}
          {found === null ? null : found.blocks.length === 0 ? (
            <Banner tone="success">{t('none')}</Banner>
          ) : (
            <Banner tone="attention" title={t('found')}>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {found.blocks.map(({ reason, lastEventAt }) => (
                  <li key={reason}>{t(`reason.${reason}`, { at: instant(lastEventAt) })}</li>
                ))}
              </ul>
            </Banner>
          )}
        </div>
        {found === null || found.blocks.length === 0 ? null : (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t('release')}
          </Button>
        )}
      </div>
      <Dialog
        open={asking}
        title={t('confirm.title', { address: found?.address ?? '' })}
        onClose={() => (pending === null ? close() : undefined)}
        actions={
          <>
            <Button variant="secondary" disabled={pending !== null} onClick={close}>
              {t('confirm.no')}
            </Button>
            <Button loading={pending === 'release'} onClick={() => void release()}>
              {t('confirm.yes')}
            </Button>
          </>
        }
      >
        <p className="m-0">{t('confirm.body')}</p>
        <div role="alert" className="empty:hidden">
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </SettingsSection>
  );
}
