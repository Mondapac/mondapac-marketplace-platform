'use client';

import {
  Badge,
  Button,
  LoadError,
  SettingsHistoryList,
  SidePanel,
  SkeletonRows,
  type SettingsHistoryItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useWhoOf } from '../settings/last-changed.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { slotLine, type EmailText, type TextVersion, type TextVersions } from './text-types.ts';
import { EMAILS_PATH } from './types.ts';

/** Every text the email was sent with, the newest first: who, when, what changed, and the way back to it. */
export function EmailHistoryPanel({
  email,
  zone,
  canRestore,
  onRestore,
  onClose,
}: {
  readonly email: EmailText;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly onRestore: (revision: number) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('emails.history');
  const tl = useTranslations('load');
  const whoOf = useWhoOf();
  const locale = useLocale();
  const { mail, state: mailState } = email;
  const [versions, setVersions] = useState<readonly TextVersion[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  const list = useRef<HTMLDivElement>(null);
  const failure = useRef<HTMLDivElement>(null);
  /** The place in the list that the focus goes to once an answer is on the screen. */
  const goTo = useRef<number | null>(null);

  const load = useCallback(
    async (before: number | null, from: number | null = null) => {
      setState('loading');
      const query = new URLSearchParams();
      if (mailState !== null) query.set('state', mailState);
      if (before !== null) query.set('before', String(before));
      const read = await callApi<TextVersions>(
        'GET',
        `${EMAILS_PATH}/${mail}/history${query.size === 0 ? '' : `?${query.toString()}`}`,
      );
      // Not before the answer: an effect of the earlier state may still be waiting to run.
      goTo.current = from;
      if (read.ok) {
        setVersions((now) => (before === null ? read.body.items : [...now, ...read.body.items]));
        setNext(read.body.next);
        setState('ready');
      } else if (read.failure.status === 401) window.location.assign('/session-ended');
      else setState('failed');
    },
    [mail, mailState],
  );
  useEffect(() => void load(null), [load]);

  // The button that was selected may be gone afterwards: the focus goes to the first version it brought, or
  // to what went wrong.
  const more = (before: number | null) => void load(before, versions.length);
  useEffect(() => {
    if (goTo.current === null || state === 'loading') return;
    const first = list.current?.querySelectorAll('li')[goTo.current]?.querySelector('button');
    (state === 'failed' ? failure.current : first)?.focus();
    goTo.current = null;
  }, [state]);

  const newest = versions[0]?.revision;
  /** An edited text that does not fit any more is in force and is not sent. */
  const isUnused = email.attention?.reason === 'misfit';
  const items: SettingsHistoryItem[] = versions.map((version) => {
    const { revision, action, changeKind, note, at, byDisplayName, changes } = version;
    const what = t(
      action === 'published' && changeKind === 'small-fix' ? 'what.small-fix' : `what.${action}`,
    );
    const words = (text: string | null) => (text === null ? t('absent') : slotLine(text));
    return {
      id: String(revision),
      title: t('version', { number: revision }),
      badges:
        revision === newest ? (
          <Badge tone={isUnused ? 'attention' : 'info'}>
            {t(isUnused ? 'unused' : 'sent-now')}
          </Badge>
        ) : null,
      who: whoOf({ at, byDisplayName, byKind: 'member' }),
      when: formatInstantInZone(at, locale, zone),
      dateTime: at,
      what: note === null ? what : t('with-note', { what, note }),
      changes: changes.map(({ name, before, after }) => ({
        label: name,
        before: words(before),
        after: words(after),
      })),
      ...(canRestore && revision !== newest
        ? {
            actions: (
              <Button
                variant="secondary"
                size="sm"
                aria-label={t('restore-named', { number: revision })}
                onClick={() => onRestore(revision)}
              >
                {t('restore')}
              </Button>
            ),
          }
        : {}),
    };
  });

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('title')}
      description={<bdi>{email.name}</bdi>}
      closeLabel={t('close')}
    >
      <div className="flex flex-col gap-2">
        {items.length === 0 ? null : (
          // The list brings the space at its sides itself.
          <div ref={list} className="-mx-4 -mt-4 sm:-mx-6">
            <SettingsHistoryList
              items={items}
              labels={{ setting: t('part'), before: t('before'), after: t('after') }}
            />
          </div>
        )}
        {state === 'ready' && items.length === 0 ? (
          <p className="m-0 text-fg-muted">{t('empty')}</p>
        ) : null}
        {state === 'loading' && items.length === 0 ? (
          <SkeletonRows label={t('loading')} rows={4} />
        ) : null}
        {state === 'failed' ? (
          <div ref={failure} tabIndex={-1} className="outline-none!">
            <LoadError
              message={t('failed')}
              retryLabel={tl('retry')}
              onRetry={() => more(versions.at(-1)?.revision ?? null)}
            />
          </div>
        ) : null}
        {state !== 'failed' && items.length > 0 && next !== null ? (
          <Button
            variant="secondary"
            className="self-center"
            loading={state === 'loading'}
            onClick={() => more(next)}
          >
            {t('more')}
          </Button>
        ) : null}
      </div>
    </SidePanel>
  );
}
