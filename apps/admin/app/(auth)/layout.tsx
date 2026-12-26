import type { ReactNode } from 'react';
import { RouteTexts } from '../../src/i18n/route-texts.tsx';
import { ForgetKeptPostcode } from '../../src/seller-map/leave-map.tsx';

export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <RouteTexts folder="(auth)">
      {/* A session that ended by itself passes here too. */}
      <ForgetKeptPostcode />
      {children}
    </RouteTexts>
  );
}
