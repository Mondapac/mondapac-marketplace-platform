'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useRef, type FormEvent, type ReactNode } from 'react';

/**
 * One command on a draft-and-publish document (a mega menu, a slider) in a dialog: the refusal, and
 * Reload in place of the verb when the document moved on under the admin.
 */
export function DocumentDialog({
  title,
  confirm,
  labels,
  destructive = false,
  form = false,
  pending,
  refusal,
  stale,
  onConfirm,
  onClose,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly labels: { readonly cancel: string; readonly reload: string };
  readonly destructive?: boolean;
  /** The dialog asks for a value: Enter confirms and the first field takes the focus. */
  readonly form?: boolean;
  readonly pending: boolean;
  readonly refusal: ReactNode;
  /** The document changed under the admin: only a reload helps. */
  readonly stale: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  const cancel = useRef<HTMLButtonElement>(null);
  const told = refusal === null ? null : <Banner tone="critical">{refusal}</Banner>;
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      {...(form ? {} : { initialFocus: cancel })}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose}>
            {labels.cancel}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {labels.reload}
            </Button>
          ) : (
            <Button
              variant={destructive ? 'destructive-solid' : 'primary'}
              loading={pending}
              onClick={onConfirm}
            >
              {confirm}
            </Button>
          )}
        </>
      }
    >
      {form ? (
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (!stale) onConfirm();
          }}
        >
          {told}
          {children}
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          {told}
          {children}
        </div>
      )}
    </Dialog>
  );
}
