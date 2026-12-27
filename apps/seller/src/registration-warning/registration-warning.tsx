import { Suspense } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { supportEmail } from '../server/support-email.ts';
import { RegistrationWarningBanner } from './registration-warning-banner.tsx';
import {
  REGISTRATION_WARNING_PATH,
  REGISTRATION_WARNING_PERMISSION,
  registrationWarningOf,
} from './types.ts';

/**
 * The notice on Home that the store's sales come near the limit from which a business must register
 * for GST (tax section PR 4.2), streamed in so the page never waits for it. Nothing shows without the
 * permission, without a warning or when the read fails: no notice says nothing about the limit.
 */
export function RegistrationWarning({
  permissionKeys,
}: {
  readonly permissionKeys: readonly string[];
}) {
  if (!permissionKeys.includes(REGISTRATION_WARNING_PERMISSION)) return null;
  return (
    <Suspense fallback={null}>
      <Notice />
    </Suspense>
  );
}

async function Notice() {
  const answer = await serverGet<unknown>(REGISTRATION_WARNING_PATH);
  const warning = answer.kind === 'ok' ? registrationWarningOf(answer.body) : null;
  if (warning === null) return null;
  return <RegistrationWarningBanner warning={warning} supportEmail={await supportEmail()} />;
}
