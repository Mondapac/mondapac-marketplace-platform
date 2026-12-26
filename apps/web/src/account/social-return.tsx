'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import { isSocialOutcome, type SocialOutcome } from '../storefront/social-outcomes.ts';
import { isSocialProvider, type SocialProvider } from './social-sign-in.tsx';

// A log-in at Google or Facebook that did not happen (cancelled, too late, failed) brings the buyer
// back to the page they pressed the button on, with a line that says so (guest sign-up PR 1.3). The
// line crosses one navigation in this tab.

const KEY = 'mp.social-note';
const MAX_AGE_MS = 60 * 1000;

interface Note {
  readonly provider: SocialProvider;
  readonly outcome: SocialOutcome;
}

export function keepSocialNote(provider: SocialProvider, outcome: SocialOutcome): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ provider, outcome, at: Date.now() }));
  } catch {
    // Storage is blocked: the buyer is back on their page without the line.
  }
}

function takeSocialNote(): Note | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    const { provider, outcome, at } = ((raw === null ? null : JSON.parse(raw)) ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof provider !== 'string' || !isSocialProvider(provider)) return null;
    if (!isSocialOutcome(outcome) || typeof at !== 'number') return null;
    const age = Date.now() - at;
    return age >= 0 && age < MAX_AGE_MS ? { provider, outcome } : null;
  } catch {
    return null;
  }
}

/** The line, at the top of the page the buyer is back on; the next page is without it. */
export function SocialReturnNote() {
  const t = useTranslations('account.auth');
  const pathname = usePathname();
  const [note, setNote] = useState<Note | null>(null);
  useEffect(() => {
    setNote(pathname.startsWith('/account') ? null : takeSocialNote());
  }, [pathname]);
  if (note === null) return null;
  return (
    <div className="ac-social-out">
      <p className="ac-note ac-warn" role="alert">
        <Icon name="info" />
        <span>{t(`${note.provider}.${note.outcome}`)}</span>
      </p>
    </div>
  );
}
