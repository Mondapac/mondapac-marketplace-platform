'use client';

import { Badge, Banner, Button, Dialog, LoadError, Select, Spinner, toast } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { instantInZone } from '../../shared/format.ts';
import { useBuilderCalls } from './builder-calls.ts';
import { ChangeList } from './change-list.tsx';
import type { BuilderPlan, Library, PlanVersions, VersionChange } from './types.ts';
import type { PieceText } from './use-piece-text.ts';

type View =
  | { readonly kind: 'list' }
  | { readonly kind: 'compare'; readonly a: string; readonly b: string }
  | { readonly kind: 'restore'; readonly id: string; readonly number: number };

/**
 * The versions of a plan, newest first: compare any two (or one with the draft), or go back to one.
 * Going back only makes a draft; it goes live like any other draft, through Publish.
 */
export function VersionsDialog({
  plan,
  library,
  text,
  zone,
  canRestore,
  csrfToken,
  onClose,
}: {
  readonly plan: BuilderPlan;
  readonly library: Library;
  readonly text: PieceText;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('memberships.builder');
  const v = useTranslations('memberships.builder.versions');
  const te = useTranslations('memberships.error');
  const locale = useLocale();
  const router = useRouter();
  const calls = useBuilderCalls(csrfToken);
  const [list, setList] = useState<PlanVersions | 'loading' | 'failed'>('loading');
  const [view, setView] = useState<View>({ kind: 'list' });
  const [changes, setChanges] = useState<readonly VersionChange[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function load() {
    setList('loading');
    const outcome = await calls.versions(plan.id);
    if (outcome.kind === 'ok') setList(outcome.body);
    else if (outcome.kind === 'refused') setList('failed');
  }
  useEffect(() => void load(), []);

  async function compare(a: string, b: string) {
    setView({ kind: 'compare', a, b });
    setChanges(null);
    setProblem(null);
    if (a === b) {
      setChanges([]);
      return;
    }
    const outcome = await calls.compare(a, b);
    if (outcome.kind === 'ok') setChanges(outcome.body.changes);
    else if (outcome.kind === 'refused') setProblem(outcome.problem);
  }

  async function restore(id: string, number: number, draftVersion: number) {
    setProblem(null);
    const outcome = await calls.restore(id, draftVersion);
    if (outcome.kind === 'refused') setProblem(outcome.problem);
    if (outcome.kind !== 'ok') return;
    toast.success(v('restored', { number }));
    onClose();
    router.refresh();
  }

  const held = typeof list === 'object' ? list : null;
  const options =
    held === null
      ? []
      : [
          ...(held.draftId === null ? [] : [{ value: held.draftId, label: t('draft') }]),
          ...held.versions.map(({ id, number }) => ({
            value: id,
            label: number === held.liveNumber ? v('live', { number }) : t('version', { number }),
          })),
        ];
  // Compared with the draft, else with the live version.
  const target = held?.draftId ?? held?.versions[0]?.id;
  const back = () => {
    setProblem(null);
    setView({ kind: 'list' });
  };
  return (
    <Dialog
      open
      size="form"
      title={
        view.kind === 'restore'
          ? v('restore-title', { number: view.number })
          : v('title', { name: plan.name })
      }
      onClose={onClose}
      actions={
        view.kind === 'list' ? (
          <Button variant="secondary" onClick={onClose}>
            {v('close')}
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={back}>
              {v('back')}
            </Button>
            {view.kind === 'restore' && held !== null ? (
              problem === 'stale' ? (
                <Button
                  onClick={() => {
                    onClose();
                    router.refresh();
                  }}
                >
                  {t('load-latest')}
                </Button>
              ) : (
                <Button
                  loading={calls.pending}
                  onClick={() => void restore(view.id, view.number, held.draftVersion)}
                >
                  {v('restore')}
                </Button>
              )
            ) : null}
          </>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {problem === null ? null : (
          <Banner tone="critical">
            {te((problem === 'stale' ? 'draft-moved' : problem) as 'unknown')}
          </Banner>
        )}
        {list === 'loading' ? (
          <p role="status" className="m-0 flex items-center gap-2 text-sm text-fg-muted">
            <Spinner /> {v('loading')}
          </p>
        ) : held === null ? (
          <LoadError
            message={t('unavailable')}
            retryLabel={t('publish.retry')}
            onRetry={() => void load()}
            className="flex flex-col items-start gap-3"
          />
        ) : view.kind === 'compare' ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label={v('from')}
                value={view.a}
                options={options}
                disabled={calls.pending}
                onChange={(event) => void compare(event.target.value, view.b)}
              />
              <Select
                label={v('to')}
                value={view.b}
                options={options}
                disabled={calls.pending}
                onChange={(event) => void compare(view.a, event.target.value)}
              />
            </div>
            {changes === null ? (
              problem === null ? (
                <p role="status" className="m-0 flex items-center gap-2 text-sm text-fg-muted">
                  <Spinner /> {v('loading')}
                </p>
              ) : null
            ) : (
              <ChangeList changes={changes} library={library} text={text} />
            )}
          </>
        ) : view.kind === 'restore' ? (
          <p className="m-0">
            {v(held.draftId === null ? 'restore-body' : 'restore-replaces', {
              number: view.number,
            })}
          </p>
        ) : held.versions.length === 0 ? (
          <p className="m-0 text-sm text-fg-muted">{v('empty')}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-lg border border-line p-0">
            {held.versions.map(({ id, number, publishedAt, reason }) => (
              <li
                key={id}
                className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <span className="flex flex-wrap items-center gap-2 font-medium text-fg">
                    {t('version', { number })}
                    {number === held.liveNumber ? (
                      <Badge tone="success">{t('col.live')}</Badge>
                    ) : null}
                  </span>
                  <span className="text-fg-muted">{instantInZone(publishedAt, locale, zone)}</span>
                  {reason === null ? null : <bdi className="wrap-anywhere">{reason}</bdi>}
                </span>
                <span className="flex shrink-0 gap-2">
                  {target === undefined || target === id ? null : (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={v('compare-name', { number })}
                      onClick={() => void compare(id, target)}
                    >
                      {v('compare')}
                    </Button>
                  )}
                  {canRestore ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={v('restore-name', { number })}
                      onClick={() => {
                        setProblem(null);
                        setView({ kind: 'restore', id, number });
                      }}
                    >
                      {v('restore')}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
