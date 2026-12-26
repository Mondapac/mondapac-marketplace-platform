import { redirect } from 'next/navigation';
import {
  EMAILS_HREF,
  EMAILS_PATH,
  emailTextHref,
  isTextId,
  type EmailRow,
} from '../../../../../../src/mail-texts/types.ts';
import { serverGet } from '../../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../../src/server/session.ts';

/**
 * Where a notice and a System request lead: they know the stored text only by its id, so the API says which
 * email it is of. When it cannot, the list opens.
 */
export default async function EmailOfTextRoute({
  params,
}: {
  readonly params: Promise<{ readonly textId: string }>;
}) {
  const { textId } = await params;
  await requireSession();
  if (!isTextId(textId)) redirect(EMAILS_HREF);
  const found = await serverGet<Pick<EmailRow, 'mail' | 'state'>>(
    `${EMAILS_PATH}/by-text/${textId}`,
  );
  if (found.kind === 'signed-out') redirect('/session-ended');
  redirect(found.kind === 'ok' ? emailTextHref(found.body) : EMAILS_HREF);
}
