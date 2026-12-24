'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import type { CommandProblem } from './popup-commands.ts';
import { usePopupCommand } from './popup-commands.ts';
import type { PopupCommand, PopupDetail } from './popup-types.ts';

/** The refusal of a command as a banner. */
export function CommandProblemView({ problem }: { readonly problem: CommandProblem }) {
  const t = useTranslations('content.popups.dialog');
  return <Banner tone="critical">{t(`problem.${problem.message}`)}</Banner>;
}

/** The commands that only need a yes: each has its own words under `content.popups.dialog.<kind>`. */
export type ConfirmKind = Extract<
  PopupCommand,
  'pause' | 'resume' | 'archive' | 'duplicate' | 'restore'
>;
/** The ones that stop or end a popup: their button is the red one. */
const DESTRUCTIVE: readonly ConfirmKind[] = ['pause', 'archive'];

/**
 * Pause, resume, archive, duplicate and restore, each behind one confirmation. The panel shows the control only to a
 * holder of the key; the API checks it again.
 */
export function PopupConfirmDialog({
  kind,
  open,
  popup,
  versionNo,
  notes,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly kind: ConfirmKind;
  readonly open: boolean;
  readonly popup: { readonly id: string; readonly name: string };
  /** The version to restore; no other command takes one. */
  readonly versionNo?: number;
  /** What else to know before the yes, under the dialog's own words. */
  readonly notes?: ReactNode;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: PopupDetail) => void;
  /** The popup changed meanwhile and the dialog was closed: read it again. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('content.popups.dialog');
  const command = usePopupCommand(csrfToken);
  const { reset } = command;
  const values = { name: popup.name, version: versionNo ?? 0 };

  // A closed dialog starts clean next time: no old refusal.
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const stale = command.problem?.stale === true;
  function close() {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  }

  async function confirm() {
    const detail = await command.run(popup.id, kind, versionNo === undefined ? {} : { versionNo });
    if (detail !== null) onDone(detail);
  }

  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      initialFocus={cancelButton}
      title={t(`${kind}.title`, values)}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('close')}</Button>
        ) : (
          <>
            <Button
              ref={cancelButton}
              variant="secondary"
              onClick={close}
              disabled={command.pending}
            >
              {t('cancel')}
            </Button>
            <Button
              variant={DESTRUCTIVE.includes(kind) ? 'destructive-solid' : 'primary'}
              loading={command.pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`${kind}.body`, values)}</p>
        {notes}
        {command.problem === null ? null : <CommandProblemView problem={command.problem} />}
      </div>
    </Dialog>
  );
}
