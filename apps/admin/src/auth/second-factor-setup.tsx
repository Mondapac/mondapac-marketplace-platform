'use client';

import { Banner, Button, CheckboxRow } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FocusHeading } from './focus-heading.tsx';
import { SetupQr } from './setup-qr.tsx';

// The parts of screen A8 (identity ux) that the invitation and the mailed set-up link share. The
// secret and the codes come in as props and live in memory only.

/** The secret as groups of four, for typing into an authenticator app by hand. */
function grouped(secret: string): string {
  return secret
    .replace(/\s/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

/** Step 1 of A8: the QR code, the same key as text with Copy, and the link to an app. */
export function SetupKey({
  secret,
  otpauthUri,
}: {
  readonly secret: string;
  readonly otpauthUri: string;
}) {
  const t = useTranslations('identity');
  const [keyCopied, setKeyCopied] = useState(false);

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(secret);
      setKeyCopied(true);
    } catch {
      setKeyCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-4">
      {otpauthUri.startsWith('otpauth://') ? (
        <SetupQr
          uri={otpauthUri}
          label={t('accept.secret.qr-label')}
          intro={t('accept.secret.scan')}
          fallback={t('accept.secret.cannot-scan')}
        />
      ) : null}
      <span className="text-sm text-fg-muted">{t('accept.secret.key-label')}</span>
      <code dir="ltr" className="font-mono text-base break-all">
        {grouped(secret)}
      </code>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" variant="secondary" onClick={() => void copyKey()}>
          {keyCopied ? t('accept.codes.copied') : t('accept.codes.copy')}
        </Button>
        {otpauthUri.startsWith('otpauth://') ? (
          <a href={otpauthUri} className="text-sm text-link hover:underline">
            {t('accept.secret.open-app')}
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** Step 3 of A8: the ten recovery codes, shown once; the checkbox lets the admin go on. */
export function RecoveryCodes({
  codes: recoveryCodes,
  step,
  onDone,
}: {
  readonly codes: readonly string[];
  /** "Step 3 of 3", above the heading, when the flow counts its steps. */
  readonly step?: string;
  readonly onDone: () => void;
}) {
  const t = useTranslations('identity');
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function downloadCodes() {
    const url = URL.createObjectURL(
      new Blob([`${recoveryCodes.join('\n')}\n`], { type: 'text/plain' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'mondapac-recovery-codes.txt';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex flex-col gap-5">
      {step === undefined ? null : <p className="text-sm text-fg-muted">{step}</p>}
      <FocusHeading>{t('accept.codes.title')}</FocusHeading>
      <p className="text-fg-secondary">{t('accept.codes.body')}</p>
      <ul
        dir="ltr"
        className="grid grid-cols-2 gap-2 rounded-md border border-border p-4 font-mono"
      >
        {recoveryCodes.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => void copyCodes()}>
          {copied ? t('accept.codes.copied') : t('accept.codes.copy')}
        </Button>
        <Button type="button" variant="secondary" onClick={downloadCodes}>
          {t('accept.codes.download')}
        </Button>
        <Button type="button" variant="secondary" onClick={() => window.print()}>
          {t('accept.codes.print')}
        </Button>
      </div>
      <CheckboxRow
        label={t('accept.codes.saved')}
        checked={saved}
        onChange={(event) => setSaved(event.target.checked)}
      />
      <Banner tone="info">{t('accept.codes.once')}</Banner>
      <Button type="button" block disabled={!saved} onClick={onDone}>
        {t('accept.action.finish')}
      </Button>
    </div>
  );
}
