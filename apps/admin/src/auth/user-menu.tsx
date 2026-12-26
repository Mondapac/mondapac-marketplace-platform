'use client';

import { AccountMenu, PinMenuRow, type AccountMenuLink, type ThemeChoice } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { callApi } from '../api/client.ts';
import { onSellerMap } from '../seller-map/leave-map.tsx';
import { forgetPostcode } from '../sellers/seller-map-filters.ts';

const SIGNED_OUT = '/sign-in?notice=signed-out';

/** The topbar's account menu: who is signed in, their own pages, the theme and sign-out. */
export function UserMenu({
  name,
  email,
  theme,
  csrfToken,
  zone,
}: {
  readonly name: string;
  readonly email: string;
  readonly theme: ThemeChoice;
  readonly csrfToken: string;
  /** The time zone times are shown in: the account's own, else the Market's. */
  readonly zone: string;
}) {
  const t = useTranslations('account-menu');
  const themeT = useTranslations('theme');
  const router = useRouter();
  const links: readonly AccountMenuLink[] = [
    { id: 'profile', label: t('profile'), href: '/account/profile', icon: 'user' },
    { id: 'sessions', label: t('sessions'), href: '/account/sessions', icon: 'monitor' },
    { id: 'security', label: t('security'), href: '/account/security', icon: 'shield-check' },
  ];

  async function signOut(): Promise<boolean> {
    const result = await callApi('POST', 'identity/admin/sign-out', {}, csrfToken);
    // Signed out, or the session was already gone: both end on the sign-in page. Anything else
    // means the session may still be live, so the menu says so and stays.
    if (result.ok || result.failure.status === 401) {
      forgetPostcode();
      if (onSellerMap()) {
        window.location.replace(SIGNED_OUT);
        return true;
      }
      router.replace(SIGNED_OUT);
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
      phoneExtras={<PinMenuRow />}
      zone={t.rich('zone', {
        zone,
        change: (chunks) => (
          <a href="/account/profile" className="text-link underline-offset-2 hover:underline">
            {chunks}
          </a>
        ),
      })}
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
