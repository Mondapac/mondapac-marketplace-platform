'use client';

import {
  Button,
  Card,
  ConfirmAction,
  Dialog,
  SearchSelect,
  toast,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { CaseTextDialog } from './case-text-dialog.tsx';
import type { DisputeCaseWork, OwnerCandidates } from './case-types.ts';

/** The newest notes shown before "Show older notes". */
const FIRST_NOTES = 5;

/**
 * Who looks after the case, and the admins' own notes. The owner is one admin who may see disputes;
 * notes are written once, shown as plain text and never part of the evidence pack.
 */
export function OwnerNotesCard({
  work,
  zone,
  csrfToken,
  onChanged,
}: {
  readonly work: DisputeCaseWork;
  readonly zone: string;
  readonly csrfToken: string;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('disputes.owner');
  const tn = useTranslations('disputes.notes');
  const tp = useTranslations('disputes');
  const locale = useLocale();
  const [choosing, setChoosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [allNotes, setAllNotes] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const ownerHeading = useRef<HTMLHeadingElement>(null);
  const firstOlder = useRef<HTMLLIElement>(null);
  const acted = useRef(false);
  const { owner, notes } = work;

  // The button that was used may be gone with the new owner: focus then goes to the heading.
  useEffect(() => {
    if (acted.current && document.activeElement === document.body) ownerHeading.current?.focus();
    acted.current = false;
  }, [owner.version]);
  useEffect(() => {
    if (allNotes) firstOlder.current?.focus();
  }, [allNotes]);
  const ownerName =
    owner.accountId === null
      ? null
      : (owner.name ?? tp('another-admin', { id: shortId(owner.accountId) }));

  /** Saves the next owner; the answer tells the dialog that asked whether it may close. */
  async function save(next: string | null): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError(null);
    const result = await callApi(
      'PUT',
      `commission-payouts/admin/disputes/${encodeURIComponent(work.disputeId)}/owner`,
      { owner: next, version: owner.version },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      acted.current = true;
      toast.success(t(next === null ? 'removed' : 'saved'));
      onChanged();
      return true;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return false;
    }
    if (code === 'commission-payouts.version-conflict') {
      onChanged();
      setError(t('error.stale'));
      return true;
    }
    setError(
      t(
        code === 'commission-payouts.dispute.owner-not-allowed'
          ? 'error.not-allowed'
          : status === 403
            ? 'error.denied'
            : 'error.unavailable',
      ),
    );
    return false;
  }

  const shown = notes === null ? [] : allNotes ? notes : notes.slice(0, FIRST_NOTES);
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        <h3 ref={ownerHeading} tabIndex={-1} className="font-semibold text-fg outline-none">
          {t('heading')}
        </h3>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 wrap-anywhere">
            {ownerName === null ? (
              <span className="text-fg-muted">{t('none')}</span>
            ) : (
              <>
                <bdi>{ownerName}</bdi>
                {owner.isYou ? ` (${t('you')})` : ''}
              </>
            )}
          </p>
          {work.canFollowUp ? (
            <div className="flex flex-wrap gap-2">
              {owner.accountId === null ? (
                <Button variant="secondary" loading={pending} onClick={() => void save('me')}>
                  {t('assign-me')}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setChoosing(true);
                }}
              >
                {t(owner.accountId === null ? 'choose' : 'change')}
              </Button>
              {owner.accountId === null ? null : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setError(null);
                    setRemoving(true);
                  }}
                >
                  {t('remove')}
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {error === null || choosing || removing ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-fg">{tn('title')}</h3>
          {work.canFollowUp && notes !== null ? (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              {tn('add')}
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-fg-muted">{tn('help')}</p>
        {notes === null ? (
          <p className="text-sm text-fg-muted">{tn('not-loaded')}</p>
        ) : notes.length === 0 ? (
          <p className="text-fg-muted">{tn('empty')}</p>
        ) : (
          <ol className="flex flex-col divide-y divide-line-row" aria-label={tn('list-label')}>
            {shown.map((note, index) => (
              <li
                key={note.noteId}
                ref={index === FIRST_NOTES ? firstOlder : undefined}
                tabIndex={index === FIRST_NOTES ? -1 : undefined}
                className="flex flex-col gap-1 py-3 outline-none first:pt-0 last:pb-0"
              >
                <p className="text-sm text-fg-muted">
                  {tn('by', {
                    author: note.byYou ? tp('you') : (note.authorName ?? tn('former-admin')),
                    time: shortInstantInZone(note.createdAt, locale, zone),
                  })}
                </p>
                {note.body === null ? (
                  <p className="text-fg-muted italic">{tn('erased')}</p>
                ) : (
                  <p className="whitespace-pre-wrap wrap-anywhere">{note.body}</p>
                )}
              </li>
            ))}
          </ol>
        )}
        {notes !== null && shown.length < notes.length ? (
          <div>
            <Button variant="secondary" onClick={() => setAllNotes(true)}>
              {tn('older')}
            </Button>
          </div>
        ) : null}
      </div>
      <ChooseOwnerDialog
        open={choosing}
        current={owner.accountId}
        pending={pending}
        error={error}
        onSave={(accountId) =>
          void save(accountId).then((done) => {
            if (done) setChoosing(false);
          })
        }
        onClose={() => {
          setChoosing(false);
          setError(null);
        }}
      />
      <ConfirmAction
        open={removing}
        level={2}
        title={t('remove-title', { name: ownerName ?? '' })}
        body={t('remove-body')}
        rowName={ownerName ?? ''}
        confirmLabel={t('remove-confirm')}
        cancelLabel={t('cancel')}
        pending={pending}
        error={error}
        onConfirm={() =>
          void save(null).then((done) => {
            if (done) setRemoving(false);
          })
        }
        onCancel={() => {
          setRemoving(false);
          setError(null);
        }}
      />
      <CaseTextDialog
        open={adding}
        title={tn('add-title')}
        label={tn('field')}
        help={tn('field-help')}
        saveLabel={tn('save')}
        save={(body) =>
          callApi(
            'POST',
            `commission-payouts/admin/disputes/${encodeURIComponent(work.disputeId)}/notes`,
            { body },
            csrfToken,
          )
        }
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          toast.success(tn('added'));
          onChanged();
        }}
      />
    </Card>
  );
}

function ChooseOwnerDialog({
  open,
  current,
  pending,
  error,
  onSave,
  onClose,
}: {
  readonly open: boolean;
  readonly current: string | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSave: (accountId: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('disputes.owner');
  const tp = useTranslations('disputes');
  const [options, setOptions] = useState<readonly SearchSelectOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<SearchSelectOption | null>(null);
  const [missing, setMissing] = useState(false);

  async function load() {
    setFailed(false);
    setOptions(null);
    const result = await callApi<OwnerCandidates>('GET', 'commission-payouts/admin/dispute-owners');
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      setFailed(true);
      return;
    }
    const all = result.body.admins.map((admin) => {
      const name = admin.name ?? tp('another-admin', { id: shortId(admin.accountId) });
      return { value: admin.accountId, label: admin.isYou ? `${name} (${t('you')})` : name };
    });
    setOptions(all);
    setPicked(all.find((option) => option.value === current) ?? null);
  }
  // Read each time the dialog opens, so an admin who just got the key is in the list.
  const read = useRef(load);
  read.current = load;
  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setMissing(false);
    void read.current();
  }, [open]);

  const close = () => {
    if (!pending) onClose();
  };
  return (
    <Dialog
      open={open}
      title={t('dialog-title')}
      onClose={close}
      size="form"
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            onClick={() => (picked === null ? setMissing(true) : onSave(picked.value))}
          >
            {t('dialog-save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchSelect
          label={t('dialog-label')}
          help={t('dialog-help')}
          options={options ?? []}
          loading={options === null && !failed}
          loadError={failed ? t('dialog-load-failed') : undefined}
          onRetry={() => void load()}
          error={missing ? t('dialog-required') : undefined}
          value={picked}
          onChange={(option) => {
            setPicked(option);
            setMissing(false);
          }}
        />
        {error === null ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
