'use client';

import { Banner, Button, Dialog, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import { messageOf } from './showcase-commands.ts';
import { windowPath, type ShowcaseDetail } from './showcase-types.ts';

/**
 * The window of a showcase that was published changes only here, with the publish key (the
 * window of a never-published one is part of its draft). Empty is no limit.
 */
export function ShowcaseWindowDialog({
  showcase,
  zone,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly showcase: ShowcaseDetail;
  readonly zone: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: ShowcaseDetail) => void;
}) {
  const t = useTranslations('content.showcases.window');
  const td = useTranslations('content.showcases.dialog');
  const [starts, setStarts] = useState(
    showcase.startsAt == null ? '' : instantToLocal(showcase.startsAt, zone),
  );
  const [ends, setEnds] = useState(
    showcase.endsAt == null ? '' : instantToLocal(showcase.endsAt, zone),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function save() {
    if (inFlight.current) return;
    const startsAt = starts === '' ? null : localToInstant(starts, zone);
    const endsAt = ends === '' ? null : localToInstant(ends, zone);
    if ((starts !== '' && startsAt === null) || (ends !== '' && endsAt === null)) {
      setError(t('format'));
      return;
    }
    if (startsAt !== null && endsAt !== null && Date.parse(endsAt) <= Date.parse(startsAt)) {
      setError(t('order'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    const result = await callApi<ShowcaseDetail>(
      'PUT',
      windowPath(showcase.id),
      { startsAt, endsAt },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (result.ok) {
      onDone(result.body);
      return;
    }
    setError(td(`problem.${messageOf(result.failure)}`));
  }

  return (
    <Dialog
      open
      title={t('title', { name: showcase.internalName })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-sm text-fg-muted">{t('body', { zone })}</p>
        <TextField
          label={t('starts')}
          type="datetime-local"
          value={starts}
          onChange={(event) => setStarts(event.target.value)}
        />
        <TextField
          label={t('ends')}
          type="datetime-local"
          value={ends}
          onChange={(event) => setEnds(event.target.value)}
        />
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
      </div>
    </Dialog>
  );
}
