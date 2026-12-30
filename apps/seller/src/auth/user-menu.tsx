'use client';

import {
  AccountMenu,
  LanguageSelect,
  rememberLanguage,
  type AccountMenuLink,
  type ThemeChoice,
} from '@mondapac/ui';
import { platformLanguage } from '@mondapac/ui/languages';
import { useTimeZone, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { callApi } from '../api/client.ts';
import { forgetInvite } from '../referrals/invite-code.ts';
import { forgetAtSignOut, renewWorkerHere } from '../push/this-device.ts';
import { resolveZone } from '../price/zone-time.ts';

/** The topbar's account menu: who is signed in, their own pages, the theme and sign-out. */
export function UserMenu({
  name,
  email,
  theme,
  language = null,
  security,
  csrfToken,
}: {
  readonly name: string;
  readonly email: string;
  readonly theme: ThemeChoice;
  /** The languages to choose from and the user's own; null where there is only one. */
  readonly language?: { readonly languages: readonly string[]; readonly value: string } | null;
  /** Whether Security (two-step verification) is open to the seller, as on its page. */
  readonly security: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('account-menu');
  const zone = resolveZone(useTimeZone());
  const themeT = useTranslations('theme');
  const router = useRouter();
  const links: readonly AccountMenuLink[] = [
    { id: 'profile', label: t('profile'), href: '/account/profile', icon: 'user' },
    { id: 'sessions', label: t('sessions'), href: '/account/sessions', icon: 'monitor' },
    ...(security
      ? [
          {
            id: 'security',
            label: t('security'),
            href: '/account/security',
            icon: 'shield-check',
          } as const,
        ]
      : []),
  ];

  // What was just chosen, until the page comes back in it.
  const [chosen, setChosen] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  // A new answer of the server wins: the language may have been changed on the profile page.
  const [shown, setShown] = useState(language?.value);
  if (shown !== language?.value) {
    setShown(language?.value);
    setChosen(null);
  }
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [languageFailed, setLanguageFailed] = useState(false);

  async function chooseLanguage(next: string) {
    setChosen(next);
    setSaving(true);
    setLanguageFailed(false);
    // The two preferences are saved together, so the time zone goes back as it is now, which
    // another tab may have changed since this page was made.
    const now = await callApi<{ readonly timezone: string | null }>(
      'GET',
      'identity/seller/session',
    );
    const saved = now.ok
      ? await callApi(
          'PUT',
          'identity/seller/profile/preferences',
          { timezone: now.body.timezone, locale: next },
          csrfToken,
        )
      : now;
    setSaving(false);
    if (saved.ok) {
      // The sign-in page of this browser follows.
      rememberLanguage(next);
      setChanged(true);
      startRefresh(() => router.refresh());
      // Phone notifications of this device follow too.
      void renewWorkerHere();
      return;
    }
    if (saved.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setChosen(null);
    setLanguageFailed(true);
  }

  async function signOut(): Promise<boolean> {
    const result = await callApi('POST', 'identity/seller/sign-out', {}, csrfToken);
    // Signed out, or the session was already gone: both end on the sign-in page. Anything else
    // means the session may still be live, so the menu says so and stays.
    if (result.ok || result.failure.status === 401) {
      // This browser's phone notifications end with the session.
      await forgetAtSignOut();
      // Nor does an invite code wait here for the next person.
      forgetInvite();
      router.replace('/sign-in?notice=signed-out');
      router.refresh();
      return true;
    }
    return false;
  }

  return (
    <AccountMenu
      name={name}
      email={email}
      links={links}
      zone={t.rich('zone', {
        zone,
        change: (chunks) => (
          <a href="/account/profile" className="text-link underline-offset-2 hover:underline">
            {chunks}
          </a>
        ),
      })}
      language={
        language === null ? undefined : (
          <LanguageSelect
            label={t('language')}
            languages={language.languages}
            value={chosen ?? language.value}
            busy={saving || refreshing}
            status={
              changed
                ? t('language-now', {
                    language: platformLanguage(language.value)?.nativeName ?? language.value,
                  })
                : undefined
            }
            error={languageFailed ? t('language-failed') : undefined}
            onChoose={(next) => void chooseLanguage(next)}
          />
        )
      }
      theme={theme}
      labels={{
        trigger: t('trigger', { name }),
        pages: t('pages'),
        theme: themeT('menu'),
        system: themeT('system'),
        light: themeT('light'),
        dark: themeT('dark'),
        signOut: t('sign-out'),
        signingOut: t('signing-out'),
      }}
      onSignOut={signOut}
      signOutError={t('sign-out-failed')}
    />
  );
}
