import 'server-only';
import { requireSession, type SellerSession } from '../server/session.ts';
import { readStoreNameForSupport } from '../server/seller-zone.ts';
import { SupportBanner } from './support-banner.tsx';

/** The support banner of this session (SEL-08), or nothing for the seller's own people. */
export async function supportNotice(session: SellerSession) {
  if (session.actingAs == null) return undefined;
  return (
    <SupportBanner
      storeName={await readStoreNameForSupport()}
      adminName={session.actingAs.adminName ?? null}
      endsAt={session.session?.absoluteExpiresAt ?? null}
      csrfToken={session.csrfToken}
    />
  );
}

/** The same banner for a page that has no shell: a document to print, the Counter screen. */
export async function SupportNotice() {
  const gate = await requireSession();
  const notice = gate.kind === 'ok' ? await supportNotice(gate.session) : undefined;
  return notice === undefined ? null : (
    <div className="sticky top-0 z-30 print:hidden">{notice}</div>
  );
}
