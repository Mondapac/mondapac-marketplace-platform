import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { RouteTexts } from '../../../src/i18n/route-texts.tsx';
import { requireSession } from '../../../src/server/session.ts';

/** A person's own account pages: an admin who looks at the panel (SEL-08) has none here. */
export default async function Layout({ children }: { readonly children: ReactNode }) {
  const gate = await requireSession();
  if (gate.kind === 'ok' && gate.session.actingAs != null) redirect('/');
  return <RouteTexts folder="(shell)/account">{children}</RouteTexts>;
}
