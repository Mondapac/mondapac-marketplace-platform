'use client';

import { Badge, Banner, Button, Dialog, SkeletonRows, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { instantInZone } from '../../shared/format.ts';
import { useMembershipWrite } from '../use-write.ts';
import { MOVES_API_PATH, undoMoveApiPath, type MemberMove, type ProgramOption } from './types.ts';
import { useMemberText } from './use-member-text.ts';

/** Takes one bulk change back for every member it still holds, with a fresh two-step code. */
export function UndoMoveDialog({
  moveId,
  members,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly moveId: string;
  readonly members: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('memberships.members.moves');
  const tm = useTranslations('memberships');
  const text = useMemberText();
  const { write, pending } = useMembershipWrite(csrfToken);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function undo() {
    setRefusal(null);
    const outcome = await write<{ readonly undone: number; readonly left: number }>(
      undoMoveApiPath(moveId),
      {},
    );
    if (outcome.kind === 'problem') setRefusal(text.problem(outcome));
    if (outcome.kind !== 'ok') return;
    const { undone, left } = outcome.body;
    toast.success(t('undone-toast', { count: undone }), {
      id: 'member-move',
      ...(left === 0 ? {} : { description: t('undone-left', { count: left }) }),
    });
    onDone();
    onClose();
  }

  return (
    <DocumentDialog
      title={t('undo-title', { count: members })}
      confirm={t('undo-confirm')}
      labels={{ cancel: tm('cancel'), reload: tm('cancel') }}
      pending={pending}
      refusal={refusal}
      stale={false}
      onConfirm={() => void undo()}
      onClose={onClose}
    >
      <p>{t('undo-body')}</p>
    </DocumentDialog>
  );
}

/** The newest bulk changes, each with its Undo while it stands. */
export function MovesDialog({
  programs,
  zone,
  canUndo,
  onUndo,
  onClose,
}: {
  readonly programs: readonly ProgramOption[];
  readonly zone: string;
  readonly canUndo: boolean;
  readonly onUndo: (move: MemberMove) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('memberships.members.moves');
  const tl = useTranslations('load');
  const locale = useLocale();
  const text = useMemberText();
  const [moves, setMoves] = useState<readonly MemberMove[] | 'loading' | 'failed'>('loading');
  const load = useCallback(async () => {
    setMoves('loading');
    const result = await callApi<{ readonly moves: readonly MemberMove[] }>('GET', MOVES_API_PATH);
    if (!result.ok && result.failure.status === 401) window.location.assign('/session-ended');
    setMoves(result.ok ? result.body.moves : 'failed');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const zoneOf = (move: MemberMove) =>
    programs.find(({ id }) => id === move.program?.id)?.timeZone ?? zone;

  return (
    <Dialog
      open
      title={t('title')}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      {moves === 'loading' ? (
        <SkeletonRows label={t('loading')} />
      ) : moves === 'failed' ? (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('failed')}</span>
            <Button variant="secondary" onClick={() => void load()}>
              {tl('retry')}
            </Button>
          </div>
        </Banner>
      ) : moves.length === 0 ? (
        <p className="text-fg-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-row">
          {moves.map((move) => (
            <li key={move.id} className="flex items-start justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-medium wrap-anywhere">
                  {t('line', {
                    plan: move.plan?.name ?? t('unknown-plan'),
                    day: text.lastDay(move.endsAt, zoneOf(move)),
                    count: move.members,
                  })}
                </span>
                <span className="text-sm text-fg-muted">
                  {instantInZone(move.movedAt, locale, zone)}
                </span>
                <span className="text-sm wrap-anywhere">
                  <bdi>{move.reason}</bdi>
                </span>
                {move.reviewed ? (
                  <span>
                    <Badge tone="neutral">{t('reviewed')}</Badge>
                  </span>
                ) : null}
              </div>
              {move.undoneAt !== null ? (
                <Badge tone="neutral">{t('undone')}</Badge>
              ) : canUndo ? (
                <Button
                  variant="secondary"
                  aria-label={t('undo-named', {
                    plan: move.plan?.name ?? t('unknown-plan'),
                    count: move.members,
                  })}
                  onClick={() => onUndo(move)}
                >
                  {t('undo')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
