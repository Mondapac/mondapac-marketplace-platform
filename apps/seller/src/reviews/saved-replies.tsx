'use client';

import {
  Button,
  Dialog,
  EmptyState,
  Select,
  TextAreaField,
  TextField,
  toast,
  useConfirm,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { reviewProblemOf } from './errors.ts';
import type { ReplyTemplate, ReplyTemplatesAnswer } from './types.ts';

const PATH = 'reviews/seller/reply-templates';

/**
 * The shop's saved reply texts (reviews v2 phase 7). `null` until they load or when they cannot
 * (the reply box then simply has no picker). Reads again when `reload` changes.
 */
export function useReplyTemplates(enabled: boolean, reload: number = 0) {
  const [answer, setAnswer] = useState<ReplyTemplatesAnswer | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void callApi<ReplyTemplatesAnswer>('GET', PATH).then((result) => {
      if (current) setAnswer(result.ok ? result.body : null);
    });
    return () => {
      current = false;
    };
  }, [enabled, reload]);
  return answer;
}

/** The picker in the reply box: choosing a saved text puts it in the box (after any text there). */
export function SavedReplyPicker({
  templates,
  onPick,
  disabled,
}: {
  readonly templates: readonly ReplyTemplate[];
  readonly onPick: (body: string) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations('reviews.saved');
  if (templates.length === 0) return null;
  return (
    <Select
      label={t('picker')}
      value=""
      disabled={disabled}
      onChange={(event) => {
        const picked = templates.find((item) => item.id === event.target.value);
        if (picked !== undefined) onPick(picked.body);
      }}
      options={[
        { value: '', label: t('picker-placeholder') },
        ...templates.map((item) => ({ value: item.id, label: item.name })),
      ]}
    />
  );
}

type Editing = { readonly id: string | null; readonly name: string; readonly body: string };

/**
 * The "Saved replies" button of the page header and its dialog: a list of the shop's saved
 * texts with add, change and delete. A text is only a starting point: it goes through the normal
 * reply, which checks it again.
 */
export function SavedRepliesButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('reviews.saved');
  const tr = useTranslations('reviews');
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const answer = useReplyTemplates(open, reload);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const busy = useRef(false);

  const close = useCallback(() => {
    if (running) return;
    setOpen(false);
    setEditing(null);
    setProblem(null);
  }, [running]);

  async function run(work: () => Promise<{ ok: boolean; problem?: string; status?: number }>) {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setProblem(null);
    const outcome = await work();
    busy.current = false;
    setRunning(false);
    if (outcome.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (outcome.ok) {
      setEditing(null);
      setReload((n) => n + 1);
    } else setProblem(outcome.problem ?? 'unknown');
  }

  const save = (draft: Editing) =>
    run(async () => {
      const result =
        draft.id === null
          ? await callApi<ReplyTemplate>(
              'POST',
              PATH,
              { name: draft.name, body: draft.body },
              csrfToken,
            )
          : await callApi<ReplyTemplate>(
              'PATCH',
              `${PATH}/${draft.id}`,
              { name: draft.name, body: draft.body },
              csrfToken,
            );
      if (result.ok) {
        toast.success(t('saved'));
        return { ok: true };
      }
      return {
        ok: false,
        status: result.failure.status,
        problem:
          result.failure.code === 'reviews.template-limit'
            ? 'template-limit'
            : reviewProblemOf(result.failure),
      };
    });

  const remove = (item: ReplyTemplate) =>
    run(async () => {
      const result = await callApi<{ deleted: true }>(
        'DELETE',
        `${PATH}/${item.id}`,
        undefined,
        csrfToken,
      );
      if (result.ok) {
        toast.success(t('deleted'));
        return { ok: true };
      }
      return { ok: false, status: result.failure.status, problem: reviewProblemOf(result.failure) };
    });

  const items = answer?.items ?? [];
  const full = answer !== null && items.length >= answer.max;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      <Dialog
        open={open}
        size="form"
        title={t('title')}
        onClose={close}
        actions={
          editing === null ? (
            <>
              <Button variant="secondary" onClick={close}>
                {t('close')}
              </Button>
              <Button
                variant="primary"
                disabled={answer === null || full}
                onClick={() => setEditing({ id: null, name: '', body: '' })}
              >
                {t('add')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={running}>
                {tr('cancel')}
              </Button>
              <Button
                variant="primary"
                loading={running}
                disabled={editing.name.trim() === '' || editing.body.trim() === ''}
                onClick={() => void save(editing)}
              >
                {t('save')}
              </Button>
            </>
          )
        }
      >
        {confirm.dialog}
        {editing === null ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-fg-muted">{t('intro')}</p>
            {problem === null ? null : (
              <p role="alert" className="text-sm text-critical-fg">
                {t(`error.${problem}`)}
              </p>
            )}
            {answer === null ? (
              <p className="text-sm text-fg-muted">{t('loading')}</p>
            ) : items.length === 0 ? (
              <EmptyState
                size="compact"
                icon="star"
                title={t('empty.title')}
                body={t('empty.body')}
              />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {items.map((item) => (
                  <li key={item.id} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0 break-words font-medium text-fg">
                        <bdi>{item.name}</bdi>
                      </span>
                      <span className="flex gap-2">
                        <Button
                          variant="secondary"
                          disabled={running}
                          onClick={() =>
                            setEditing({ id: item.id, name: item.name, body: item.body })
                          }
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={running}
                          aria-label={t('delete-named', { name: item.name })}
                          onClick={() =>
                            confirm.ask({
                              title: t('delete-title', { name: item.name }),
                              body: t('delete-body'),
                              confirmLabel: t('delete'),
                              cancelLabel: tr('cancel'),
                              onConfirm: () => void remove(item),
                            })
                          }
                        >
                          {t('delete')}
                        </Button>
                      </span>
                    </div>
                    <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-fg-muted">
                      {item.body}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {full ? (
              <p className="text-sm text-fg-muted">{t('limit', { max: answer.max })}</p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <TextField
              label={t('name-label')}
              value={editing.name}
              maxLength={60}
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
              disabled={running}
              error={
                problem === null || problem === 'not-allowed' ? undefined : t(`error.${problem}`)
              }
            />
            <TextAreaField
              label={t('body-label')}
              help={tr('reply.help')}
              value={editing.body}
              onChange={(event) => setEditing({ ...editing, body: event.target.value })}
              disabled={running}
              error={problem === null ? undefined : t(`error.${problem}`)}
            />
          </div>
        )}
      </Dialog>
    </>
  );
}
