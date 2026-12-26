'use client';

import { Banner, Button, Dialog, FileButton, Icon, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { partsText } from '../shared/intl.ts';
import { languageProblemOf } from './errors.ts';
import { LEGAL_SIGN_OFFS_PATH, MAX_SIGN_OFF_FILE_BYTES, type LegalSignOff } from './types.ts';

const MAX_NAME = 120;

/** The file as base64, without a data-URL prefix. */
async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let at = 0; at < bytes.length; at += chunk) {
    binary += String.fromCharCode(...bytes.subarray(at, at + chunk));
  }
  return btoa(binary);
}

/** Today as an ISO date in UTC: the API checks the date against UTC, so the field does too. */
const today = (): string => new Date().toISOString().slice(0, 10);

const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * "Add sign-off" of the site's legal pages (ADR-0068 decision 7): the lawyer agrees to the English
 * pages and to showing them in English only, once for every language. It takes the lawyer's name,
 * the date on the approval and the approval file (a PDF of at most 5 MiB). `legalVersion` names the
 * English the admin was shown: the server refuses the sign-off when a page changed since, and a
 * later change voids it. Refusals are shown in the dialog; the API decides every rule, the checks
 * here only save a round trip.
 */
export function LegalSignOffDialog({
  legalVersion,
  csrfToken,
  onClose,
  onSigned,
}: {
  /** Null while the dialog is closed. */
  readonly legalVersion: string | null;
  readonly csrfToken: string;
  /** `outdated`: the English changed meanwhile, so what the page shows is old. */
  readonly onClose: (outdated: boolean) => void;
  readonly onSigned: (signOff: LegalSignOff) => void;
}) {
  const t = useTranslations('languages.sign-off');
  const locale = useLocale();
  const errors = useTranslations('languages.error');
  const [name, setName] = useState('');
  const [signedOn, setSignedOn] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fields, setFields] = useState<{ name?: string; date?: string; file?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  // The English changed after it was shown: this dialog can only be closed.
  const [outdated, setOutdated] = useState(false);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);

  const reset = () => {
    setName('');
    setSignedOn('');
    setFile(null);
    setFields({});
    setProblem(null);
    setOutdated(false);
  };
  const close = () => {
    if (inFlight.current) return;
    reset();
    onClose(outdated);
  };

  const pick = (files: FileList | null) => {
    const picked = files?.[0] ?? null;
    if (picked === null) return;
    setFile(picked);
    setFields((current) => ({ ...current, file: undefined }));
  };

  async function send() {
    if (inFlight.current || outdated || legalVersion === null) return;
    const issues: { name?: string; date?: string; file?: string } = {};
    const lawyer = name.trim();
    if (lawyer === '' || lawyer.length > MAX_NAME) issues.name = t('name-error');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(signedOn) || signedOn > today()) issues.date = t('date-error');
    if (file === null) issues.file = t('file-missing');
    else if (file.size > MAX_SIGN_OFF_FILE_BYTES) issues.file = errors('file-too-large');
    else if (file.size === 0) issues.file = errors('file-type');
    setFields(issues);
    if (Object.keys(issues).length > 0 || file === null) return;
    inFlight.current = true;
    setSending(true);
    setProblem(null);
    try {
      const result = await callApi<LegalSignOff>(
        'POST',
        LEGAL_SIGN_OFFS_PATH,
        { legalVersion, lawyerName: lawyer, signedOn, file: await base64Of(file) },
        csrfToken,
      );
      if (result.ok) {
        reset();
        onSigned(result.body);
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      const field = result.failure.details?.fields?.[0]?.path;
      if (result.failure.code === 'validation.failed' && field === 'file') {
        setFields({ file: errors('file-type') });
        return;
      }
      setOutdated(result.failure.code === 'languages.legal-english-changed');
      setProblem(errors(languageProblemOf(result.failure)));
    } catch {
      setProblem(errors('unknown'));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <Dialog
      open={legalVersion !== null}
      size="form"
      title={t('title')}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" disabled={sending} onClick={close}>
            {t('cancel')}
          </Button>
          <Button loading={sending} disabled={outdated} onClick={() => void send()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('body')}</p>
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        <TextField
          name="lawyerName"
          label={t('name')}
          autoComplete="off"
          maxLength={MAX_NAME}
          disabled={sending}
          value={name}
          error={fields.name}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          name="signedOn"
          type="date"
          label={t('date')}
          max={today()}
          disabled={sending}
          value={signedOn}
          error={fields.date}
          onChange={(event) => setSignedOn(event.target.value)}
        />
        <div className="flex flex-col gap-2">
          <span id="sign-off-file-label" className="text-sm font-medium text-fg">
            {t('file')}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {file === null ? null : (
              <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-fg">
                <Icon name="file" className="shrink-0 text-icon" />
                <span className="min-w-0 break-words">
                  {partsText([file.name, sizeOf(file.size)], locale)}
                </span>
              </span>
            )}
            <FileButton
              accept=".pdf,application/pdf"
              disabled={sending}
              onFiles={pick}
              aria-labelledby="sign-off-file-label"
              aria-describedby={
                fields.file === undefined
                  ? 'sign-off-file-help'
                  : 'sign-off-file-help sign-off-file-error'
              }
              {...(fields.file === undefined ? {} : { 'aria-invalid': true })}
            >
              {t(file === null ? 'choose' : 'replace')}
            </FileButton>
          </div>
          <p id="sign-off-file-help" className="text-sm text-fg-muted">
            {t('file-help')}
          </p>
          {fields.file === undefined ? null : (
            <p id="sign-off-file-error" className="text-sm text-critical-fg">
              {fields.file}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
