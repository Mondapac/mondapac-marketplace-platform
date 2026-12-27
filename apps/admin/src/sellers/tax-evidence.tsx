'use client';

import { sizeText } from '../certificates/file-size.ts';
import { Button, FileButton, Icon, saveFile } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { readAsBase64 } from '../categories/import/import-model.ts';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import {
  EVIDENCE_ACCEPT,
  MAX_EVIDENCE,
  MAX_EVIDENCE_BYTES,
  taxProblemOf,
} from './tax-registration-model.ts';
import { taxRegistrationPath, type TaxEvidence } from './tax-registration-types.ts';

/** A file the API holds for this change; its name stays in the browser and is stored nowhere. */
export interface PickedEvidence {
  readonly id: string;
  readonly name: string;
  readonly byteSize: number;
}

/**
 * The evidence of a change: each file is sent, scanned and stored as it is chosen, and the change
 * then names it. A file no change uses is deleted by the API on its own.
 */
export function TaxEvidenceField({
  sellerId,
  csrfToken,
  files,
  onFiles,
  onBusy,
  error,
  disabled,
}: {
  readonly sellerId: string;
  readonly csrfToken: string;
  readonly files: readonly PickedEvidence[];
  readonly onFiles: (files: readonly PickedEvidence[]) => void;
  readonly onBusy: (busy: boolean) => void;
  readonly error?: string | undefined;
  readonly disabled: boolean;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('sellers.tax');
  const removal = useConfirmRemove();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const labelId = useId();
  const helpId = useId();
  const errorId = useId();
  const shown = problem ?? error;
  const choose = t(files.length === 0 ? 'evidence-choose' : 'evidence-another');

  function working(now: boolean) {
    setBusy(now);
    onBusy(now);
  }

  async function add(list: FileList | null) {
    const file = list?.[0];
    if (file === undefined || busy) return;
    setProblem(null);
    if (file.size > MAX_EVIDENCE_BYTES) return setProblem(t('error.file-size'));
    working(true);
    const data = await readAsBase64(file);
    if (data === null || data === '') {
      working(false);
      return setProblem(t('error.file-unreadable'));
    }
    const answer = await callApi<TaxEvidence>(
      'POST',
      `${taxRegistrationPath(sellerId)}/evidence`,
      { file: data },
      csrfToken,
    );
    working(false);
    // The same file can be chosen again after a refusal.
    if (input.current !== null) input.current.value = '';
    if (answer.ok) {
      onFiles([...files, { id: answer.body.id, name: file.name, byteSize: file.size }]);
      return;
    }
    if (answer.failure.status === 401) return window.location.assign('/session-ended');
    setProblem(t(`error.${taxProblemOf(answer.failure).key}`));
  }

  function remove(file: PickedEvidence) {
    onFiles(files.filter((one) => one.id !== file.id));
    input.current?.focus();
    // A file that stays behind is deleted by the API later, so a refusal here changes nothing.
    void callApi(
      'DELETE',
      `${taxRegistrationPath(sellerId)}/evidence/${file.id}`,
      undefined,
      csrfToken,
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-medium text-fg">
        {t('evidence')}
      </span>
      {files.length === 0 ? null : (
        <ul aria-labelledby={labelId} className="m-0 flex list-none flex-col gap-2 p-0">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex items-center gap-2 rounded-md border border-line ps-3 text-sm text-fg"
            >
              <Icon name="file" className="shrink-0 text-icon" />
              <span className="min-w-0 flex-1 py-2 wrap-anywhere">
                <bdi>{file.name}</bdi> · {sizeText(file.byteSize, pageLocale)}
              </span>
              <Button
                variant="quiet"
                disabled={disabled || busy}
                aria-label={t('evidence-remove-of', { name: file.name })}
                onClick={() =>
                  removal.ask({
                    what: { name: file.name },
                    effect: 'save',
                    onConfirm: () => remove(file),
                  })
                }
              >
                {t('evidence-remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <FileButton
          inputRef={input}
          accept={EVIDENCE_ACCEPT}
          disabled={disabled || busy || files.length >= MAX_EVIDENCE}
          onFiles={(list) => void add(list)}
          aria-label={`${choose}, ${t('evidence')}`}
          aria-describedby={shown === undefined ? helpId : `${helpId} ${errorId}`}
          {...(shown === undefined ? {} : { 'aria-invalid': true })}
        >
          {choose}
        </FileButton>
        <span role="status" className="text-sm text-fg-muted">
          {busy ? t('evidence-sending') : null}
        </span>
      </div>
      <p id={helpId} className="m-0 text-sm text-fg-muted">
        {t('evidence-help', { max: MAX_EVIDENCE })}
      </p>
      {shown === undefined ? null : (
        <p id={errorId} role="alert" className="m-0 text-sm text-critical-fg">
          {shown}
        </p>
      )}
      {removal.dialog}
    </div>
  );
}

const TYPES = ['application/pdf', 'image/jpeg'];

/** One file of a recorded change: always saved to the computer, never opened in the panel. */
export function TaxEvidenceDownload({
  sellerId,
  file,
  n,
}: {
  readonly sellerId: string;
  readonly file: TaxEvidence;
  readonly n: number;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('sellers.tax');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'denied' | 'missing' | 'unavailable' | null>(null);
  const pdf = file.mediaType === 'application/pdf';

  async function download() {
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/${taxRegistrationPath(sellerId)}/evidence/${file.id}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (response.status === 401) return window.location.assign('/session-ended');
      // An error page of a proxy is never saved as the evidence.
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!response.ok || !TYPES.includes(type)) {
        setFailure(
          response.status === 403 ? 'denied' : response.status === 404 ? 'missing' : 'unavailable',
        );
        return;
      }
      saveFile(
        new Blob([await response.arrayBuffer()], { type: 'application/octet-stream' }),
        `tax-status-evidence-${n}.${pdf ? 'pdf' : 'jpg'}`,
      );
    } catch {
      setFailure('unavailable');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button variant="secondary" loading={busy} onClick={() => void download()}>
        {t('download', { n, type: pdf ? 'PDF' : 'JPG', size: sizeText(file.byteSize, pageLocale) })}
      </Button>
      <span role="status" className="text-sm text-fg-muted">
        {failure === null ? null : t(`download-failed.${failure}`)}
      </span>
    </span>
  );
}
