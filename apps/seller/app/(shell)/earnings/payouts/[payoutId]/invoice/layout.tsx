import type { ReactNode } from 'react';
import { SupportNotice } from '../../../../../../src/support/support-notice.tsx';

/** A page to print has no shell, so the banner of an admin's visit (SEL-08) stands here. */
export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <SupportNotice />
      {children}
    </>
  );
}
