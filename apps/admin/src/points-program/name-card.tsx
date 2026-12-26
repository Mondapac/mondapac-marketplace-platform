'use client';

import { Banner, Button, Card, Dialog, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { isOutdated, pointsProblemOf, type PointsProblem } from './commands.ts';
import { POINTS_PROGRAM_PATH, type PointsProgram } from './types.ts';

/** What buyers call the points. It counts at once, everywhere, and needs no new version. */
export function NameCard({
  name,
  publisher,
  csrfToken,
  onChanged,
  onReload,
}: {
  readonly name: PointsProgram['name'];
  readonly publisher: boolean;
  readonly csrfToken: string;
  readonly onChanged: (name: NonNullable<PointsProgram['name']>) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('points-program.name');
  const tp = useTranslations('points-program');
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [problem, setProblem] = useState<PointsProblem | null>(null);
  const close = () => {
    if (saving) return;
    setTyped(null);
    setWrong(false);
    setProblem(null);
  };

  async function save() {
    if (typed === null || saving) return;
    if (typed.trim() === '') {
      setWrong(true);
      return;
    }
    setSaving(true);
    setProblem(null);
    const result = await callApi<NonNullable<PointsProgram['name']>>(
      'PUT',
      `${POINTS_PROGRAM_PATH}/name`,
      { name: typed, expectedVersion: name?.version ?? 0 },
      csrfToken,
    );
    setSaving(false);
    if (result.ok) {
      setTyped(null);
      toast.success(t('done', { name: result.body.name }));
      onChanged(result.body);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else {
      const named = pointsProblemOf(result.failure);
      if (named === 'check') setWrong(true);
      else setProblem(named);
    }
  }

  return (
    <Card title={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium break-words">
            <bdi>{name?.name ?? t('missing')}</bdi>
          </p>
          <p className="text-sm text-fg-muted">{t('help')}</p>
        </div>
        {publisher ? (
          <Button variant="secondary" onClick={() => setTyped(name?.name ?? '')}>
            {t(name === null ? 'set' : 'change')}
          </Button>
        ) : null}
      </div>
      {typed === null ? null : (
        <Dialog
          open
          title={t(name === null ? 'set' : 'change')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={saving} onClick={close}>
                {t('cancel')}
              </Button>
              {isOutdated(problem) ? (
                <Button
                  onClick={() => {
                    close();
                    onReload();
                  }}
                >
                  {tp('reload')}
                </Button>
              ) : (
                <Button loading={saving} onClick={() => void save()}>
                  {t('save')}
                </Button>
              )}
            </>
          }
        >
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {problem === null ? null : <Banner tone="critical">{tp(`problem.${problem}`)}</Banner>}
            <TextField
              label={t('label')}
              help={t('label-help')}
              value={typed}
              maxLength={30}
              autoComplete="off"
              error={wrong ? t('wrong') : undefined}
              onChange={(event) => {
                setTyped(event.target.value);
                setWrong(false);
              }}
            />
          </form>
        </Dialog>
      )}
    </Card>
  );
}
