'use client';

import { useTranslations } from 'next-intl';
import { createContext, useContext, type ReactNode } from 'react';

const SupportEmailContext = createContext<string | null>(null);

/** Gives the page the support address an admin set for the Market; null when there is none to show. */
export function SupportEmailProvider({
  email,
  children,
}: {
  readonly email: string | null;
  readonly children: ReactNode;
}) {
  return <SupportEmailContext.Provider value={email}>{children}</SupportEmailContext.Provider>;
}

/** The support address to show a buyer: the admin's, else the built-in one of the footer texts. */
export function useSupportEmail(): string {
  const builtIn = useTranslations('footer')('email');
  return useContext(SupportEmailContext) ?? builtIn;
}
