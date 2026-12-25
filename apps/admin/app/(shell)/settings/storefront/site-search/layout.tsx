import type { ReactNode } from 'react';
import { RouteTexts } from '../../../../../src/i18n/route-texts.tsx';

export default function Layout({ children }: { readonly children: ReactNode }) {
  return <RouteTexts folder="(shell)/settings/storefront/site-search">{children}</RouteTexts>;
}
