'use client';

import {
  BackLink,
  Banner,
  Button,
  Dialog,
  SaveBar,
  SettingCheckbox,
  SettingInput,
  SettingRow,
  SettingsConflictBanner,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useLiveErrors,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { listText } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  isNoteFailure,
  requestLabel,
  requestOf,
  ReviewNoteField,
  trimmedNote,
  useAlreadyPending,
  useSentForApproval,
  useSentForReview,
} from '../shared/review-note.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { groupByResource, humanise } from './role-name.ts';
import type { RoleCatalogue, RoleRecord } from './types.ts';

const MAX_NAME = 80;
const MAX_KEYS = 40;
const CONTROL = /[\p{Cc}‎‏‪-‮⁦-⁩]/u;

/** Answers that mean the role went away or became read-only meanwhile: the page is reloaded. */
const RELOAD: ReadonlySet<string> = new Set(['role.unknown', 'role.read-only']);
const NAME_ROW = 'setting-role-name';

/** Someone saved the role first: the saved role as it is now, and how the draft differs. */
interface Conflict {
  readonly version: number;
  readonly name: string;
  readonly keys: readonly string[];
}

interface Written {
  readonly code: string;
  readonly roleId: string;
}

/** B3 / B4: create, edit, duplicate or delete a custom platform role. */
export function RoleEditor({
  role,
  catalogue,
  csrfToken,
  initialName,
  initialKeys,
}: {
  /** The custom role being edited; absent when creating (also when duplicating). */
  readonly role?: RoleRecord;
  readonly catalogue: RoleCatalogue;
  readonly csrfToken: string;
  readonly initialName: string;
  readonly initialKeys: readonly string[];
}) {
  const locale = useLocale();
  const t = useTranslations('identity.roles');
  const root = useTranslations();
  const chrome = useSettingsChrome();
  const router = useRouter();
  // A platform role change asks for the admin's two-step code in place (#491).
  const callGuarded = useGuardedCall();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState(initialName);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(initialKeys));
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [serverNameFails, setServerNameFails] = useState(0);
  const [done, setDone] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The version the editor last read; a stale answer moves it to the saved one (draft kept).
  const [version, setVersion] = useState(role?.version ?? 0);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [comparing, setComparing] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  const sentForApproval = useSentForApproval();
  const alreadyPending = useAlreadyPending();
  const review = useTranslations('review-note');
  // The delete dialog's own note: a delete waits for approval where the Market reviews people.
  const [deleteNote, setDeleteNote] = useState('');
  const [deleteNoteError, setDeleteNoteError] = useState<'required' | 'rejected' | null>(null);

  const editing = role !== undefined;
  // Creating and editing a custom role are reviewed after; deleting one waits for approval.
  const reviewed = catalogue.review?.reviewed === true;
  const keyInfo = new Map(catalogue.keys.map((entry) => [entry.key, entry]));
  const groups = groupByResource(catalogue.keys.map((entry) => entry.key));
  const canDelete = editing && role.actions.delete.allowed;
  const initialSet = new Set(initialKeys);
  const keyChanged = (key: string) => selected.has(key) !== initialSet.has(key);
  const nameChanged = name !== initialName;
  const count =
    (nameChanged ? 1 : 0) + catalogue.keys.filter((entry) => keyChanged(entry.key)).length;

  // The name is checked as it is typed or left; `nameError` holds what only the server can say
  // (a taken name). The save bar counts what shows, so Save stays off until the name is right.
  const trimmedNow = name.trim();
  const nameRule =
    trimmedNow === ''
      ? 'name-required'
      : trimmedNow.length > MAX_NAME || CONTROL.test(trimmedNow)
        ? 'name-invalid'
        : null;
  const live = useLiveErrors<'name'>(nameRule === null ? [] : ['name']);
  const shownError =
    nameError ?? (live.has('name') && nameRule !== null ? t(`editor.${nameRule}`) : null);

  function discard() {
    live.reset();
    setName(initialName);
    setSelected(new Set(initialKeys));
    setNameError(null);
    setProblem(null);
    setConflict(null);
    setComparing(false);
    setNote('');
    setNoteError(null);
  }

  function messageFor(code: string): string {
    if (t.has(`reason.${code}`)) return t(`reason.${code}`);
    if (root.has(`identity.members.reason.${code}`)) return root(`identity.members.reason.${code}`);
    if (root.has(`identity.error.${code}`)) return root(`identity.error.${code}`);
    return root('identity.error.unknown');
  }

  async function run(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function toggle(key: string, on: boolean) {
    // A new edit after a save is unsaved again: the leave guard covers it.
    setDone(false);
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  /** Reads the role again after a stale answer; the draft stays as typed. */
  async function adoptSaved() {
    if (!editing) return;
    const fresh = await callApi<RoleCatalogue>('GET', 'identity/admin/roles');
    if (!fresh.ok) {
      if (fresh.failure.status === 401) router.replace('/session-ended');
      else setProblem(messageFor(fresh.failure.code));
      return;
    }
    const saved = fresh.body.items.find((item) => item.roleId === role.roleId);
    if (saved === undefined || saved.kind !== 'custom' || saved.name === null) {
      router.refresh();
      setProblem(messageFor('role.unknown'));
      return;
    }
    setVersion(saved.version);
    setConflict({ version: saved.version, name: saved.name, keys: saved.permissionKeys });
    setComparing(false);
  }

  async function fail(failure: ApiFailure) {
    if (failure.status === 401) {
      router.replace('/session-ended');
      return;
    }
    if (failure.code === 'conflict.stale') {
      await adoptSaved();
      return;
    }
    if (reviewed && isNoteFailure(failure)) {
      setNoteError(note.trim() === '' ? 'required' : 'rejected');
      return;
    }
    if (failure.code === 'validation.failed') {
      const fields = failure.details?.fields ?? [];
      if (fields.some((field) => field.path === 'name')) {
        setNameError(t('editor.name-invalid'));
        setServerNameFails((n) => n + 1);
      } else setProblem(messageFor('unknown'));
      return;
    }
    if (failure.code === 'role.name-taken') {
      setNameError(t('reason.role.name-taken'));
      setServerNameFails((n) => n + 1);
      return;
    }
    if (RELOAD.has(failure.code)) router.refresh();
    setProblem(messageFor(failure.code));
  }

  async function submit() {
    setNameError(null);
    setNoteError(null);
    setProblem(null);
    setConflict(null);
    const trimmed = name.trim();
    if (nameRule !== null) {
      live.attempt();
      return;
    }
    // An edit that changes nothing opens no request: no note is asked for or sent. A creation
    // always opens one where reviewed.
    const noted = reviewed && (!editing || count > 0);
    const sentNote = noted ? trimmedNote(note) : null;
    if (noted && sentNote === null) {
      setNoteError('required');
      return;
    }
    if (selected.size > MAX_KEYS) {
      setProblem(t('editor.too-many', { max: MAX_KEYS }));
      return;
    }
    await run(async () => {
      const body = { name: trimmed, permissionKeys: [...selected].sort() };
      const result = editing
        ? await callGuarded<Written>(
            'PUT',
            `identity/admin/roles/${role.roleId}`,
            {
              ...body,
              expectedVersion: version,
              ...(sentNote === null ? {} : { note: sentNote }),
            },
            csrfToken,
          )
        : await callGuarded<Written>(
            'POST',
            'identity/admin/roles',
            sentNote === null ? body : { ...body, note: sentNote },
            csrfToken,
          );
      // The admin closed the code dialog: the editor stays as it was.
      if (isStepUpCancelled(result)) return;
      if (!result.ok) {
        await fail(result.failure);
        return;
      }
      // Saved: leaving this page is no longer a loss.
      setDone(true);
      if (editing) {
        setNote('');
        toast.success(t('editor.saved'));
        sentForReview(result.body);
        router.refresh();
      } else {
        // The page of the new role shows the outcome, and the review it opened.
        toast.flash('success', t('editor.saved'));
        const request = requestOf(result.body);
        if (request !== null) {
          toast.flash('info', review('sent', { number: requestLabel(request) }));
        }
        router.push(`/settings/roles/${result.body.roleId}`);
      }
    });
  }

  async function remove() {
    if (!editing) return;
    setDeleteNoteError(null);
    // Where people is reviewed the delete waits for approval: a note is asked for and sent.
    const sentNote = reviewed ? trimmedNote(deleteNote) : null;
    if (reviewed && sentNote === null) {
      setDeleteNoteError('required');
      return;
    }
    await run(async () => {
      const result = await callGuarded<Written>(
        'DELETE',
        `identity/admin/roles/${role.roleId}`,
        sentNote === null
          ? { expectedVersion: version }
          : { expectedVersion: version, note: sentNote },
        csrfToken,
      );
      if (isStepUpCancelled(result)) return;
      if (!result.ok && reviewed && isNoteFailure(result.failure)) {
        setDeleteNoteError(deleteNote.trim() === '' ? 'required' : 'rejected');
        return;
      }
      setConfirmDelete(false);
      if (!result.ok) {
        const pending = alreadyPending(result.failure);
        if (pending !== null) {
          setProblem(pending);
          return;
        }
        await fail(result.failure);
        return;
      }
      setDeleteNote('');
      // 202: the delete waits for another admin's approval; the role stays as it is. The answer
      // also names its code and role, so only its request is passed on as the proposal.
      if (result.status === 202 && sentForApproval({ request: requestOf(result.body) })) {
        router.refresh();
        return;
      }
      router.push('/settings/roles');
    });
  }

  function labelOf(key: string): string {
    return root.has(`permission.${key}.label`)
      ? root(`permission.${key}.label`)
      : humanise(key.split('.').slice(2).join(' '));
  }
  // Text only (no markup from the saved role's name): what differs between the saved role and the draft.
  const onlySaved = conflict?.keys.filter((key) => !selected.has(key)) ?? [];
  const onlyDraft =
    conflict === null ? [] : [...selected].filter((key) => !conflict.keys.includes(key));
  const trimmedName = name.trim();

  const banners = [
    shownError === null ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={root('settings.errors.title', { count: 1 })}
        items={[{ id: NAME_ROW, label: t('editor.name'), reason: shownError }]}
        focusSignal={live.attempts + serverNameFails}
      />
    ),
    conflict === null ? null : (
      <div key="conflict" className="flex flex-col gap-3">
        <SettingsConflictBanner
          title={t('conflict.title')}
          body={t('conflict.body')}
          compareLabel={comparing ? t('conflict.hide') : t('conflict.compare')}
          onCompare={() => setComparing((open) => !open)}
        />
        {comparing ? (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
            {conflict.name === trimmedName ? null : (
              <p>{t('conflict.name', { saved: conflict.name, yours: trimmedName })}</p>
            )}
            <p>
              {onlySaved.length === 0
                ? t('conflict.saved-none')
                : t('conflict.saved-only', { keys: listText(onlySaved.map(labelOf), locale) })}
            </p>
            <p>
              {onlyDraft.length === 0
                ? t('conflict.yours-none')
                : t('conflict.yours-only', { keys: listText(onlyDraft.map(labelOf), locale) })}
            </p>
          </div>
        ) : null}
      </div>
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {problem}
      </Banner>
    ),
  ].filter((node) => node !== null);

  return (
    <div className="flex flex-col gap-2">
      <BackLink href="/settings/roles" label={t('back')} />
      <SettingsPage
        title={editing ? t('editor.title-edit') : t('editor.title-create')}
        banner={
          banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
        }
        onSubmit={() => void submit()}
        dirty={!done && count > 0}
        dirtyCount={count}
        leave={chrome.leave}
        saveBar={
          <SaveBar
            {...chrome.saveBar({
              count,
              showEmpty: !editing,
              errorCount: shownError === null ? 0 : 1,
              saving: pending,
              onDiscard: discard,
              saveLabel: editing ? t('editor.save') : t('editor.create'),
            })}
          />
        }
      >
        <SettingsSection title={t('editor.section-name')}>
          <SettingRow
            id={NAME_ROW}
            label={t('editor.name')}
            help={t('editor.name-help', { max: MAX_NAME })}
            changed={nameChanged}
            error={shownError ?? undefined}
          >
            <SettingInput
              maxLength={MAX_NAME}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setDone(false);
                setNameError(null);
              }}
              onBlur={() => live.touch('name')}
            />
          </SettingRow>
        </SettingsSection>
        {reviewed ? (
          <SettingsSection title={t('editor.section-note')}>
            <div className="px-5 py-4">
              <ReviewNoteField
                value={note}
                onChange={(next) => {
                  setNote(next);
                  setDone(false);
                  setNoteError(null);
                }}
                error={noteError ?? undefined}
                disabled={pending}
              />
            </div>
          </SettingsSection>
        ) : null}
        <p className="text-fg-muted" aria-live="polite">
          {t('selected', { selected: selected.size, total: catalogue.keys.length })}
        </p>
        {groups.map(([resource, keys]) => (
          <SettingsSection
            key={resource}
            title={
              root.has(`permission.resource.${resource}`)
                ? root(`permission.resource.${resource}`)
                : humanise(resource.split('.')[1] ?? resource)
            }
          >
            {keys.map((key) => {
              const info = keyInfo.get(key);
              const locked = info === undefined || !info.grantable;
              const label = labelOf(key);
              return (
                <SettingRow
                  key={key}
                  label={label}
                  {...(info?.protected === true
                    ? { help: t('editor.protected-help') }
                    : locked
                      ? { help: t('editor.not-grantable-help') }
                      : {})}
                  changed={keyChanged(key)}
                  disabled={locked || pending}
                >
                  <SettingCheckbox
                    checked={selected.has(key)}
                    onChange={(event) => toggle(key, event.target.checked)}
                  />
                </SettingRow>
              );
            })}
          </SettingsSection>
        ))}
        {canDelete ? (
          <SettingsSection
            variant="danger"
            title={root('settings.danger.title')}
            description={t('editor.delete-body')}
          >
            <SettingRow label={t('editor.delete')} plain>
              <Button
                variant="destructive"
                type="button"
                disabled={pending}
                onClick={() => setConfirmDelete(true)}
              >
                {t('editor.delete')}
              </Button>
            </SettingRow>
          </SettingsSection>
        ) : null}
        <Dialog
          open={confirmDelete}
          title={t('editor.delete-title', { name: initialName })}
          onClose={() => {
            if (!pending) {
              setConfirmDelete(false);
              setDeleteNoteError(null);
            }
          }}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => setConfirmDelete(false)}
              >
                {t('editor.keep')}
              </Button>
              <Button variant="destructive-solid" loading={pending} onClick={() => void remove()}>
                {/* Where people is reviewed the delete only asks a second admin to approve it. */}
                {reviewed ? t('editor.delete-request') : t('editor.delete-confirm')}
              </Button>
            </>
          }
        >
          {reviewed ? (
            <>
              <p>{t('editor.delete-requested-body')}</p>
              <ReviewNoteField
                value={deleteNote}
                onChange={(next) => {
                  setDeleteNote(next);
                  setDeleteNoteError(null);
                }}
                error={deleteNoteError ?? undefined}
                disabled={pending}
                approval
              />
            </>
          ) : (
            <p>{t('editor.delete-body')}</p>
          )}
        </Dialog>
      </SettingsPage>
    </div>
  );
}
