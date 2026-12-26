'use client';

import { Banner, Button, ConfirmAction, Dialog, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { IssuerProblem } from './errors.ts';
import {
  API_ISSUERS,
  CONTACT_KINDS,
  CONTACT_MAX,
  CONTACTS_MAX,
  type ContactKind,
  type IssuerContact,
  type IssuerDetail,
} from './types.ts';
import { useIssuerCall } from './use-issuer-call.ts';

type ContactIssuer = Pick<IssuerDetail, 'issuerId' | 'version' | 'displayName' | 'state'>;

const done = (issuerId: string, what: string) =>
  window.location.assign(`/certificates/issuers/${issuerId}?done=${what}`);

const INVALID = 'certificates.issuers.error.invalid';
/** A refusal of the typed contact itself: shown on its field, not above the form. */
const onField = (problem: IssuerProblem | null) =>
  problem?.key === INVALID || problem?.key === 'certificates.issuers.error.contact-exists';

/**
 * The registered contacts of an issuer (certification design 3.2 rule 7): the only ones a reviewer
 * may confirm a certificate through. An editor adds one or removes one; a contact is never edited.
 */
export function IssuerContacts({
  issuer,
  contacts,
  canEdit,
  csrfToken,
}: {
  readonly issuer: ContactIssuer;
  readonly contacts: readonly IssuerContact[];
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('certificates.issuers.contacts');
  const headingId = useId();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<IssuerContact | null>(null);
  const full = contacts.length >= CONTACTS_MAX;
  const canAdd = canEdit && issuer.state !== 'derecognised';
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h3 id={headingId} className="font-semibold">
            {t('title')}
          </h3>
          <p className="text-sm text-fg-muted">{t('help')}</p>
        </div>
        {canAdd && !full ? (
          <Button variant="secondary" className="max-sm:w-full" onClick={() => setAdding(true)}>
            {t('add')}
          </Button>
        ) : null}
      </div>
      {canAdd && full ? (
        <p className="text-sm text-fg-muted">{t('full', { max: CONTACTS_MAX })}</p>
      ) : null}
      {contacts.length === 0 ? (
        <p className="text-fg-muted">
          {t(
            issuer.state === 'derecognised'
              ? 'empty-derecognised'
              : canEdit
                ? 'empty'
                : 'empty-view',
          )}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {contacts.map((contact) => (
            <li
              key={contact.contactId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm text-fg-muted">{t(`kind.${contact.kind}`)}</p>
                <p className="wrap-anywhere">
                  <bdi dir="ltr">{contact.value}</bdi>
                </p>
              </div>
              {canEdit ? (
                <Button
                  variant="destructive"
                  aria-label={t('remove-for', { value: contact.value })}
                  onClick={() => setRemoving(contact)}
                >
                  {t('remove')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <AddContactDialog issuer={issuer} csrfToken={csrfToken} onClose={() => setAdding(false)} />
      ) : null}
      {removing === null ? null : (
        <RemoveContactDialog
          issuer={issuer}
          contact={removing}
          csrfToken={csrfToken}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}

function AddContactDialog({
  issuer,
  csrfToken,
  onClose,
}: {
  readonly issuer: ContactIssuer;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('certificates.issuers.contacts');
  const tr = useTranslations();
  const formId = useId();
  const [kind, setKind] = useState<ContactKind>('email-domain');
  const [value, setValue] = useState('');
  const [checked, setChecked] = useState(false);
  const call = useIssuerCall(csrfToken);
  const trimmed = value.trim();
  // The API decides what a valid contact is; its refusal is shown on the field it is about.
  const refused = onField(call.problem);
  const form = useRef<HTMLFormElement>(null);
  const toField = () => form.current?.querySelector('input')?.focus();
  const valueError =
    checked && trimmed === ''
      ? t('value-required')
      : trimmed.length > CONTACT_MAX
        ? t('value-long')
        : call.problem !== null && refused
          ? call.problem.key === INVALID
            ? t(`invalid.${kind}`)
            : tr(call.problem.key)
          : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (trimmed === '' || trimmed.length > CONTACT_MAX) {
      toField();
      return;
    }
    const answer = await call.run<unknown>('POST', `${API_ISSUERS}/${issuer.issuerId}/contacts`, {
      version: issuer.version,
      kind,
      value: trimmed,
    });
    if (answer.ok) done(issuer.issuerId, 'contact-added');
    else if (onField(answer.problem)) toField();
  }

  return (
    <Dialog
      open
      title={t('add-title')}
      onClose={() => {
        if (!call.pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {call.problem?.reload === true ? (
            <Button onClick={() => window.location.reload()}>{t('reload')}</Button>
          ) : (
            <Button type="submit" form={formId} loading={call.pending} disabled={call.pending}>
              {t('add')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={formId}
        ref={form}
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
        noValidate
      >
        <div aria-live="polite">
          {call.problem === null || refused ? null : (
            <Banner tone="critical">{tr(call.problem.key)}</Banner>
          )}
        </div>
        <Banner tone="attention">{t('source-note', { name: issuer.displayName })}</Banner>
        <Select
          label={t('kind-label')}
          required
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as ContactKind);
            call.clear();
          }}
          options={CONTACT_KINDS.map((option) => ({ value: option, label: t(`kind.${option}`) }))}
        />
        <TextField
          label={t(`kind.${kind}`)}
          required
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            call.clear();
          }}
          help={t(`value-help.${kind}`)}
          error={valueError}
          announceError
          autoComplete="off"
          spellCheck={false}
        />
      </form>
    </Dialog>
  );
}

function RemoveContactDialog({
  issuer,
  contact,
  csrfToken,
  onClose,
}: {
  readonly issuer: ContactIssuer;
  readonly contact: IssuerContact;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('certificates.issuers.contacts');
  const tr = useTranslations();
  const call = useIssuerCall(csrfToken);

  const stale = call.problem?.reload === true;

  async function remove() {
    const answer = await call.run<unknown>(
      'POST',
      `${API_ISSUERS}/${issuer.issuerId}/contacts/${contact.contactId}/retire`,
      { version: issuer.version },
    );
    if (answer.ok) done(issuer.issuerId, 'contact-removed');
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('remove-title', { value: contact.value })}
      body={issuer.state === 'derecognised' ? t('remove-body-derecognised') : t('remove-body')}
      rowName={contact.value}
      confirmLabel={t('remove')}
      cancelLabel={t('cancel')}
      pending={call.pending}
      confirmDisabled={stale}
      error={call.problem === null ? null : tr(call.problem.key)}
      onConfirm={() => void remove()}
      // Once the page is out of date, closing the question shows the list as it is now.
      onCancel={() => (stale ? window.location.reload() : onClose())}
    />
  );
}
