'use client';

import {
  Button,
  ConfirmAction,
  Dialog,
  RadioGroup,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { GroupRuleFields } from './group-rule-fields.tsx';
import { RulePreviewNote, useRulePreview } from './group-rule-preview.tsx';
import { EMPTY_RULE_FORM, readRuleForm, ruleFormOf, ruleKey, type RuleForm } from './group-rule.ts';
import {
  GROUP_DESCRIPTION_MAX,
  GROUP_NAME_MAX,
  type CustomerGroup,
  type GroupKind,
} from './groups-types.ts';

/** The message key (under `customers.groups.error`) of a refused group change. */
export function groupProblemOf(failure: ApiFailure): string {
  switch (failure.code) {
    case 'customers.group-name-taken':
      return 'name-taken';
    case 'customers.group-limit-reached':
      return 'limit';
    case 'customers.group-not-found':
      return 'not-found';
    case 'customers.conflict':
      return 'conflict';
    case 'validation.failed':
      return 'invalid';
    case 'request.csrf':
      return 'csrf';
    case 'access.denied':
      return 'denied';
    default:
      return failure.status === 403 ? 'denied' : 'unavailable';
  }
}

/**
 * New group…, Rename… and, for a group with conditions, Edit… (customers management phase 2a,
 * marketing plan PR 5.2): a name (1 to 80 characters, one per Market whatever its case) and an
 * optional description (at most 500). The help line says a group is a label for admins, so no
 * personal data goes in it. A new group is manual or has conditions, which never changes later;
 * with conditions the dialog says how many customers meet them now, before they are saved. A
 * change sends the version read; a stale one says another admin changed the group first.
 */
export function GroupDialog({
  open,
  group,
  canReadAreas,
  csrfToken,
  onClose,
  onSaved,
}: {
  readonly open: boolean;
  /** The group to change; null makes a new one. */
  readonly group: CustomerGroup | null;
  /** The admin can read the delivery areas (`sellers.seller.view`). */
  readonly canReadAreas: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (group: CustomerGroup) => void;
}) {
  const t = useTranslations('customers.groups');
  const [kind, setKind] = useState<GroupKind>('manual');
  const [ruleForm, setRuleForm] = useState<RuleForm>(EMPTY_RULE_FORM);
  const [checked, setChecked] = useState(false);
  // Counts refused saves: each one takes the admin to the first field to correct.
  const [refusals, setRefusals] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const [start, setStart] = useState('');
  const noteId = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const read = open && kind === 'rule' ? readRuleForm(ruleForm) : null;
  const rule = read?.ok === true ? read.rule : null;
  const ruleChanged = rule !== null && (!group?.rule || ruleKey(rule) !== ruleKey(group.rule));
  const { preview, retry } = useRulePreview(rule, group?.groupId ?? null, csrfToken);
  const counting = preview.state === 'loading';

  useEffect(() => {
    if (!open) return;
    setKind(group?.kind ?? 'manual');
    setRuleForm(group?.rule ? ruleFormOf(group.rule) : EMPTY_RULE_FORM);
    setStart('');
    setChecked(false);
    setName(group?.name ?? '');
    setDescription(group?.description ?? '');
    setNameError(null);
    setError(null);
  }, [open, group]);

  useEffect(() => {
    if (refusals > 0) {
      const first = formRef.current?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-rule-error]',
      );
      first?.focus();
      // The field's message sits under it: keep both clear of the pinned footer.
      first?.scrollIntoView?.({ block: 'center' });
    }
  }, [refusals]);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (busy.current || counting) return;
    setChecked(true);
    const cleanName = name.trim();
    if (cleanName === '') {
      setNameError(t('error.name-required'));
      setRefusals((count) => count + 1);
      return;
    }
    if (cleanName.length > GROUP_NAME_MAX) {
      setNameError(t('error.name-long', { max: GROUP_NAME_MAX }));
      setRefusals((count) => count + 1);
      return;
    }
    if (read?.ok === false) {
      setNameError(null);
      setRefusals((count) => count + 1);
      return;
    }
    const cleanDescription = description.trim();
    busy.current = true;
    setPending(true);
    setNameError(null);
    setError(null);
    const result =
      group === null
        ? await callApi<CustomerGroup>(
            'POST',
            'customers/admin/groups',
            {
              name: cleanName,
              ...(cleanDescription === '' ? {} : { description: cleanDescription }),
              ...(rule === null ? {} : { kind, rule }),
            },
            csrfToken,
          )
        : await callApi<CustomerGroup>(
            'PUT',
            `customers/admin/groups/${encodeURIComponent(group.groupId)}`,
            {
              expectedVersion: group.version,
              name: cleanName,
              description: cleanDescription === '' ? null : cleanDescription,
              ...(ruleChanged ? { rule } : {}),
            },
            csrfToken,
          );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t(group === null ? 'created' : 'renamed', { name: result.body.name }));
      onSaved(result.body);
      onClose();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const problem = groupProblemOf(result.failure);
    if (problem === 'name-taken') {
      setNameError(t('error.name-taken'));
      setRefusals((count) => count + 1);
    } else setError(t(`error.${problem}`, { max: result.failure.details?.max ?? 0 }));
  }

  const close = () => {
    if (!pending) onClose();
  };

  return (
    <Dialog
      open={open}
      title={t(group === null ? 'new-title' : kind === 'rule' ? 'edit-title' : 'rename-title')}
      size="form"
      onClose={close}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            softDisabled={counting}
            aria-describedby={kind === 'rule' ? noteId : undefined}
            onClick={() => void save()}
          >
            {group === null ? t('create') : t('save')}
          </Button>
        </>
      }
      // Beside the button, so the number is seen before saving however long the form is.
      actionsNote={
        kind === 'rule' ? (
          <RulePreviewNote
            id={noteId}
            preview={preview}
            changed={group !== null && ruleChanged}
            onRetry={retry}
          />
        ) : undefined
      }
    >
      <form
        ref={formRef}
        className="flex flex-col gap-4"
        onSubmit={(event) => void save(event)}
        noValidate
      >
        <TextField
          label={t('name')}
          value={name}
          maxLength={GROUP_NAME_MAX}
          required
          error={nameError ?? undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <TextAreaField
          label={t('description')}
          help={t('description-help')}
          optionalLabel={t('optional')}
          value={description}
          maxLength={GROUP_DESCRIPTION_MAX}
          rows={3}
          onChange={(event) => setDescription(event.target.value)}
        />
        {group === null ? (
          <RadioGroup
            legend={t('kind.legend')}
            name="kind"
            value={kind}
            disabled={pending}
            options={(['manual', 'rule'] as const).map((value) => ({
              value,
              label: t(`kind.${value}`),
              help: t(`kind.${value}-help`),
            }))}
            note={t('kind.note')}
            onChange={(value) => {
              setKind(value === 'rule' ? 'rule' : 'manual');
              setChecked(false);
            }}
          />
        ) : null}
        {kind === 'rule' ? (
          <GroupRuleFields
            form={ruleForm}
            errors={checked && read?.ok === false ? read.errors : {}}
            start={group === null ? { value: start, onChange: setStart } : null}
            canReadAreas={canReadAreas}
            disabled={pending}
            onChange={setRuleForm}
          />
        ) : null}
        {error === null ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * Archive… and Restore… of a group (level 2). Archiving keeps the members but takes no new ones,
 * and no promotion reaches the group any more, which the dialog says before it happens.
 */
export function GroupArchiveDialog({
  group,
  csrfToken,
  onClose,
  onSaved,
}: {
  /** Null closes the dialog. */
  readonly group: CustomerGroup | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (group: CustomerGroup) => void;
}) {
  const t = useTranslations('customers.groups');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const archiving = group !== null && !group.archived;

  useEffect(() => {
    if (group === null) setError(null);
  }, [group]);

  async function confirm() {
    if (group === null || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const result = await callApi<CustomerGroup>(
      'PUT',
      `customers/admin/groups/${encodeURIComponent(group.groupId)}`,
      { expectedVersion: group.version, archived: archiving },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t(archiving ? 'archived' : 'restored', { name: result.body.name }));
      onSaved(result.body);
      onClose();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setError(t(`error.${groupProblemOf(result.failure)}`, { max: 0 }));
  }

  return (
    <ConfirmAction
      open={group !== null}
      level={2}
      title={t(archiving ? 'archive-title' : 'restore-title', { name: group?.name ?? '' })}
      body={
        <p className="wrap-anywhere">
          {group?.kind === 'rule'
            ? t(archiving ? 'archive-body-rule' : 'restore-body-rule')
            : archiving
              ? t('archive-body', { count: group?.memberCount ?? 0 })
              : t('restore-body')}
        </p>
      }
      rowName={group?.name ?? ''}
      confirmLabel={t(archiving ? 'archive-confirm' : 'restore-confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      error={error}
      onConfirm={() => void confirm()}
      onCancel={() => {
        if (!pending) onClose();
      }}
    />
  );
}
