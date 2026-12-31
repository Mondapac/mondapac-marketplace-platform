'use client';

import { Banner, Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { FocusHeading } from '../auth/focus-heading.tsx';
import { useLinkToken } from '../auth/link-token.ts';

type Problem = 'invalid' | 'signed-in' | 'failed';

/**
 * The page the admin panel opens for "Login as Seller" (SEL-08, ADR-0088). The secret comes in the
 * address fragment and leaves it at once; it is used only when the admin presses Continue, so a
 * link that somebody sends cannot start anything by itself.
 */
export function SupportSession({ closed }: { readonly closed: boolean }) {
  const t = useTranslations('support-view.enter');
  const link = useLinkToken();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const busy = useRef(false);

  async function enter(handover: string) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi('POST', 'identity/seller/support-session', { handover });
    if (result.ok) {
      // A full load: nothing of an earlier session stays in the page.
      window.location.replace('/');
      return;
    }
    busy.current = false;
    setPending(false);
    const { code } = result.failure;
    setProblem(
      code === 'handover.invalid'
        ? 'invalid'
        : code === 'seller-session.open'
          ? 'signed-in'
          : 'failed',
    );
  }

  if (link.state === 'checking') {
    return (
      <p role="status" className="text-fg-muted">
        {t('checking')}
      </p>
    );
  }
  if (link.state === 'missing' || problem === 'invalid') {
    const about = problem === 'invalid' ? 'invalid' : closed ? 'closed' : 'missing';
    return (
      <div className="flex flex-col gap-5">
        <FocusHeading>{t(`${about}-title`)}</FocusHeading>
        <p className="text-fg-secondary">{t(`${about}-body`)}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {problem === null ? null : (
        <Banner tone={problem === 'signed-in' ? 'attention' : 'critical'}>{t(problem)}</Banner>
      )}
      <p className="text-fg-secondary">{t('body')}</p>
      {problem === 'signed-in' ? (
        <a href="/" className="text-link underline-offset-2 hover:underline">
          {t('to-panel')}
        </a>
      ) : null}
      <Button loading={pending} onClick={() => void enter(link.token)}>
        {t('continue')}
      </Button>
    </div>
  );
}
